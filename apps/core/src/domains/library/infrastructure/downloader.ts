import { createHash, type Hash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, stat, unlink } from 'node:fs/promises';

/** Why a download failed; `resumable`: the partial file stays and the next try continues it. */
export class DownloadError extends Error {
  constructor(
    message: string,
    readonly resumable: boolean,
  ) {
    super(message);
    this.name = 'DownloadError';
  }
}

export interface DownloadOptions {
  /** where the file comes from, tried in this order (mirrors) */
  urls: string[];
  /** the partial file (.partial/<name>); resumed when it is there */
  partial: string;
  /** the exact size in bytes */
  size: number;
  /** verified once complete; a mismatch deletes the partial file */
  hash?: { algorithm: 'sha256' | 'sha1' | 'md5'; hex: string } | null;
  signal?: AbortSignal;
  /** no data for this long cuts the connection (and the next try resumes) */
  idleMs?: number;
  /** requests in all, over the URLs in turn */
  tries?: number;
  retryWaitMs?: number;
  /** bytes on disk so far, at most every PROGRESS_MS */
  onProgress?: (bytes: number) => void;
}

const PROGRESS_MS = 1000;

function aborted(signal?: AbortSignal): boolean {
  return !!signal?.aborted;
}

function abortError(): Error {
  const e = new Error('The download was stopped.');
  e.name = 'AbortError';
  return e;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });

async function fileSize(path: string): Promise<number> {
  return stat(path).then((s) => s.size, () => 0);
}

/** Feeds the first BYTES of FILE into HASH (a resumed download's checksum covers what is already there). */
async function hashPrefix(hash: Hash, file: string, bytes: number): Promise<void> {
  if (bytes <= 0) return;
  for await (const chunk of createReadStream(file, { start: 0, end: bytes - 1 })) hash.update(chunk as Buffer);
}

/** "bytes 100-199/200" -> { start: 100, total: 200 } */
function contentRange(value: string | null): { start: number; total: number | null } | null {
  const m = /^bytes\s+(\d+)-\d+\/(\d+|\*)$/i.exec(value?.trim() ?? '');
  if (!m) return null;
  return { start: Number(m[1]), total: m[2] === '*' ? null : Number(m[2]) };
}

/**
 * Downloads a file into its partial path, resuming what is there with an
 * HTTP Range request, until it has exactly `size` bytes and (with `hash`)
 * the right checksum. Replaces aria2c: one connection, the URLs (mirrors)
 * in turn. The caller moves the finished file into place (an atomic rename
 * in the same folder), so nothing ever sees half a file.
 *
 * A partial file left by aria2c (with its `.aria2` control file) may have
 * gaps (it downloaded several pieces at once), so it starts over.
 */
