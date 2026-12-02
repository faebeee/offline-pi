import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { download, DownloadError } from './downloader';

const BODY = randomBytes(256 * 1024);
const SHA = createHash('sha256').update(BODY).digest('hex');

interface ServerOpts {
  /** the first N requests stop after this many bytes (connection cut) */
  cutAfter?: number;
  cuts?: number;
  /** ignore Range, always send everything with 200 */
  noRange?: boolean;
}

/** A file server with Range support; records the Range header of each request. */
async function serve(opts: ServerOpts = {}): Promise<{ url: string; ranges: (string | undefined)[]; server: Server }> {
  const ranges: (string | undefined)[] = [];
  let cuts = opts.cuts ?? 0;
  const server = createServer((req, res) => {
    ranges.push(req.headers.range);
    if (req.url !== '/book.zim') {
      res.writeHead(404).end();
      return;
    }
    let start = 0;
    const m = /^bytes=(\d+)-$/.exec(req.headers.range ?? '');
    if (m && !opts.noRange) {
      start = Number(m[1]);
      if (start >= BODY.length) {
        res.writeHead(416, { 'content-range': `bytes */${BODY.length}` }).end();
        return;
      }
      res.writeHead(206, { 'content-range': `bytes ${start}-${BODY.length - 1}/${BODY.length}`, 'content-length': BODY.length - start });
    } else {
      res.writeHead(200, { 'content-length': BODY.length });
    }
    const part = BODY.subarray(start);
    if (cuts > 0 && opts.cutAfter !== undefined) {
      cuts--;
      res.write(part.subarray(0, opts.cutAfter), () => setTimeout(() => res.socket?.end(), 20));
      return;
    }
    res.end(part);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/book.zim`, ranges, server };
}

const dir = () => mkdtempSync(join(tmpdir(), 'dl-'));

test('download: a whole file, checksum verified', async () => {
  const s = await serve();
  const partial = join(dir(), 'book.zim');
  try {
    await download({ urls: [s.url], partial, size: BODY.length, hash: { algorithm: 'sha256', hex: SHA }, retryWaitMs: 0 });
    assert.deepEqual(readFileSync(partial), BODY);
  } finally {
    s.server.close();
  }
});

test('download: a cut connection resumes with Range, and the checksum covers both parts', async () => {
  const s = await serve({ cutAfter: 100_000, cuts: 1 });
  const partial = join(dir(), 'book.zim');
  try {
    await download({ urls: [s.url], partial, size: BODY.length, hash: { algorithm: 'sha256', hex: SHA }, retryWaitMs: 0 });
    assert.deepEqual(readFileSync(partial), BODY);
    assert.equal(s.ranges[0], undefined);
    assert.match(s.ranges[1] ?? '', /^bytes=\d+-$/);
  } finally {
    s.server.close();
  }
});

test('download: a partial file from an earlier run is resumed', async () => {
  const s = await serve();
  const partial = join(dir(), 'book.zim');
  writeFileSync(partial, BODY.subarray(0, 1234));
  try {
    await download({ urls: [s.url], partial, size: BODY.length, hash: { algorithm: 'sha256', hex: SHA }, retryWaitMs: 0 });
    assert.deepEqual(s.ranges, ['bytes=1234-']);
    assert.deepEqual(readFileSync(partial), BODY);
  } finally {
    s.server.close();
  }
});

test('download: a server without Range support sends it all again', async () => {
  const s = await serve({ noRange: true });
  const partial = join(dir(), 'book.zim');
  writeFileSync(partial, BODY.subarray(0, 1234));
  try {
    await download({ urls: [s.url], partial, size: BODY.length, hash: { algorithm: 'sha256', hex: SHA }, retryWaitMs: 0 });
    assert.deepEqual(readFileSync(partial), BODY);
  } finally {
    s.server.close();
  }
});

test('download: a wrong checksum deletes the partial file', async () => {
  const s = await serve();
  const partial = join(dir(), 'book.zim');
  try {
    await assert.rejects(
      download({ urls: [s.url], partial, size: BODY.length, hash: { algorithm: 'sha256', hex: '0'.repeat(64) }, retryWaitMs: 0 }),
      (e: DownloadError) => e instanceof DownloadError && !e.resumable && /checksum/.test(e.message),
    );
    assert.equal(existsSync(partial), false);
  } finally {
    s.server.close();
  }
});

test("download: an aria2c leftover (may have gaps) starts over", async () => {
  const s = await serve();
  const d = dir();
  const partial = join(d, 'book.zim');
  writeFileSync(partial, Buffer.alloc(5000));
  writeFileSync(`${partial}.aria2`, 'control');
  try {
    await download({ urls: [s.url], partial, size: BODY.length, hash: { algorithm: 'sha256', hex: SHA }, retryWaitMs: 0 });
    assert.deepEqual(s.ranges, [undefined]);
    assert.equal(existsSync(`${partial}.aria2`), false);
    assert.deepEqual(readFileSync(partial), BODY);
  } finally {
    s.server.close();
  }
});

test('download: mirrors are tried in turn; a missing file is not fatal while another has it', async () => {
  const s = await serve();
  const partial = join(dir(), 'book.zim');
  try {
    await download({ urls: [s.url.replace('book.zim', 'gone.zim'), s.url], partial, size: BODY.length, retryWaitMs: 0 });
    assert.equal(statSync(partial).size, BODY.length);
  } finally {
    s.server.close();
  }
});

test('download: too few bytes after every try keeps the partial for the next run', async () => {
  const s = await serve({ cutAfter: 1000, cuts: 100 });
  const partial = join(dir(), 'book.zim');
  try {
    await assert.rejects(
      download({ urls: [s.url], partial, size: BODY.length, tries: 3, retryWaitMs: 0 }),
      (e: DownloadError) => e instanceof DownloadError && e.resumable,
    );
    assert.equal(statSync(partial).size, 3000);
  } finally {
    s.server.close();
  }
});

test('download: a size that differs from the source fails', async () => {
  const s = await serve();
  const partial = join(dir(), 'book.zim');
  try {
    await assert.rejects(download({ urls: [s.url], partial, size: BODY.length - 1, retryWaitMs: 0 }), /bytes, expected/);
  } finally {
    s.server.close();
  }
});

test('download: abort stops it and keeps what arrived', async () => {
  const s = await serve({ cutAfter: 1000, cuts: 100 });
  const partial = join(dir(), 'book.zim');
  const ac = new AbortController();
  try {
    const run = download({ urls: [s.url], partial, size: BODY.length, signal: ac.signal, retryWaitMs: 50, tries: 100 });
    setTimeout(() => ac.abort(), 80);
    await assert.rejects(run, (e: Error) => e.name === 'AbortError');
    assert.ok(statSync(partial).size >= 1000);
  } finally {
    s.server.close();
  }
});
