import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'activity-'));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { ActivityStore, MAX_ACTIVITY } = require('./activity.store') as typeof import('./activity.store');

const admin = { id: 'a1', username: 'admin', role: 'admin' as const };
const anna = { id: 'u2', username: 'anna', role: 'user' as const };
const from = (user: typeof admin | typeof anna | undefined, ip = '::ffff:10.42.0.5') => ({ user, socket: { remoteAddress: ip } });

test('entries: who, what, from where; newest first, filtered by account and area, page by page', async () => {
  const s = new ActivityStore();
  await s.onModuleInit();
  s.record(from(admin), 'files.delete', 'Maps/old.pdf');
  s.record(from(anna), 'notes.delete', 'Shopping');
  s.record(from(undefined), 'auth.login', '', anna);
  s.record(from(admin), 'network.block', 'aa:bb:cc:dd:ee:ff');

  const all = s.list();
  assert.deepEqual(
    all.entries.map((e) => [e.action, e.actor?.name ?? null, e.target]),
    [
      ['network.block', 'admin', 'aa:bb:cc:dd:ee:ff'],
      ['auth.login', 'anna', ''],
      ['notes.delete', 'anna', 'Shopping'],
      ['files.delete', 'admin', 'Maps/old.pdf'],
    ],
  );
  assert.equal(all.entries[0].ip, '10.42.0.5');
  assert.equal(all.more, false);

  assert.deepEqual(s.list({ actor: 'u2' }).entries.map((e) => e.action), ['auth.login', 'notes.delete']);
  assert.deepEqual(s.list({ area: 'files' }).entries.map((e) => e.target), ['Maps/old.pdf']);

  const page = s.list({ limit: 2 });
  assert.equal(page.entries.length, 2);
  assert.equal(page.more, true);
  const next = s.list({ limit: 2, before: page.entries[1].seq });
  assert.deepEqual(next.entries.map((e) => e.action), ['notes.delete', 'files.delete']);
  assert.equal(next.more, false);
});

test('repeats are counted, failed logins too while other things happen in between', async () => {
  const s = new ActivityStore();
  await s.onModuleInit();
  const before = s.list().entries.length;
  s.record(from(admin), 'supplies.delete', 'Rice');
  s.record(from(admin), 'supplies.delete', 'Rice');
  s.record(from(undefined), 'auth.login-failed', 'anna', null);
  s.record(from(admin), 'files.delete', 'a.txt');
  s.record(from(undefined), 'auth.login-failed', 'anna', null);
  s.record(from(undefined, '10.42.0.9'), 'auth.login-failed', 'anna', null);

  const top = s.list().entries;
  assert.equal(top.length - before, 4);
  assert.deepEqual(
    top.slice(0, 4).map((e) => [e.action, e.ip, e.count]),
    [
      ['auth.login-failed', '10.42.0.9', 1],
      ['auth.login-failed', '10.42.0.5', 2],
      ['files.delete', '10.42.0.5', 1],
      ['supplies.delete', '10.42.0.5', 2],
    ],
  );
  assert.equal(top[1].actor, null);
});

test('kept across a restart, at most MAX_ACTIVITY entries', async () => {
  const s = new ActivityStore();
  await s.onModuleInit();
  for (let i = 0; i < MAX_ACTIVITY + 10; i++) s.record(from(admin), 'files.upload', `f${i}.txt`);
  await s.onModuleDestroy();
  const saved = JSON.parse(readFileSync(join(process.env.DATA_DIR!, 'activity.json'), 'utf8')) as { entries: unknown[] };
  assert.equal(saved.entries.length, MAX_ACTIVITY);

  const again = new ActivityStore();
  await again.onModuleInit();
  const newest = again.list({ limit: 1 }).entries[0];
  assert.equal(newest.target, `f${MAX_ACTIVITY + 9}.txt`);
  // a new entry continues the numbering
  again.record(from(anna), 'notes.delete', 'x');
  assert.ok(again.list({ limit: 1 }).entries[0].seq > newest.seq);
});
