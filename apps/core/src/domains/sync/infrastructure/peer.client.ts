import { BadGatewayException, Injectable } from '@nestjs/common';
import { Readable } from 'node:stream';
import { InstanceService } from '../../../platform/instance/instance.service';
import { signedHeaders } from './peer-auth';
import { PeersStore, type StoredPeer } from './peers.store';

/** "10.42.0.1", "10.42.0.1:8080", "http://outpost.local:8080/" -> "http://10.42.0.1:8080" */
export function normalizeUrl(input: string): string {
  let s = input.trim();
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new BadGatewayException(`"${input}" is not an address.`);
  }
  if (u.username || u.password) throw new BadGatewayException('Leave user names and passwords out of the address.');
  const port = u.port || (u.protocol === 'https:' ? '' : '8080');
  return `${u.protocol}//${u.hostname}${port ? `:${port}` : ''}`;
}

/** A failure talking to the other instance, in words for the screen. */
export function peerError(name: string, err: unknown): Error {
  const e = err as Error & { cause?: { code?: string } };
  if (e.name === 'TimeoutError') return new BadGatewayException(`${name} did not answer in time.`);
  const code = e.cause?.code;
  if (code === 'ECONNREFUSED' || code === 'EHOSTUNREACH' || code === 'ENETUNREACH' || code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return new BadGatewayException(`Can't reach ${name}: is it on, and on the same network?`);
  }
  return e instanceof BadGatewayException ? e : new BadGatewayException(`${name}: ${e.message}`);
}

/** The largest JSON answer read from a peer (a page of notes or missions at their own limits fits well). */
export const MAX_ANSWER_BYTES = 48 * 1024 ** 2;
/** A transfer that gets no data for this long is given up (a file of any size may take as long as it needs). */
const IDLE_MS = 60_000;

const timeout = (what: string) => new DOMException(`${what} timed out`, 'TimeoutError');

/**
 * Signed HTTP to a paired instance's /api/sync/peer/* (see peer-auth.ts).
 * Every answer is checked: a non-2xx becomes an error with the peer's
 * message. The peer is untrusted: a JSON answer is read up to
 * MAX_ANSWER_BYTES, and a body that stalls for IDLE_MS is cut off.
 */
@Injectable()
export class PeerClient {
  constructor(
    private readonly instance: InstanceService,
    private readonly peers: PeersStore,
  ) {}

  /**
   * The answer's headers within TIMEOUT_MS; then `touch` restarts the idle
   * timer (call it on every chunk) and `done` stops it.
   */
  private async request(peer: StoredPeer, method: 'GET' | 'POST', pathWithQuery: string, timeoutMs: number, base = peer.url): Promise<{ res: Response; touch: () => void; done: () => void }> {
    const headers = signedHeaders(this.instance.id, this.peers.secret(peer), method, pathWithQuery);
    const ctrl = new AbortController();
    let timer = setTimeout(() => ctrl.abort(timeout('answer')), timeoutMs);
    const done = () => clearTimeout(timer);
    const touch = () => {
      clearTimeout(timer);
      timer = setTimeout(() => ctrl.abort(timeout('transfer')), IDLE_MS);
    };
    let res: Response;
    try {
      res = await fetch(base + pathWithQuery, { method, headers, redirect: 'error', signal: ctrl.signal });
    } catch (err) {
      done();
      throw peerError(peer.name, err);
    }
    touch();
    if (!res.ok) {
      let message = `answered ${res.status}`;
      try {
        const body = (await readLimited(res, 64 * 1024, touch)) as { message?: unknown };
        if (typeof body.message === 'string') message = body.message.slice(0, 300);
      } catch {
        // not JSON
      } finally {
        done();
      }
      if (res.status === 401) message = `${message} (pair the devices again if this keeps happening)`;
      throw new BadGatewayException(`${peer.name}: ${message}`);
    }
    return { res, touch, done };
  }

  /** A JSON answer; BASE: another address of the peer than its stored one (discovery's proof). */
  async json<T>(peer: StoredPeer, path: string, method: 'GET' | 'POST' = 'GET', timeoutMs = 30_000, base?: string): Promise<T> {
    const { res, touch, done } = await this.request(peer, method, path, timeoutMs, base);
    try {
      return (await readLimited(res, MAX_ANSWER_BYTES, touch)) as T;
    } catch (err) {
      throw err instanceof BadGatewayException ? new BadGatewayException(`${peer.name}: ${err.message}`) : peerError(peer.name, err);
    } finally {
      done();
    }
  }

  /** A file's bytes as a stream (Files); no limit on the time, only on a stall. */
  async stream(peer: StoredPeer, path: string): Promise<Readable> {
    const { res, touch, done } = await this.request(peer, 'GET', path, 60_000);
    if (!res.body) {
      done();
      throw new BadGatewayException(`${peer.name} sent no data.`);
    }
    const out = Readable.fromWeb(res.body as import('node:stream/web').ReadableStream);
    out.on('data', touch);
    out.once('end', done);
    out.once('close', done);
    out.once('error', done);
    return out;
  }
}

/** The body as JSON, refused when it is larger than MAX bytes. */
export async function readLimited(res: Response, max: number, onChunk: () => void = () => undefined): Promise<unknown> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > max) {
    await res.body?.cancel().catch(() => undefined);
    throw new BadGatewayException(`sent ${Math.round(declared / 1024 ** 2)} MB at once, more than the ${Math.round(max / 1024 ** 2)} MB allowed`);
  }
  if (!res.body) return JSON.parse('');
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    onChunk();
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      throw new BadGatewayException(`sent more than the ${Math.round(max / 1024 ** 2)} MB allowed at once`);
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
