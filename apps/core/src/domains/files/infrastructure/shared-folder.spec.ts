import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';

process.env.FILES_DIR = mkdtempSync(join(tmpdir(), 'files-'));
process.env.FILES_MIN_FREE_MB = '1';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { SharedFolder, MAX_UPLOADS_PER_USER } = require('./shared-folder') as typeof import('./shared-folder');

const MB = 1024 ** 2;

/** A shared folder whose disk has FREE bytes free (minus what was written). */
async function folder(free: number) {
  const f = new SharedFolder();
  await f.onModuleInit();
  f.freeBytes = async () => free;
  return f;
}

/** Waits until N uploads are registered (an upload registers after a few awaits). */
async function inFlight(f: InstanceType<typeof SharedFolder>, n: number) {
  const size = () => (f as unknown as { inFlight: Map<symbol, unknown> }).inFlight.size;
  for (let i = 0; i < 200 && size() < n; i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(size(), n);
}

/** An upload whose body is still coming: end() finishes it. */
function pending(f: InstanceType<typeof SharedFolder>, name: string, length: number | null, user = 'u1') {
  const body = new PassThrough();
  const done = f.upload(name, body, { overwrite: false, length, user });
  return { body, done, end: () => body.end(Buffer.alloc(length ?? 10)) };
}

test('uploads: room is reserved for uploads still coming in', async () => {
  const f = await folder(1 * MB + 150);
  const a = pending(f, 'a.bin', 100);
  await inFlight(f, 1);
  // 100 of the 150 spare bytes are a's: 100 more don't fit
  await assert.rejects(f.upload('b.bin', new PassThrough(), { overwrite: false, length: 100, user: 'u2' }), (e: { status?: number }) => e.status === 507);
  a.end();
  await a.done;
  // a is done (the stub's free space doesn't shrink): its reservation is gone
  const c = pending(f, 'c.bin', 100, 'u2');
  c.end();
  await c.done;
});

test('uploads: a chunked upload is checked again while it streams', async () => {
  const f = await folder(1 * MB + 10);
  const body = new PassThrough();
  const done = f.upload('big.bin', body, { overwrite: false, length: null, user: 'u1' });
  // the first check passes (nothing written yet); then the disk "fills"
  await inFlight(f, 1);
  await new Promise((r) => setTimeout(r, 10));
  f.freeBytes = async () => 0;
  body.write(Buffer.alloc(33 * MB));
  body.end();
  await assert.rejects(done, (e: { status?: number }) => e.status === 507);
  assert.ok(!readdirSync(process.env.FILES_DIR!).includes('big.bin'));
  assert.ok(!readdirSync(process.env.FILES_DIR!).some((n) => n.startsWith('.upload-')));
});

test('uploads: an account runs at most MAX_UPLOADS_PER_USER at once', async () => {
  const f = await folder(1000 * MB);
  const running = Array.from({ length: MAX_UPLOADS_PER_USER }, (_, i) => pending(f, `p${i}.bin`, 10));
  await inFlight(f, MAX_UPLOADS_PER_USER);
  await assert.rejects(f.upload('one-more.bin', new PassThrough(), { overwrite: false, length: 10, user: 'u1' }), (e: { status?: number }) => e.status === 429);
  // another account still can
  const other = pending(f, 'other.bin', 10, 'u9');
  other.end();
  await other.done;
  for (const r of running) r.end();
  await Promise.all(running.map((r) => r.done));
});
