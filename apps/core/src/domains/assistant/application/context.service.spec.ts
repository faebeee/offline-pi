import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { SessionUser } from '../../../platform/auth/auth.service';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'assistant-'));
/* eslint-disable @typescript-eslint/no-require-imports */
const { ContextService } = require('./context.service') as typeof import('./context.service');
const { DocsReader } = require('../../info/infrastructure/docs.reader') as typeof import('../../info/infrastructure/docs.reader');

const admin: SessionUser = { id: 'a', username: 'anna', role: 'admin' };
const user: SessionUser = { id: 'u', username: 'kim', role: 'user' };

const mod = (id: string, label: string, extra: Record<string, unknown> = {}) => ({
  id, label, path: `/${id}/`, description: `${label} screen.`, installed: true, adminOnly: false, optional: false, state: 'missing', ...extra,
});
const modules = {
  list: () => [
    mod('maps', 'Maps', { optional: true, state: 'running' }),
    mod('knowledge', 'Library', { path: '/library/', optional: true, state: 'exited' }),
    mod('notes', 'Notes'),
    mod('sync', 'Sync', { adminOnly: true }),
    mod('network', 'Network', { optional: true, installed: false }),
  ],
};
const fakes = {
  instance: { name: 'Base camp' },
  board: { status: () => ({ total: 2, kinds: { need: { open: 1, done: 0 }, offer: { open: 1, done: 0 }, notice: { open: 0, done: 0 }, checkin: { open: 0, done: 0 } } }), list: () => [] },
  supplies: { status: () => ({ items: 5, expired: 1, expiring: 0, low: 2, waterDays: 3.5, settings: { people: 2 } }) },
  missions: { list: () => [{ title: 'Supply run', status: 'active', start: '2026-12-02T07:00' }, { title: 'Old', status: 'done', start: null }] },
  instructions: { get: () => ({ text: 'Our meeting point is the school gym.' }) },
};
const ctx = () =>
  new ContextService(fakes.instance as never, modules as never, new DocsReader(), fakes.board as never, fakes.supplies as never, fakes.missions as never, fakes.instructions as never);

test('screens: installed only, admin-only ones for admins, switched-off modules marked', async () => {
  const forUser = await ctx().build(user, 'hello', '');
  assert.match(forUser.system, /\[Maps\]\(\/maps\)/);
  assert.match(forUser.system, /\[Library\]\(\/library\).*switched off/);
  assert.doesNotMatch(forUser.system, /\[Sync\]/);
  assert.doesNotMatch(forUser.system, /\[Network\]/);
  const forAdmin = await ctx().build(admin, 'hello', '');
  assert.match(forAdmin.system, /\[Sync\]\(\/sync\).*admins only/);
});

test('the manual sections that fit the question, with their pages as sources', async () => {
  const maps = await ctx().build(user, 'How do I download a map region?', '');
  assert.ok(maps.sources.some((s) => s.path === '/info/modules/maps'), JSON.stringify(maps.sources));
  assert.ok(maps.system.length < 12_000, `system prompt ${maps.system.length} chars`);
  const mission = await ctx().build(user, 'print a mission briefing with the map', '');
  assert.ok(mission.sources.some((s) => s.path === '/info/modules/missions'), JSON.stringify(mission.sources));
  // admin pages are not offered to users
  const sync = await ctx().build(user, 'pair two devices and sync', '');
  assert.ok(!sync.sources.some((s) => s.path.includes('modules/sync')), JSON.stringify(sync.sources));
  const syncAdmin = await ctx().build(admin, 'pair two devices and sync', '');
  assert.ok(syncAdmin.sources.some((s) => s.path.includes('modules/sync')), JSON.stringify(syncAdmin.sources));
});

test('situation and local instructions are included', async () => {
  const c = await ctx().build(user, 'what should I do today', '');
  assert.match(c.system, /"Supply run" \(active, 2026-12-02 07:00\)/);
  assert.doesNotMatch(c.system, /"Old"/);
  assert.match(c.system, /1 expired, 2 running low\); water lasts about 3.5 days for 2 people/);
  assert.match(c.system, /meeting point is the school gym/);
  assert.match(c.system, /talking to kim \(a user/);
});

test('a question without the screen\'s name still finds its page (rare words count more)', async () => {
  const c = await ctx().build(user, 'I want to plan a supply run with a timetable and print it. How?', '');
  assert.equal(c.sources[0]?.path, '/info/modules/missions', JSON.stringify(c.sources));
});

test('words that belong together in the question count extra ("supply run")', async () => {
  const c = await ctx().build(user, 'How do I plan a supply run?', '');
  assert.equal(c.sources[0]?.path, '/info/modules/missions', JSON.stringify(c.sources));
});