export async function download(opts: DownloadOptions): Promise<void> {
  const { urls, partial, size, signal } = opts;
  const idleMs = opts.idleMs ?? 60_000;
  const tries = Math.max(1, opts.tries ?? 5);
  const retryWaitMs = opts.retryWaitMs ?? 5_000;
  if (!urls.length) throw new DownloadError('No address to download from.', false);
  if (!Number.isSafeInteger(size) || size <= 0) throw new DownloadError('Unknown size.', false);

  if (await stat(`${partial}.aria2`).then(() => true, () => false)) {
    await unlink(partial).catch(() => undefined);
    await unlink(`${partial}.aria2`).catch(() => undefined);
  }
  let have = await fileSize(partial);
  // a partial bigger than the file is not a start of it
  if (have > size) {
    await unlink(partial);
    have = 0;
  }
  let hash = opts.hash ? createHash(opts.hash.algorithm) : null;
  if (hash) await hashPrefix(hash, partial, have);

  let lastError = 'The download failed.';
  let lastProgress = 0;
  const progress = (force = false) => {
    const now = Date.now();
    if (force || now - lastProgress >= PROGRESS_MS) {
      lastProgress = now;
      opts.onProgress?.(have);
    }
  };
  progress(true);

  for (let attempt = 0; attempt < tries && have < size; attempt++) {
    if (aborted(signal)) throw abortError();
    if (attempt > 0 && retryWaitMs > 0) await sleep(retryWaitMs, signal);
    const url = urls[attempt % urls.length];
    const idle = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const kick = () => {
      clearTimeout(timer);
      timer = setTimeout(() => idle.abort(), idleMs);
    };
    const sig = signal ? AbortSignal.any([signal, idle.signal]) : idle.signal;
    try {
      kick();
      const headers: Record<string, string> = { 'accept-encoding': 'identity' };
      if (have > 0) headers.range = `bytes=${have}-`;
      const res = await fetch(url, { headers, signal: sig, redirect: 'follow' });
      let append = have > 0;
      if (res.status === 206) {
        const range = contentRange(res.headers.get('content-range'));
        if (!range || range.start !== have) {
          await res.body?.cancel().catch(() => undefined);
          lastError = 'The server answered a different part of the file.';
          continue;
        }
        if (range.total !== null && range.total !== size) {
          await res.body?.cancel().catch(() => undefined);
          throw new DownloadError(`The file there has ${range.total} bytes, expected ${size}.`, false);
        }
      } else if (res.status === 200) {
        // the whole file (no range support, or nothing there yet)
        const length = Number(res.headers.get('content-length'));
        if (res.headers.get('content-length') !== null && length !== size) {
          await res.body?.cancel().catch(() => undefined);
          throw new DownloadError(`The file there has ${length} bytes, expected ${size}.`, false);
        }
        append = false;
        have = 0;
        if (hash) hash = createHash(opts.hash!.algorithm);
      } else if (res.status === 416) {
        // the partial doesn't fit what the server has: start over
        await res.body?.cancel().catch(() => undefined);
        await unlink(partial).catch(() => undefined);
        have = 0;
        if (hash) hash = createHash(opts.hash!.algorithm);
        lastError = 'The server refused to resume the download.';
        continue;
      } else {
        await res.body?.cancel().catch(() => undefined);
        lastError =
          res.status === 404
            ? 'The source does not have this file (404).'
            : res.status === 401 || res.status === 403
              ? 'The source refused the download (link expired?).'
              : `The source answered HTTP ${res.status}.`;
        continue;
      }
      if (!res.body) {
        lastError = 'The source sent no data.';
        continue;
      }

      const fh = await open(partial, append ? 'a' : 'w', 0o644);
      try {
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
          kick();
          if (have + chunk.length > size) throw new DownloadError(`The source sent more than ${size} bytes.`, false);
          await fh.write(chunk);
          hash?.update(chunk);
          have += chunk.length;
          progress();
        }
        await fh.sync();
      } finally {
        await fh.close();
      }
      progress(true);
      if (have < size) lastError = 'The download was cut off; the next try resumes it.';
    } catch (err) {
      if (err instanceof DownloadError) {
        if (!err.resumable) await unlink(partial).catch(() => undefined);
        throw err;
      }
      if (aborted(signal)) throw abortError();
      lastError = idle.signal.aborted
        ? 'The source stopped sending; the next try resumes it.'
        : `The download failed: ${(err as Error & { cause?: Error }).cause?.message ?? (err as Error).message}`;
      // keep what arrived: the next attempt resumes from there
      have = await fileSize(partial);
      if (hash) {
        hash = createHash(opts.hash!.algorithm);
        await hashPrefix(hash, partial, have);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  if (have !== size) throw new DownloadError(have > 0 ? `${lastError} (${have} of ${size} bytes)` : lastError, true);
  if (hash && opts.hash) {
    const got = hash.digest('hex');
    if (got !== opts.hash.hex) {
      await unlink(partial).catch(() => undefined);
      throw new DownloadError(`The ${opts.hash.algorithm} checksum does not match; the download was deleted and starts over next time.`, false);
    }
  }
}
