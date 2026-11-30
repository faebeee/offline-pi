import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { SessionUser } from '../../../platform/auth/auth.service';
import { HybridClock } from '../../../platform/instance/hlc';
import type { InstanceService } from '../../../platform/instance/instance.service';
import { cleanContent, emptyContent } from './missions.model';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'missions-'));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { MissionsStore } = require('./missions.store') as typeof import('./missions.store');

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const admin: SessionUser = { id: 'u1', username: 'admin', role: 'admin' };
const user: SessionUser = { id: 'u2', username: 'kim', role: 'user' };

function store(id: string, name: string) {
  const clock = new HybridClock(id, () => Date.now());
  return new MissionsStore({ id, name, now: () => clock.now(), receive: (h: string) => clock.receive(h) } as unknown as InstanceService);
}

test('content is checked: bad entries dropped, references to missing waypoints and members cleared, timetable sorted', () => {
  const c = cleanContent(
    {
      status: 'hacked',
      start: '2026-12-01 08:00',
      waypointList: [{ id: 'w1aaaaaa', name: 'School', kind: 'meeting', lat: 46.9, lon: 7.4 }, { name: 'Nowhere', lat: 200, lon: 0 }],
      team: [{ id: 'm1aaaaaa', name: 'Kim', role: 'Lead', extra: 'x' }, { name: '' }],
      timetable: [
        { at: '2026-12-01T10:00', title: 'Arrive', waypointId: 'w1aaaaaa', assigneeId: 'gone' },
        { at: '2026-12-01T08:00', title: 'Leave', assigneeId: 'm1aaaaaa' },
        { at: 'soon', title: 'Bad time' },
      ],
      checklist: [{ text: 'Water', group: 'gear', quantity: '10 L', done: 'yes' }],
      risks: [{ title: 'River crossing', level: 'extreme' }],
    },
    emptyContent('Test'),
  );
  assert.equal(c.status, 'planning');
  assert.equal(c.start, null);
  assert.deepEqual(c.waypointList.map((w) => w.name), ['School']);
  assert.deepEqual(Object.keys(c.team[0]).sort(), ['callsign', 'contact', 'id', 'name', 'role']);
  assert.deepEqual(c.timetable.map((e) => [e.title, e.waypointId, e.assigneeId]), [['Leave', null, 'm1aaaaaa'], ['Arrive', 'w1aaaaaa', null]]);
  assert.equal(c.checklist[0].done, false);
  assert.equal(c.risks[0].level, 'medium');
});

test('duplicate resets times, status and done marks; delete is for admins and the creator', async () => {
  const a = store(A, 'A');
  const m = await a.create({ title: 'Supply run' }, user);
  await a.update(m.id, { status: 'done', start: '2026-12-01T08:00', checklist: [{ id: 'c1aaaaaa', text: 'Fuel', group: 'gear', quantity: '', done: true }] }, user);
  const copy = await a.duplicate(m.id, admin);
  assert.equal(copy.title, 'Supply run (copy)');
  assert.equal(copy.status, 'planning');
  assert.equal(copy.start, null);
  assert.equal(copy.checklist[0].done, false);
  await assert.rejects(a.remove(copy.id, user), /Only an admin/);
  await a.remove(m.id, user);
  assert.deepEqual(a.list().map((x) => x.title), ['Supply run (copy)']);
});

test('only shared missions travel; the later change wins; deletion travels', async () => {
  const a = store(A, 'A');
  const b = store(B, 'B');
  const shared = await a.create({ title: 'Search the valley', sync: true }, admin);
  await a.create({ title: 'Private', sync: false }, admin);
  await a.update(shared.id, { waypointList: [{ id: 'w1aaaaaa', name: 'Bridge', kind: 'objective', lat: 46.8, lon: 7.5, note: '' }] }, admin);
  let c = a.changes(0);
  await b.applyRemote(c.missions, c.tombstones);
  assert.deepEqual(b.list().map((x) => [x.title, x.waypoints, x.origin?.name]), [['Search the valley', 1, 'A']]);
  await b.update(shared.id, { status: 'active' }, admin);
  const cb = b.changes(0);
  await a.applyRemote(cb.missions, cb.tombstones);
  assert.equal(a.get(shared.id, admin).status, 'active');
  const cursor = c.next;
  await a.remove(shared.id, admin);
  c = a.changes(cursor);
  await b.applyRemote(c.missions, c.tombstones);
  assert.equal(b.list().length, 0);
});

test('the map layer lists the waypoints of open missions only', async () => {
  const a = store(A, 'A');
  const open = await a.create({ title: 'Open' }, admin);
  const done = await a.create({ title: 'Done' }, admin);
  const wp = (id: string, name: string) => ({ id, name, kind: 'camp' as const, lat: 46.7, lon: 7.6, note: '' });
  await a.update(open.id, { route: true, waypointList: [wp('a1', 'Camp'), wp('a2', 'Hut')] }, admin);
  await a.update(done.id, { status: 'done', waypointList: [wp('b1', 'Old')] }, admin);
  assert.deepEqual(a.waypoints().map((w) => [w.missionTitle, w.name, w.index, w.route]), [['Open', 'Camp', 0, true], ['Open', 'Hut', 1, true]]);
});

test('only the creator or an admin changes who a mission is shared with', async () => {
  const s = store(A, 'A');
  const sam: SessionUser = { id: 'u3', username: 'sam', role: 'user' };
  const m = await s.create({ title: 'Kim\'s mission' }, user);
  assert.equal(s.get(m.id, sam).canShare, false);
  await assert.rejects(s.update(m.id, { sync: true }, sam), /change who this mission is shared with/);
  assert.equal((await s.update(m.id, { title: 'Renamed', sync: false }, sam)).title, 'Renamed');
  assert.equal((await s.update(m.id, { sync: true }, user)).sync, true);
  assert.equal(s.get(m.id, admin).canShare, true);
});
