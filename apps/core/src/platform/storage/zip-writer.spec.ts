import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { lstatSync, mkdtempSync, readFileSync, readlinkSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { ZipWriter } from './zip-writer';

const hasUnzip = spawnSync('unzip', ['-v']).status === 0;

test('zip: files, a big compressible stream, an executable and a symlink come back as written', { skip: !hasUnzip && 'no unzip here' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'zip-'));
  const src = join(dir, 'source.txt');
  writeFileSync(src, 'hello from disk\n');
  const zip = join(dir, 'out.zip');
  const w = await ZipWriter.create(zip);
  await w.addFile('a/source.txt', src);
  await w.addBuffer('run.sh', Buffer.from('#!/bin/sh\necho hi\n'), { mode: 0o755 });
  await w.addBuffer('stored.bin', Buffer.from([0, 1, 2, 3, 255]), { compress: false });
  const big = Buffer.alloc(3 * 1024 * 1024, 'outpost ');
  await w.addStream('big/stream.txt', Readable.from([big.subarray(0, 1_000_000), big.subarray(1_000_000)]));
  await w.addSymlink('link', 'a/source.txt');
  await w.close();
  assert.ok(statSync(zip).size < big.length / 10, 'deflated');

  // unzip checks every CRC and size
  const t = spawnSync('unzip', ['-t', zip], { encoding: 'utf8' });
  assert.equal(t.status, 0, t.stdout + t.stderr);
  const out = join(dir, 'x');
  execFileSync('unzip', ['-q', zip, '-d', out]);
  assert.equal(readFileSync(join(out, 'a/source.txt'), 'utf8'), 'hello from disk\n');
  assert.equal(statSync(join(out, 'run.sh')).mode & 0o777, 0o755);
  assert.deepEqual([...readFileSync(join(out, 'stored.bin'))], [0, 1, 2, 3, 255]);
  assert.equal(readFileSync(join(out, 'big/stream.txt')).length, big.length);
  assert.ok(lstatSync(join(out, 'link')).isSymbolicLink());
  assert.equal(readlinkSync(join(out, 'link')), 'a/source.txt');
});
