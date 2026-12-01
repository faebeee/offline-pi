import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'names-'));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DeviceNamesStore, normalizeMac } = require('./device-names.store') as typeof import('./device-names.store');

test('normalizeMac accepts colons and dashes, nothing else', () => {
  assert.equal(normalizeMac('B8-27-EB-11-22-33'), 'b8:27:eb:11:22:33');
  assert.equal(normalizeMac(' b8:27:eb:11:22:33 '), 'b8:27:eb:11:22:33');
  assert.equal(normalizeMac('b8:27:eb:11:22'), null);
  assert.equal(normalizeMac('../../etc'), null);
});

test('device names: set, trimmed and capped, removed, kept across a restart', async () => {
  const s = new DeviceNamesStore();
  await s.onModuleInit();
  assert.equal(await s.set('b8:27:eb:11:22:33', "  Anna's phone  "), true);
  await s.set('b8:27:eb:11:22:44', 'x'.repeat(100));
  assert.equal(s.get('b8:27:eb:11:22:33'), "Anna's phone");
  assert.equal(s.get('b8:27:eb:11:22:44')!.length, 40);
  await s.set('b8:27:eb:11:22:44', '');
  const again = new DeviceNamesStore();
  await again.onModuleInit();
  assert.equal(again.get('b8:27:eb:11:22:33'), "Anna's phone");
  assert.equal(again.get('b8:27:eb:11:22:44'), null);
});
