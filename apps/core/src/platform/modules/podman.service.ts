import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { type IncomingMessage, request } from 'node:http';
import { join } from 'node:path';
import { HOST_ROOT, readText } from '../host/host';

export type ContainerAction = 'start' | 'stop';

/** Seconds podman waits after SIGTERM before it kills a container on stop. */
const STOP_TIMEOUT_SEC = 20;

/**
 * Starts and stops module containers through Podman's REST API (libpod). The
 * socket is the host user's podman.socket (PODMAN_SOCKET, a host path written
 * by install.sh), reached through the /hostfs mount: connecting to a unix
 * socket works on a read-only mount, so no extra bind mount is needed.
 */
@Injectable()
export class PodmanService implements OnModuleInit {
  /** resolves once selfId is known (RuntimeService waits for it) */
  readonly ready: Promise<void> = detectSelfId().then((id) => {
    this.selfId = id;
  });
  private readonly logger = new Logger(PodmanService.name);
  private readonly socket = process.env.PODMAN_SOCKET
    ? join(HOST_ROOT, process.env.PODMAN_SOCKET.replace(/^unix:\/\//, ''))
    : null;
  /** Full id of the container this dashboard runs in (never stopped from here). */
  selfId: string | null = null;

  onModuleInit() {
    if (!this.socket) this.logger.warn('PODMAN_SOCKET is empty: modules cannot be started; re-run ./install.sh');
  }

  /** Why control is unavailable, or null when it works. */
  get unavailableReason(): string | null {
    return this.socket ? null : 'PODMAN_SOCKET is not set: re-run ./install.sh.';
  }

  isSelf(fullId: string): boolean {
    return !!this.selfId && fullId === this.selfId;
  }

  /** Whether podman's API answers (libpod `_ping`); resolves with the reason when not. */
  async ping(): Promise<string | null> {
    if (!this.socket) return this.unavailableReason;
    try {
      const { status } = await this.call('GET', '/v4.0.0/libpod/_ping', 5_000);
      return status === 200 ? null : `podman answered HTTP ${status}`;
    } catch (err) {
      return (err as Error).message;
    }
  }

  /** Start or stop a container by name or id; resolves once podman is done. */
  async run(fullId: string, action: ContainerAction): Promise<void> {
    const query = action === 'stop' ? `?timeout=${STOP_TIMEOUT_SEC}` : '';
    const path = `/v4.0.0/libpod/containers/${encodeURIComponent(fullId)}/${action}${query}`;
    const { status, body } = await this.post(path, (STOP_TIMEOUT_SEC + 10) * 1000);
    // 204 done, 304 already in that state
    if (status === 204 || status === 304) return;
    throw new Error(podmanMessage(status, body));
  }

  /**
   * A container's log stream (libpod `containers/{name}/logs`, stdout and
   * stderr, every line prefixed with its RFC 3339 timestamp). The body is
   * podman's multiplexed format for containers without a TTY (see
   * domains/logs/infrastructure/log-stream.ts). `tail` = last n lines
   * (0 = none, e.g. to only follow); `follow` keeps the response open and
   * streams new lines until it is destroyed.
   */
  logs(nameOrId: string, opts: { tail: number; follow: boolean }): Promise<IncomingMessage> {
    if (!this.socket) return Promise.reject(new Error(this.unavailableReason!));
    const query = new URLSearchParams({
      stdout: 'true',
      stderr: 'true',
      timestamps: 'true',
      tail: String(Math.max(0, Math.floor(opts.tail))),
      follow: String(opts.follow),
    });
    const path = `/v4.0.0/libpod/containers/${encodeURIComponent(nameOrId)}/logs?${query}`;
    return new Promise((resolve, reject) => {
      const req = request({ socketPath: this.socket!, path, method: 'GET' }, (res) => {
        if (res.statusCode === 200) return resolve(res);
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (body += chunk));
        res.on('end', () => {
          let message = body.trim();
          try {
            message = JSON.parse(body).message ?? message;
          } catch {
            // not JSON
          }
          reject(new Error(res.statusCode === 404 ? `no container ${nameOrId}` : message || `podman answered HTTP ${res.statusCode}`));
        });
      });
      // only the answer must be quick; a followed stream may then stay quiet for long
      const timer = setTimeout(() => req.destroy(new Error('podman did not answer in time')), 10_000);
      req.on('response', () => clearTimeout(timer));
      req.on('error', (err: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        reject(socketError(err));
      });
      req.end();
    });
  }

  /**
   * Runs a command in a running container (libpod exec: create, start
   * attached, inspect) and resolves with its exit code and output lines
   * (stdout and stderr, colour codes stripped). Meant for short commands; a
   * command that starts long work has to detach it itself.
   */
  async exec(nameOrId: string, cmd: string[], timeoutMs = 120_000): Promise<{ exitCode: number; output: string[] }> {
    if (!this.socket) throw new Error(this.unavailableReason!);
    const created = await this.call('POST', `/v4.0.0/libpod/containers/${encodeURIComponent(nameOrId)}/exec`, 10_000, {
      AttachStdout: true,
      AttachStderr: true,
      Cmd: cmd,
    });
    if (created.status !== 201) throw new Error(podmanMessage(created.status, created.body.toString('utf8')));
    const id = (JSON.parse(created.body.toString('utf8')) as { Id: string }).Id;

    const started = await this.call('POST', `/v4.0.0/libpod/exec/${id}/start`, timeoutMs, { Detach: false, Tty: false });
    if (started.status !== 200) throw new Error(podmanMessage(started.status, started.body.toString('utf8')));
    const output = demux(started.body)
      .replace(/\x1b\[[0-9;]*m/g, '')
      .split('\n')
      .filter((l) => l.trim());

    const inspected = await this.call('GET', `/v4.0.0/libpod/exec/${id}/json`, 10_000);
    const exitCode = (JSON.parse(inspected.body.toString('utf8')) as { ExitCode?: number }).ExitCode ?? -1;
    return { exitCode, output };
  }

  private async post(path: string, timeoutMs: number): Promise<{ status: number; body: string }> {
    const { status, body } = await this.call('POST', path, timeoutMs);
    return { status, body: body.toString('utf8') };
  }

  /**
   * The image a container runs, by its name as tagged ("ghcr.io/x/outpost-core:sha-abc1234")
   * and its size in bytes; null without Podman or such a container.
   */
  async containerImage(nameOrId: string): Promise<{ name: string; size: number | null } | null> {
    if (!this.socket) return null;
    const c = await this.call('GET', `/v4.0.0/libpod/containers/${encodeURIComponent(nameOrId)}/json`, 10_000);
    if (c.status !== 200) return null;
    const name = (JSON.parse(c.body.toString('utf8')) as { ImageName?: string }).ImageName;
    if (!name) return null;
    const i = await this.call('GET', `/v4.0.0/libpod/images/${encodeURIComponent(name)}/json`, 10_000);
    const size = i.status === 200 ? Number((JSON.parse(i.body.toString('utf8')) as { Size?: number }).Size) || null : null;
    return { name, size };
  }

  /**
   * An image as a docker-archive tarball (libpod `images/{name}/get`), as
   * `podman load` reads it: streamed, not buffered (hundreds of MB).
   */
  exportImage(name: string): Promise<IncomingMessage> {
    if (!this.socket) return Promise.reject(new Error(this.unavailableReason!));
    const path = `/v4.0.0/libpod/images/${encodeURIComponent(name)}/get?format=docker-archive`;
    return new Promise((resolve, reject) => {
      const req = request({ socketPath: this.socket!, path, method: 'GET' }, (res) => {
        if (res.statusCode === 200) return resolve(res);
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => reject(new Error(podmanMessage(res.statusCode ?? 0, Buffer.concat(chunks).toString('utf8')))));
      });
      const timer = setTimeout(() => req.destroy(new Error('podman did not answer in time')), 60_000);
      req.on('response', () => clearTimeout(timer));
      req.on('error', (err: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        reject(socketError(err));
      });
      req.end();
    });
  }

  private call(method: string, path: string, timeoutMs: number, json?: unknown): Promise<{ status: number; body: Buffer }> {
    const payload = json === undefined ? undefined : Buffer.from(JSON.stringify(json));
    const headers = payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : undefined;
    return new Promise((resolve, reject) => {
      const req = request({ socketPath: this.socket!, path, method, headers, timeout: timeoutMs }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks) }));
      });
      req.on('timeout', () => req.destroy(new Error('podman did not answer in time')));
      req.on('error', (err: NodeJS.ErrnoException) => reject(socketError(err)));
      req.end(payload);
    });
  }
}

