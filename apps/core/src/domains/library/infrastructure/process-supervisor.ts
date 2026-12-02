import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { readFile, unlink, writeFile } from 'node:fs/promises';

/** Where the child's output goes (core's logger, context "library"). */
export interface LineSink {
  log(line: string): void;
  warn(line: string): void;
  error(line: string): void;
}

export interface SupervisorOptions {
  /** shown in messages, e.g. "kiwix-serve" */
  name: string;
  command: string;
  args: () => string[];
  logger: LineSink;
  /** GET this URL for the health; a 2xx/3xx answer is healthy */
  healthUrl?: () => string;
  healthEveryMs?: number;
  /** restarts allowed within restartWindowMs before giving up (restart: on-failure) */
  maxRestarts?: number;
  restartWindowMs?: number;
  /** first restart delay, doubled per restart, at most backoffMaxMs */
  backoffMs?: number;
  backoffMaxMs?: number;
  /** after SIGTERM, wait this long before SIGKILL */
  stopTimeoutMs?: number;
  /** the child's pid, so a core that crashed finds and stops it on the next start */
  pidFile?: string;
  env?: NodeJS.ProcessEnv;
}

export type SupervisorState = 'created' | 'running' | 'restarting' | 'exited';

const MAX_LINE = 2000;

/**
 * Runs one helper program as a child of core (kiwix-serve for the Library)
 * the way Podman ran its container: spawned without a shell, restarted on
 * failure with a growing delay (at most maxRestarts times in
 * restartWindowMs, then it stays "exited" with an error, as
 * `restart: on-failure` gives up), stopped with SIGTERM and, after
 * stopTimeoutMs, SIGKILL. Its output goes to core's logger line by line.
 *
 * start() and stop() are idempotent: the dashboard and core's reconcile may
 * both call start().
 */
export class ProcessSupervisor {
  private child: ChildProcess | null = null;
  private exited: Promise<void> | null = null;
  private wanted = false;
  private status: SupervisorState = 'created';
  private health: 'starting' | 'healthy' | 'unhealthy' | null = null;
  private restarts: number[] = [];
  private restartTimer: NodeJS.Timeout | null = null;
  private healthTimer: NodeJS.Timeout | null = null;
  private stopping: Promise<void> | null = null;
  /** why it gave up or failed to start, null while fine */
  lastError: string | null = null;
  /** exit code or signal of the last run, for tests and messages */
  lastExit: { code: number | null; signal: NodeJS.Signals | null } | null = null;

  constructor(private readonly o: SupervisorOptions) {}

  get pid(): number | null {
    return this.child?.pid ?? null;
  }

  state(): { state: SupervisorState; health: string | null } {
    return { state: this.status, health: this.status === 'running' && this.o.healthUrl ? this.health : null };
  }

  /** Starts the program (no-op while it runs or waits to restart); rejects when it can't be spawned. */
  async start(): Promise<void> {
    if (this.stopping) await this.stopping;
    if (this.wanted && (this.status === 'running' || this.status === 'restarting')) return;
    this.wanted = true;
    this.restarts = [];
    this.lastError = null;
    await this.stopOrphan();
    try {
      await this.spawn();
    } catch (err) {
      this.wanted = false;
      throw err;
    }
  }

  /** Stops it (SIGTERM, then SIGKILL) and cancels a pending restart. */
  stop(): Promise<void> {
    this.wanted = false;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (!this.child) {
      if (this.status !== 'created') this.status = 'exited';
      return Promise.resolve();
    }
    if (!this.stopping) {
      const child = this.child;
      const exited = this.exited!;
      this.stopping = (async () => {
        child.kill('SIGTERM');
        let timer: NodeJS.Timeout | undefined;
        const killed = new Promise<'timeout'>((r) => (timer = setTimeout(() => r('timeout'), this.o.stopTimeoutMs ?? 10_000)));
        const how = await Promise.race([exited.then(() => 'exited' as const), killed]);
        clearTimeout(timer);
        if (how === 'timeout') {
          this.o.logger.warn(`${this.o.name} did not stop in time; killing it.`);
          child.kill('SIGKILL');
          await exited;
        }
      })().finally(() => {
        this.stopping = null;
      });
    }
    return this.stopping;
  }

  private spawn(): Promise<void> {
    return new Promise((resolve, reject) => {
      const args = this.o.args();
      let child: ChildProcess;
      try {
        child = spawn(this.o.command, args, { stdio: ['ignore', 'pipe', 'pipe'], env: this.o.env ?? process.env });
      } catch (err) {
        return reject(this.failed(err as Error));
      }
      this.child = child;
      let spawned = false;
      let resolveExit!: () => void;
      this.exited = new Promise((r) => (resolveExit = r));
      this.pipe(child.stdout!, 'log');
      this.pipe(child.stderr!, 'log');
      child.once('spawn', () => {
        spawned = true;
        this.status = 'running';
        this.health = 'starting';
        this.o.logger.log(`${this.o.name} started (pid ${child.pid}).`);
        if (this.o.pidFile && child.pid) void writeFile(this.o.pidFile, `${child.pid}\n`).catch(() => undefined);
        this.watchHealth();
        resolve();
      });
      child.once('error', (err) => {
        if (spawned) return; // reported by 'exit'
        this.child = null;
        resolveExit();
        reject(this.failed(err));
      });
      child.once('exit', (code, signal) => {
        this.child = null;
        this.lastExit = { code, signal };
        this.stopHealth();
        if (this.o.pidFile) void unlink(this.o.pidFile).catch(() => undefined);
        resolveExit();
        if (!this.wanted) {
          this.status = 'exited';
          this.o.logger.log(`${this.o.name} stopped.`);
          return;
        }
        this.o.logger.warn(`${this.o.name} exited unexpectedly (${signal ?? `code ${code}`}).`);
        this.scheduleRestart();
      });
    });
  }

