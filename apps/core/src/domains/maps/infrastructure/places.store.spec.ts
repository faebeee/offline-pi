import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { HybridClock } from '../../../platform/instance/hlc';
import type { InstanceService } from '../../../platform/instance/instance.service';

const dir = mkdtempSync(join(tmpdir(), 'places-'));
process.env.DATA_DIR = join(dir, 'core');
process.env.MAPS_PATH = join(dir, 'maps');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PlacesStore, MAX_PLACES } = require('./places.store') as typeof import('./places.store');

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';

function store(id: string, name: string, wall: () => number = Date.now) {
  const clock = new HybridClock(id, wall);
  return new PlacesStore({ id, name, now: () => clock.now(), receive: (h: string) => clock.receive(h) } as unknown as InstanceService);
}

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

test('create, update, list by box, delete leaves a tombstone in the wire format', async () => {
  const a = store(A, 'A');
  await a.load();
  const p = await a.create({ name: ' Well ', emoji: '💧', lat: 46.9, lon: 7.4 });
  assert.equal(p.name, 'Well');
  await a.create({ name: 'Far away', emoji: '📍', lat: -33, lon: 151 });
  assert.deepEqual(a.list([7, 46, 8, 47]).map((x) => x.name), ['Well']);
  const u = await a.update(p.id, { name: 'Spring' });
  assert.equal(u.name, 'Spring');
  assert.equal(u.lat, 46.9);
  await assert.rejects(a.create({ name: 'x', emoji: '📍', lat: 91, lon: 0 }), /lat must be between/);
  await a.remove(p.id);
  const c = a.changes(0, null);
  assert.deepEqual(c.pois.map((x) => x.name), ['Far away']);
  assert.equal(c.tombstones.length, 1);
  assert.equal(c.tombstones[0].id, p.id);
  assert.equal(c.tombstones[0].origin, A);
  assert.ok(!Number.isNaN(Date.parse(c.tombstones[0].deletedAt)));
  assert.equal(c.more, false);
  // saved: a new store reads the same
  const again = store(A, 'A');
  await again.load();
  assert.deepEqual(again.list().map((x) => x.name), ['Far away']);
  assert.equal(again.changes(0, null).tombstones.length, 1);
});

test('merge: the later change wins, a deletion is not undone by an older copy, boxes limit what is offered', async () => {
  const a = store(A, 'A');
  const b = store(B, 'B');
  const p = await a.create({ name: 'Camp', emoji: '🏕️', lat: 46, lon: 7 });
  await a.create({ name: 'Elsewhere', emoji: '📍', lat: 10, lon: 10 });
  const first = a.changes(0, [[6, 45, 8, 47]]);
  assert.deepEqual(first.pois.map((x) => x.name), ['Camp']);
  assert.deepEqual(await b.applyRemote(first.pois, first.tombstones), { added: 1, updated: 0, deleted: 0, skipped: 0 });
  const oldCopy = first.pois[0];

  // b renames it later: a takes it
  await b.update(p.id, { name: 'Base camp' });
  const fromB = b.changes(0, null);
  assert.equal((await a.applyRemote(fromB.pois, fromB.tombstones)).updated, 1);
  assert.equal(a.get(p.id)?.name, 'Base camp');
  // an older copy changes nothing
  assert.equal((await a.applyRemote([oldCopy], [])).updated, 0);
  assert.equal(a.get(p.id)?.name, 'Base camp');

  // a deletes it: b deletes too, and the old copy doesn't bring it back
  await a.remove(p.id);
  const del = a.changes(0, null);
  assert.equal((await b.applyRemote([], del.tombstones)).deleted, 1);
  assert.equal(b.get(p.id), undefined);
  assert.equal((await b.applyRemote([oldCopy], [])).added, 0);
  assert.equal(b.get(p.id), undefined);

  // untrusted input is skipped
  const bad = await b.applyRemote([{ id: 'x' }, { ...oldCopy, id: uuid(99), hlc: '9999999999999-0000-' + A }, { ...oldCopy, id: uuid(98), lat: 300 }], [{ id: uuid(5), hlc: 'nope' }]);
  assert.deepEqual(bad, { added: 0, updated: 0, deleted: 0, skipped: 4 });
});

test('changes are paged by seq', async () => {
  const a = store(A, 'A');
  for (let i = 0; i < 5; i++) await a.create({ name: `P${i}`, emoji: '📍', lat: 0, lon: i });
  const base = a.changes(0, null).next - 5;
  const page = a.changes(base, null, 2);
  assert.equal(page.pois.length, 2);
  assert.equal(page.more, true);
  const rest = a.changes(page.next, null, 10);
  assert.deepEqual(rest.pois.map((x) => x.name), ['P2', 'P3', 'P4']);
  assert.equal(rest.more, false);
});

test(`at most ${MAX_PLACES} places: a sync beyond it is skipped, a new one refused`, async () => {
  const a = store(A, 'A');
  await a.load();
  const have = a.count();
  const hlc = new HybridClock(B);
  const many = Array.from({ length: MAX_PLACES - have + 3 }, (_, i) => ({
    id: uuid(100_000 + i), name: `P${i}`, emoji: '📍', lat: 1, lon: 1,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), origin: B, originName: 'B', hlc: hlc.now(),
  }));
  const r = await a.applyRemote(many, []);
  assert.equal(r.added, MAX_PLACES - have);
  assert.equal(r.skipped, 3);
  assert.equal(a.count(), MAX_PLACES);
  await assert.rejects(a.create({ name: 'one more', emoji: '📍', lat: 0, lon: 0 }), /places on the map already/);
  // the file holds them all, and they come back
  const saved = JSON.parse(readFileSync(join(process.env.DATA_DIR!, 'places.json'), 'utf8')) as { places: unknown[] };
  assert.equal(saved.places.length, MAX_PLACES);
});
