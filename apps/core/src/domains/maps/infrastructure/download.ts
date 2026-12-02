import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { UPSTREAM } from './paths';

export type FetchOptions = {
  /** more than this is refused (a wrong or hostile answer must not fill the disk) */
  maxBytes: number;
  signal?: AbortSignal;
  /** a few times a second while bytes arrive */
  onProgress?: (received: number, total: number) => void;
};

/** GET URL as a stream of at most maxBytes; the response headers within 60 s. */
export async function fetchStream(url: string, options: FetchOptions): Promise<Readable> {
  // the timeout is for the answer only: the body may take as long as it takes
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 60_000);
  const res = await fetch(url, {
    headers: { 'User-Agent': UPSTREAM.userAgent },
    signal: options.signal ? AbortSignal.any([options.signal, ctl.signal]) : ctl.signal,
  })
    .catch((err: Error) => {
      throw new Error(`GET ${url} failed: ${(err.cause as Error | undefined)?.message ?? err.message}`);
    })
    .finally(() => clearTimeout(timer));
  if (!res.ok || !res.body) throw new Error(`GET ${url} answered ${res.status}`);
  const total = Number(res.headers.get('content-length') ?? 0);
  if (total > options.maxBytes) throw new Error(`GET ${url}: ${total} bytes is more than expected`);
  let received = 0;
  let last = 0;
  const count = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      received += chunk.length;
      if (received > options.maxBytes) return cb(new Error(`GET ${url}: more data than expected`));
      const now = Date.now();
      if (now - last > 250) {
        last = now;
        options.onProgress?.(received, total);
      }
      cb(null, chunk);
    },
    flush(cb) {
      options.onProgress?.(received, total || received);
      cb();
    },
  });
  const body = Readable.fromWeb(res.body as import('node:stream/web').ReadableStream<Uint8Array>, { signal: options.signal });
  body.on('error', (err) => count.destroy(err));
  count.on('close', () => body.destroy());
  return body.pipe(count);
}

/** Downloads URL to DEST: written next to it first, renamed into place when complete. */
export async function downloadFile(url: string, dest: string, options: FetchOptions): Promise<void> {
  await mkdir(dirname(dest), { recursive: true });
  const tmp = `${dest}.download`;
  try {
    await pipeline(await fetchStream(url, options), createWriteStream(tmp), { signal: options.signal });
    await rename(tmp, dest);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}
