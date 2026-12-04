import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { safeEntryPath, ZipError, ZipReader } from './zip-reader';
import { ZipWriter } from './zip-writer';

test('zip reader: reads back what ZipWriter wrote, deflated and stored, with modes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'zipr-'));
  const path = join(dir, 'a.zip');
  const big = Buffer.alloc(2 * 1024 * 1024, 'outpost ');
  const w = await ZipWriter.create(path);
  await w.addBuffer('core/users.json', Buffer.from('{"users":[]}'), { mode: 0o600 });
  await w.addBuffer('files/photo.jpg', Buffer.from([1, 2, 3]), { compress: false });
  await w.addBuffer('files/big.txt', big);
  await w.addBuffer('empty', Buffer.alloc(0));
  await w.addSymlink('link', 'core/users.json');
  await w.close();

  const r = await ZipReader.open(path);
  try {
    assert.deepEqual(
      r.entries.map((e) => [e.name, e.kind]),
      [
        ['core/users.json', 'file'],
        ['files/photo.jpg', 'file'],
        ['files/big.txt', 'file'],
        ['empty', 'file'],
        ['link', 'symlink'],
      ],
    );
    assert.equal(r.entries[0].mode, 0o600);
    assert.equal((await r.read(r.entries[0])).toString(), '{"users":[]}');
    assert.deepEqual([...(await r.read(r.entries[1]))], [1, 2, 3]);
    const out = join(dir, 'big.txt');
    await r.extract(r.entries[2], out);
    assert.equal(readFileSync(out).length, big.length);
    assert.equal((await r.read(r.entries[3])).length, 0);
    await assert.rejects(r.stream(r.entries[4]), ZipError);
  } finally {
    await r.close();
  }
});

test('zip reader: a damaged entry fails its CRC check, a non-zip is refused', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'zipr-'));
  const path = join(dir, 'a.zip');
  const w = await ZipWriter.create(path);
  await w.addBuffer('a.txt', Buffer.from('hello hello hello'), { compress: false });
  await w.close();
  const bytes = readFileSync(path);
  const at = bytes.indexOf('hello');
  bytes[at] = 'j'.charCodeAt(0);
  writeFileSync(path, bytes);
  const r = await ZipReader.open(path);
  await assert.rejects(r.read(r.entries[0]), /damaged/);
  await r.close();

  const junk = join(dir, 'junk.zip');
  writeFileSync(junk, 'not a zip at all, just some text that is long enough');
  await assert.rejects(ZipReader.open(junk), ZipError);
  assert.ok(statSync(junk).size > 0);
});

test('safeEntryPath: no way out of the target folder', () => {
  assert.equal(safeEntryPath('core/users.json'), 'core/users.json');
  assert.equal(safeEntryPath('core/sync/'), 'core/sync');
  for (const bad of ['', '/etc/passwd', '../x', 'core/../../x', 'core/./x', 'a//b', 'C:/x', 'a\\b', 'a\0b']) {
    assert.equal(safeEntryPath(bad), null, bad);
  }
});
