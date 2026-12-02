import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { access, mkdir, readdir, realpath, rename, rm, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';

/** The path inside ROOT, or undefined when it would escape it (path traversal). */
export function safeJoin(root: string, ...parts: string[]): string | undefined {
  const target = resolve(root, ...parts);
  const rel = relative(root, target);
  if (rel.startsWith('..') || isAbsolute(rel)) return undefined;
  return target;
}

export async function exists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

/** `fs.stat` of a file, undefined when there is none. */
export async function statFile(file: string): Promise<{ size: number; mtimeMs: number } | undefined> {
  try {
    const s = await stat(file);
    return s.isFile() ? { size: s.size, mtimeMs: s.mtimeMs } : undefined;
  } catch {
    return undefined;
  }
}

/** A file copied by streaming its bytes: fs.copyFile fails with EPERM on exFAT drives (no permissions there). */
export async function copyFileStream(src: string, dest: string): Promise<void> {
  await mkdir(dirname(dest), { recursive: true });
  await pipeline(createReadStream(src), createWriteStream(dest));
}

/** Copies a folder by streaming every file; symlinks are copied as what they point to (exFAT has none). */
export async function copyDirContents(src: string, dest: string): Promise<void> {
  await mkdir(dest, { recursive: true });
  for (const entry of await readdir(src, { withFileTypes: true })) {
    const from = join(src, entry.name);
    const to = join(dest, entry.name);
    if (entry.isSymbolicLink()) {
      const target = await realpath(from);
      if ((await stat(target)).isDirectory()) await copyDirContents(target, to);
      else await copyFileStream(target, to);
    } else if (entry.isDirectory()) {
      await copyDirContents(from, to);
    } else {
      await copyFileStream(from, to);
    }
  }
}

/** rename, or copy and remove when source and destination are on different devices (EXDEV). */
export async function moveDir(src: string, dest: string): Promise<void> {
  try {
    await rename(src, dest);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err;
    if ((await stat(src)).isDirectory()) await copyDirContents(src, dest);
    else await copyFileStream(src, dest);
    await rm(src, { recursive: true, force: true });
  }
}

/**
 * Replaces the folder DEST with SRC without deleting DEST first: SRC moves
 * next to it, the old DEST is renamed aside, the new one into place, and only
 * then the old copy is removed, best effort. On a damaged exFAT drive a
 * folder can hold entries nobody can list, so `rm` fails forever while a
 * rename still works. Returns the leftovers that could not be removed.
 */
export async function replaceDir(src: string, dest: string): Promise<string[]> {
  const parent = dirname(dest);
  const base = dest.slice(parent.length + 1);
  const incoming = `${dest}.incoming`;
  await mkdir(parent, { recursive: true });
  await removeOrSetAside(incoming);
  await moveDir(src, incoming);
  if (await exists(dest)) await rename(dest, `${dest}.old-${Date.now()}`);
  await rename(incoming, dest);
  const leftovers: string[] = [];
  for (const name of await readdir(parent)) {
    if (!name.startsWith(`${base}.old-`) && !name.startsWith(`${base}.incoming.old-`)) continue;
    const p = join(parent, name);
    try {
      await rm(p, { recursive: true, force: true });
    } catch {
      leftovers.push(p);
    }
  }
  return leftovers;
}

async function removeOrSetAside(p: string): Promise<void> {
  try {
    await rm(p, { recursive: true, force: true });
  } catch {
    await rename(p, `${p}.old-${Date.now()}`);
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${value.toFixed(value >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
}

/** Waits, but stops early (with an error) when SIGNAL aborts. */
export function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolveWait, reject) => {
    if (signal?.aborted) return reject(new Error('cancelled'));
    const stop = () => {
      clearTimeout(timer);
      reject(new Error('cancelled'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolveWait();
    }, ms);
    signal?.addEventListener('abort', stop, { once: true });
  });
}

/** An error's message with its cause (fetch hides the reason in it). */
export function describe(err: unknown): string {
  if (err instanceof Error) {
    const cause = (err as Error & { cause?: unknown }).cause;
    return cause instanceof Error ? `${err.message} (${cause.message})` : err.message;
  }
  return String(err);
}

export type RunOptions = {
  /** extra environment variables (over process.env) */
  env?: Record<string, string>;
  /** aborting kills the process */
  signal?: AbortSignal;
  /** every stdout/stderr chunk, progress bar redraws included */
  onOutput?: (chunk: string) => void;
};

/** Output kept per run: the end is what matters (an error, the dry-run figures). */
const MAX_OUTPUT = 64 * 1024;

/** Runs a program (no shell), resolves with its output (the last 64 KB). */
export function run(cmd: string, args: string[], opts: RunOptions = {}): Promise<string> {
  return new Promise((resolveRun, reject) => {
    if (opts.signal?.aborted) return reject(new Error(`${cmd} cancelled`));
    const child = spawn(cmd, args, {
      env: opts.env ? { ...process.env, ...opts.env } : process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const collect = (chunk: Buffer) => {
      const text = chunk.toString();
      output = (output + text).slice(-MAX_OUTPUT);
      opts.onOutput?.(text);
    };
    const onAbort = () => child.kill('SIGTERM');
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('error', (err) => {
      opts.signal?.removeEventListener('abort', onAbort);
      reject(err);
    });
    child.on('close', (code) => {
      opts.signal?.removeEventListener('abort', onAbort);
      if (opts.signal?.aborted) reject(new Error(`${cmd} cancelled`));
      else if (code === 0) resolveRun(output);
      else reject(new Error(`${cmd} exited with code ${code}\n${lastLines(output)}`));
    });
  });
}

function lastLines(output: string, count = 8): string {
  return output
    .split('\n')
    .map((l) => l.replace(/\r/g, '').trimEnd())
    .filter(Boolean)
    .slice(-count)
    .join('\n');
}
