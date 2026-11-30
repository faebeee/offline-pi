import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// CORE_DATA_DIR is read when json-file loads: set it first
const dir = mkdtempSync(join(tmpdir(), 'auth-'));
process.env.DATA_DIR = dir;
/* eslint-disable @typescript-eslint/no-require-imports */
const { AuthService } = require('./auth.service') as typeof import('./auth.service');
const { SessionsStore, SESSION_COOKIE } = require('./sessions.store') as typeof import('./sessions.store');
/* eslint-enable @typescript-eslint/no-require-imports */
import type { UsersStore } from './users.store';

const kim = { id: 'u2', username: 'kim', role: 'user' as const };

async function setup() {
  const users = { byId: (id: string) => (id === kim.id ? kim : undefined), ready: async () => undefined, needsSetup: false } as unknown as UsersStore;
  const sessions = new SessionsStore();
  const auth = new AuthService(users, sessions);
  await auth.onModuleInit();
  const token = readFileSync(join(dir, 'cli.token'), 'utf8').trim();
  return { auth, sessions, token };
}

test('a session cookie resolves to its account until it is revoked', async () => {
  const { auth, sessions } = await setup();
  const t = await sessions.create(kim.id);
  assert.deepEqual(auth.resolve(`a=b; ${SESSION_COOKIE}=${encodeURIComponent(t)}`, undefined, '10.0.0.5'), kim);
  assert.equal(auth.resolve(`${SESSION_COOKIE}=${t}x`, undefined), null);
  assert.equal(auth.resolve(`${SESSION_COOKIE}=%E0%A4%A`, undefined), null);
  assert.equal(auth.resolve(undefined, undefined), null);
  // only the hash is stored, never the token
  assert.ok(!readFileSync(join(dir, 'sessions.json'), 'utf8').includes(t));
  assert.equal(statSync(join(dir, 'sessions.json')).mode & 0o777, 0o600);
  await sessions.revoke(t);
  assert.equal(auth.resolve(`${SESSION_COOKIE}=${t}`, undefined), null);
});

test('revokeUser ends every session of the account but the one kept', async () => {
  const { auth, sessions } = await setup();
  const a = await sessions.create(kim.id);
  const b = await sessions.create(kim.id);
  await sessions.revokeUser(kim.id, a);
  assert.ok(auth.resolve(`${SESSION_COOKIE}=${a}`, undefined));
  assert.equal(auth.resolve(`${SESSION_COOKIE}=${b}`, undefined), null);
});

test('the scripts\' token counts only from the Pi itself, and only exactly', async () => {
  const { auth, token } = await setup();
  assert.equal(statSync(join(dir, 'cli.token')).mode & 0o777, 0o600);
  assert.equal(auth.resolve(undefined, `Bearer ${token}`, '127.0.0.1')?.role, 'admin');
  assert.equal(auth.resolve(undefined, `Bearer ${token}`, '::ffff:127.0.0.1')?.local, true);
  assert.equal(auth.resolve(undefined, `Bearer ${token}`, '10.0.0.5'), null);
  assert.equal(auth.resolve(undefined, `Bearer ${token}`, undefined), null);
  assert.equal(auth.resolve(undefined, `Bearer ${token.slice(0, -1)}`, '127.0.0.1'), null);
  assert.equal(auth.resolve(undefined, `Basic ${token}`, '127.0.0.1'), null);
});
