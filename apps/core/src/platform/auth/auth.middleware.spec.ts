import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SessionUser } from './auth.service';
import { access, adminOnlyPath, rulePath } from './auth.middleware';

const admin: SessionUser = { id: 'u1', username: 'admin', role: 'admin' };
const user: SessionUser = { id: 'u2', username: 'kim', role: 'user' };
const ADMIN_IDS = ['users', 'logs', 'settings'];

test('rulePath: case and repeated slashes never change which rule applies', () => {
  assert.equal(rulePath('/API//Users///x'), '/api/users/x');
});

test('access: /api and /svc need a login, the login screen and the web app do not', () => {
  for (const p of ['/api/board/posts', '/svc/maps/tiles/x', '/api', '/svc', '/API/board', '//api/board']) {
    assert.equal(access(p, null, ADMIN_IDS), 'login', p);
  }
  for (const p of ['/', '/maps', '/assets/index.js', '/ui/outpost.css', '/api/auth/login', '/api/auth/state', '/API/Auth/Login', '/api/system/status', '/api/sync/pair']) {
    assert.equal(access(p, null, ADMIN_IDS), 'ok', p);
  }
  assert.equal(access('/api/board/posts', user, ADMIN_IDS), 'ok');
});

test('access: peer routes only on a plain spelling', () => {
  assert.equal(access('/api/sync/peer/hello', null, ADMIN_IDS), 'ok');
  for (const p of ['/api/sync/peer/../../users', '/api/sync/peer/%2e%2e/x', '/api/sync/peer/..%2fusers', '/api/sync/peer/x%5cy', '/api/sync/peer/./x']) {
    assert.equal(access(p, null, ADMIN_IDS), 'login', p);
  }
});

test('access: admin-only screens and the API docs are refused to users', () => {
  for (const p of ['/api/users', '/api/users/u1', '/API/Users', '/api//logs/lines', '/api/docs', '/api/docs/swagger-ui.css', '/api/docs-json', '/api/openapi.json']) {
    assert.equal(access(p, user, ADMIN_IDS), 'admin', p);
    assert.equal(access(p, admin, ADMIN_IDS), 'ok', p);
  }
  // a prefix of an id is not the id
  assert.equal(access('/api/usersx', user, ADMIN_IDS), 'ok');
  assert.equal(adminOnlyPath('/api/auth/login', ['auth']), false);
});