  private failed(err: Error): Error {
    this.status = 'exited';
    const code = (err as NodeJS.ErrnoException).code;
    this.lastError = code === 'ENOENT' ? `${this.o.name} is not installed (${this.o.command} not found).` : `${this.o.name} could not start: ${err.message}`;
    this.o.logger.error(this.lastError);
    return new Error(this.lastError);
  }

  private scheduleRestart(): void {
    const now = Date.now();
    const window = this.o.restartWindowMs ?? 10 * 60_000;
    this.restarts = this.restarts.filter((t) => now - t < window);
    if (this.restarts.length >= (this.o.maxRestarts ?? 5)) {
      this.wanted = false;
      this.status = 'exited';
      this.lastError = `${this.o.name} keeps crashing; gave up after ${this.restarts.length} restarts. Start it again on the home page.`;
      this.o.logger.error(this.lastError);
      return;
    }
    const delay = Math.min((this.o.backoffMs ?? 1000) * 2 ** this.restarts.length, this.o.backoffMaxMs ?? 30_000);
    this.restarts.push(now);
    this.status = 'restarting';
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (!this.wanted) return;
      this.spawn().catch(() => {
        // a binary that vanished: failed() logged it and set "exited"
        this.wanted = false;
      });
    }, delay);
    this.restartTimer.unref?.();
  }

  private pipe(stream: NodeJS.ReadableStream, level: 'log' | 'warn'): void {
    let rest = '';
    stream.setEncoding('utf8');
    stream.on('data', (data: string) => {
      const lines = (rest + data).split(/\r?\n/);
      rest = lines.pop() ?? '';
      if (rest.length > MAX_LINE) {
        lines.push(rest);
        rest = '';
      }
      for (const line of lines) if (line.trim()) this.o.logger[level](line.slice(0, MAX_LINE));
    });
    stream.on('end', () => {
      if (rest.trim()) this.o.logger[level](rest.slice(0, MAX_LINE));
      rest = '';
    });
  }

  private watchHealth(): void {
    const url = this.o.healthUrl?.();
    if (!url) return;
    const probe = async () => {
      if (this.status !== 'running') return;
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(5000), redirect: 'manual' });
        await res.body?.cancel().catch(() => undefined);
        if (this.status === 'running') this.health = res.status < 400 ? 'healthy' : 'unhealthy';
      } catch {
        // still starting: no answer yet is not unhealthy
        if (this.status === 'running' && this.health !== 'starting') this.health = 'unhealthy';
      }
    };
    // quick probes until the first answer, then every healthEveryMs
    let tries = 0;
    const tick = async () => {
      await probe();
      if (this.status !== 'running') return;
      const every = this.health === 'starting' && tries++ < 30 ? 1000 : (this.o.healthEveryMs ?? 30_000);
      if (this.health === 'starting' && tries > 30) this.health = 'unhealthy';
      this.healthTimer = setTimeout(() => void tick(), every);
      this.healthTimer.unref?.();
    };
    this.healthTimer = setTimeout(() => void tick(), 200);
    this.healthTimer.unref?.();
  }

  private stopHealth(): void {
    if (this.healthTimer) clearTimeout(this.healthTimer);
    this.healthTimer = null;
    this.health = null;
  }

  /**
   * A child left behind by a core that crashed (development: core runs on
   * the host) still holds the port: stop it, if the pid file names a
   * process that is still this program.
   */
  private async stopOrphan(): Promise<void> {
    if (!this.o.pidFile) return;
    const pid = Number((await readFile(this.o.pidFile, 'utf8').catch(() => '')).trim());
    await unlink(this.o.pidFile).catch(() => undefined);
    if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) return;
    if (!(await commandOf(pid))?.includes(this.o.command.replace(/^.*\//, ''))) return;
    this.o.logger.warn(`Stopping ${this.o.name} left over from before (pid ${pid}).`);
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      return;
    }
    for (let i = 0; i < 50; i++) {
      await new Promise((r) => setTimeout(r, 100));
      try {
        process.kill(pid, 0);
      } catch {
        return;
      }
    }
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // gone
    }
  }
}

/** The command line of a running process, or null. */
async function commandOf(pid: number): Promise<string | null> {
  try {
    process.kill(pid, 0);
  } catch {
    return null;
  }
  if (process.platform === 'linux') {
    try {
      return readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ');
    } catch {
      return null;
    }
  }
  return new Promise((resolve) => {
    execFile('ps', ['-p', String(pid), '-o', 'command='], { timeout: 5000 }, (err, out) => resolve(err ? null : out.trim()));
  });
}
