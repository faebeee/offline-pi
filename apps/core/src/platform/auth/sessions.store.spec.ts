import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'sessions-'));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { SessionsStore, MAX_SESSIONS_PER_USER } = require('./sessions.store') as typeof import('./sessions.store');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { deviceOf } = require('./device') as typeof import('./device');

const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

test('deviceOf names browser and system', () => {
  assert.equal(deviceOf(ANDROID), 'Chrome on Android');
  assert.equal(deviceOf(IPHONE), 'Safari on iPhone');
  assert.equal(deviceOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0'), 'Edge on Windows');
  assert.equal(deviceOf('curl/8.7.1'), 'curl');
  assert.equal(deviceOf(undefined), 'Unknown device');
});

test('logins: listed per account, the current one marked, one can be ended by its ref', async () => {
  const s = new SessionsStore();
  await s.onModuleInit();
  const phone = await s.create('u1', { userAgent: ANDROID, ip: '::ffff:10.42.0.7' });
  const laptop = await s.create('u1', { userAgent: IPHONE, ip: '10.42.0.8' });
  await s.create('u2', { userAgent: ANDROID });

  const list = s.list('u1', [laptop]);
  assert.equal(list.length, 2);
  assert.deepEqual(list.map((l) => l.current).sort(), [false, true]);
  const p = list.find((l) => !l.current)!;
  assert.equal(p.device, 'Chrome on Android');
  assert.equal(p.ip, '10.42.0.7');
  assert.match(p.ref, /^[0-9a-f]{16}$/);
  // the file holds neither the token nor the ref
  const file = readFileSync(join(process.env.DATA_DIR!, 'sessions.json'), 'utf8');
  assert.ok(!file.includes(phone) && !file.includes(p.ref));

  // another account's ref does nothing
  assert.equal(await s.revokeRef('u2', p.ref), false);
  assert.equal(await s.revokeRef('u1', p.ref), true);
  assert.equal(s.userOf(phone), null);
  assert.equal(s.userOf(laptop), 'u1');

  // touching updates where it was used from (written later, not per request)
  s.touch(laptop, '10.42.0.99');
  assert.equal(s.list('u1')[0]!.ip, '10.42.0.99');
  await s.onModuleDestroy();
  const again = new SessionsStore();
  await again.onModuleInit();
  assert.equal(again.list('u1')[0]!.ip, '10.42.0.99');
});

test('logins: at most MAX_SESSIONS_PER_USER per account, the oldest ends', async () => {
  const s = new SessionsStore();
  await s.onModuleInit();
  const first = await s.create('u3');
  for (let i = 0; i < MAX_SESSIONS_PER_USER; i++) await s.create('u3');
  assert.equal(s.list('u3').length, MAX_SESSIONS_PER_USER);
  assert.equal(s.userOf(first), null);
});
