import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { HybridClock } from '../../../platform/instance/hlc';
import type { InstanceService } from '../../../platform/instance/instance.service';

const dir = mkdtempSync(join(tmpdir(), 'places-migration-'));
process.env.DATA_DIR = join(dir, 'core');
process.env.MAPS_PATH = join(dir, 'maps');
mkdirSync(process.env.MAPS_PATH, { recursive: true });
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PlacesStore } = require('./places.store') as typeof import('./places.store');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { sqliteTime } = require('./places-migration') as typeof import('./places-migration');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

const SELF = '00000000-0000-4000-8000-00000000000a';
const PEER = '00000000-0000-4000-8000-00000000000b';
const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const GONE = '33333333-3333-4333-8333-333333333333';

function store() {
  const clock = new HybridClock(SELF);
  return new PlacesStore({ id: SELF, name: 'Base', now: () => clock.now(), receive: (h: string) => clock.receive(h) } as unknown as InstanceService);
}

/** The maps container's database, as its TypeORM migrations left it. */
function legacyDb(file: string) {
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE "pois" ("id" varchar PRIMARY KEY NOT NULL, "name" varchar(80) NOT NULL, "emoji" varchar(16) NOT NULL, "lat" double precision NOT NULL, "lon" double precision NOT NULL, "created_at" datetime NOT NULL DEFAULT (datetime('now')), "updated_at" datetime NOT NULL DEFAULT (datetime('now')), "origin" varchar(64), "origin_name" varchar(40), "hlc" varchar(96), "seq" integer NOT NULL DEFAULT (0));
    CREATE TABLE "poi_tombstones" ("id" varchar PRIMARY KEY NOT NULL, "origin" varchar(64), "hlc" varchar(96) NOT NULL, "seq" integer NOT NULL, "deleted_at" varchar(32) NOT NULL);`);
  const insert = db.prepare('INSERT INTO pois (id, name, emoji, lat, lon, created_at, updated_at, origin, origin_name, hlc, seq) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  // made here before sync existed: no origin, no clock
  insert.run(P1, 'Well', '💧', 46.95, 7.44, '2026-01-02 10:00:00.000', '2026-01-03 11:30:00.500', null, null, null, 1);
  // synced from another outpost
  insert.run(P2, 'Bridge', '🌉', 47.1, 8.2, '2026-02-01 08:00:00', '2026-02-01 09:00:00', PEER, 'Peer', `1769936400000-0000-${PEER}`, 2);
  db.prepare('INSERT INTO poi_tombstones (id, origin, hlc, seq, deleted_at) VALUES (?, ?, ?, ?, ?)').run(GONE, PEER, `1769940000000-0000-${PEER}`, 3, '2026-02-01T10:00:00.000Z');
  db.close();
}

test('sqlite times are UTC', () => {
  assert.equal(sqliteTime('2026-01-03 11:30:00.500'), '2026-01-03T11:30:00.500Z');
  assert.equal(sqliteTime('2026-01-03T11:30:00Z'), '2026-01-03T11:30:00.000Z');
});

test('the places of the maps container move to places.json once, the database is kept as .migrated', async () => {
  const db = join(process.env.MAPS_PATH!, 'offline-maps.db');
  legacyDb(db);

  const s = store();
  await s.onModuleInit();
  assert.ok(!existsSync(db));
  assert.ok(existsSync(`${db}.migrated`));
  assert.ok(existsSync(join(process.env.DATA_DIR!, 'places.json')));

  const list = s.list();
  assert.deepEqual(list.map((p) => [p.name, p.lat, p.createdAt]), [
    ['Well', 46.95, '2026-01-02T10:00:00.000Z'],
    ['Bridge', 47.1, '2026-02-01T08:00:00.000Z'],
  ]);
  const c = s.changes(0, null);
  // the place from before sync is this outpost's, clocked at its last change
  const well = c.pois.find((p) => p.id === P1)!;
  assert.equal(well.origin, SELF);
  assert.equal(well.hlc, `${Date.parse('2026-01-03T11:30:00.500Z')}-0000-${SELF}`);
  assert.equal(c.pois.find((p) => p.id === P2)!.origin, PEER);
  assert.deepEqual(c.tombstones.map((t) => [t.id, t.deletedAt]), [[GONE, '2026-02-01T10:00:00.000Z']]);

  // a later start with a new database next to places.json leaves both alone
  legacyDb(db);
  const again = store();
  await again.onModuleInit();
  assert.ok(existsSync(db));
  assert.equal(again.list().length, 2);
});
