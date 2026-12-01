import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { JsonFile } from './json-file';

const dir = () => mkdtempSync(join(tmpdir(), 'jsonfile-'));

test('JsonFile: saves atomically (no temp file left), with the mode asked for', async () => {
  const d = dir();
  const f = new JsonFile<{ n: number }>(join(d, 'a.json'), () => ({ n: 0 }), { mode: 0o600 });
  assert.deepEqual(await f.load(), { n: 0 });
  await Promise.all([f.save({ n: 1 }), f.save({ n: 2 }), f.save({ n: 3 })]);
  assert.deepEqual(await f.load(), { n: 3 });
  assert.deepEqual(readdirSync(d), ['a.json']);
  assert.equal(statSync(join(d, 'a.json')).mode & 0o777, 0o600);
});

test('JsonFile: a broken file is moved aside, not overwritten by the next save', async () => {
  const d = dir();
  writeFileSync(join(d, 'notes.json'), '{"notes": [{"id": "half');
  const f = new JsonFile<{ notes?: unknown[] }>(join(d, 'notes.json'), () => ({}));
  assert.deepEqual(await f.load(), {});
  await f.save({ notes: [] });
  const aside = readdirSync(d).filter((n) => n.startsWith('notes.json.broken-'));
  assert.equal(aside.length, 1);
  assert.equal(readFileSync(join(d, aside[0]), 'utf8'), '{"notes": [{"id": "half');
});

test('JsonFile: a broken critical file (accounts) stops instead of starting over', async () => {
  const d = dir();
  writeFileSync(join(d, 'users.json'), '');
  const f = new JsonFile<{ users?: unknown[] }>(join(d, 'users.json'), () => ({}), { critical: true });
  await assert.rejects(f.load(), /users\.json exists but can't be read/);
  // left where it is, untouched
  assert.deepEqual(readdirSync(d), ['users.json']);
  // missing is fine: that is the first run
  assert.deepEqual(await new JsonFile(join(d, 'none.json'), () => ({}), { critical: true }).load(), {});
});
