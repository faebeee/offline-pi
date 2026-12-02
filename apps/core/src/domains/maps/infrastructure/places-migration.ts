import { access, rename } from 'node:fs/promises';
import type { InstanceService } from '../../../platform/instance/instance.service';
import type { JsonFile } from '../../../platform/storage/json-file';
import type { Tombstone } from '../../../platform/sync/record-merge';
import type { PlacesFile, StoredPlace } from './places.store';

type Row = Record<string, unknown>;

const exists = (p: string) => access(p).then(() => true, () => false);

/** A TypeORM SQLite datetime ("2026-11-29 14:54:05.123", UTC) as an ISO string. */
export function sqliteTime(v: unknown): string {
  if (typeof v !== 'string' || !v) return new Date().toISOString();
  const text = /[zZ]|[+-]\d\d:?\d\d$/.test(v) ? v : `${v.replace(' ', 'T')}Z`;
  const ms = Date.parse(text);
  return Number.isNaN(ms) ? new Date().toISOString() : new Date(ms).toISOString();
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

/**
 * One-time move of the places on the map from the maps container's SQLite
 * database (MAPS_DATA_DIR/offline-maps.db) into places.json: only when the
 * database exists and places.json doesn't. Afterwards the database is
 * renamed to offline-maps.db.migrated (kept, never deleted). Returns how
 * many places moved, or null when there was nothing to do. Places from
 * before sync (no origin, no clock) are stamped by PlacesStore.load().
 */
export async function migrateLegacyPlaces(dbPath: string, target: JsonFile<Partial<PlacesFile>>, instance: Pick<InstanceService, 'id'>): Promise<number | null> {
  if (!(await exists(dbPath)) || (await exists(target.path))) return null;

  // node:sqlite is built into Node 22.13+; loaded here only, when there is something to move
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
  const db = new DatabaseSync(dbPath);
  let rows: Row[];
  let tombRows: Row[] = [];
  try {
    rows = db.prepare('SELECT * FROM pois').all() as Row[];
    try {
      tombRows = db.prepare('SELECT * FROM poi_tombstones').all() as Row[];
    } catch {
      // a database from before sync has no tombstones
    }
  } finally {
    db.close();
  }

  const places: StoredPlace[] = rows.map((r) => ({
    id: str(r.id),
    name: str(r.name),
    emoji: str(r.emoji),
    lat: Number(r.lat),
    lon: Number(r.lon),
    createdAt: sqliteTime(r.created_at),
    updatedAt: sqliteTime(r.updated_at),
    // empty: from before sync, this outpost's (load() fills them in)
    origin: str(r.origin) || instance.id,
    originName: str(r.origin_name),
    hlc: str(r.hlc),
    seq: Number(r.seq) || 0,
  }));
  const tombstones: Tombstone[] = tombRows.map((t) => ({
    uid: str(t.id),
    origin: str(t.origin),
    hlc: str(t.hlc),
    seq: Number(t.seq) || 0,
    deletedAt: Math.floor((Date.parse(str(t.deleted_at)) || Date.now()) / 1000),
  }));
  const seq = [...places, ...tombstones].reduce((max, r) => Math.max(max, r.seq), 0);
  await target.save({ seq, places, tombstones });

  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    if (await exists(dbPath + suffix)) await rename(dbPath + suffix, `${dbPath}.migrated${suffix}`);
  }
  return places.length;
}