function podmanMessage(status: number, body: string): string {
  let message = body.trim();
  try {
    message = JSON.parse(body).message ?? message;
  } catch {
    // not JSON
  }
  return message || `podman answered HTTP ${status}`;
}

/**
 * The text of an attached exec's body: podman multiplexes stdout and stderr
 * for commands without a TTY (frames of an 8 byte header, byte 0 = stream,
 * bytes 4..7 = payload size big endian, then the payload).
 */
function demux(body: Buffer): string {
  const b = body;
  const mux = b.length >= 8 && b[0]! <= 2 && b[1] === 0 && b[2] === 0 && b[3] === 0;
  if (!mux) return b.toString('utf8');
  const parts: Buffer[] = [];
  let offset = 0;
  while (b.length - offset >= 8) {
    const size = b.readUInt32BE(offset + 4);
    parts.push(b.subarray(offset + 8, Math.min(b.length, offset + 8 + size)));
    offset += 8 + size;
  }
  return Buffer.concat(parts).toString('utf8');
}

function socketError(err: NodeJS.ErrnoException): Error {
  if (err.code === 'ENOENT' || err.code === 'ECONNREFUSED') {
    return new Error(`Podman socket not reachable (${err.code}). Is podman.socket running? Re-run ./install.sh.`);
  }
  return err;
}

/**
 * The container's own id: podman names its cgroup libpod-<id>.scope, and
 * /proc/self/cgroup shows it even with pid: host.
 */
async function detectSelfId(): Promise<string | null> {
  const cgroup = await readText('/proc/self/cgroup');
  const m = cgroup?.match(/libpod-(?:conmon-)?([0-9a-f]{64})/);
  if (m) return m[1];
  const env = await readText('/run/.containerenv');
  return env?.match(/^id="([0-9a-f]{64})"/m)?.[1] ?? null;
}
