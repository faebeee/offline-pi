import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { formatHlc, plausibleHlc } from '../../../platform/instance/hlc';
import { InstanceService } from '../../../platform/instance/instance.service';
import { ByteBudget } from '../../../platform/storage/byte-budget';
import { JsonFile } from '../../../platform/storage/json-file';
import { jsonSize, pruneTombstones, remoteDeletedAt, remoteWins, type Tombstone } from '../../../platform/sync/record-merge';
import type { CreatePoiRequest, Poi, UpdatePoiRequest } from '../domain/maps.dto';
import { PLACE_EMOJI_MAX, PLACE_NAME_MAX, type ApplyPoisResult, type Bbox, type PoiChanges, type SyncPoi } from '../domain/maps.model';
import { migrateLegacyPlaces } from './places-migration';
import { MAPS_PATHS } from './paths';

/** places on the map, in all (what sync allowed the maps container) */
export const MAX_PLACES = 20_000;
/** entries one applyRemote() takes (a bundle holds everything at once) */
const MAX_APPLY = 50_000;
/** places.json in all (PLACES_MAX_MB); 20 000 places at their limits take about 8 MB */
const DEFAULT_MAX_MB = 16;
const FULL = 'The places on the map are full (PLACES_MAX_MB). Delete old ones first.';

/** One place on the map, as kept in places.json. Times are ISO strings (as the API shows them). */
export type StoredPlace = {
  /** the same on every outpost (the sync uid) */
  id: string;
  name: string;
  emoji: string;
  lat: number;
  lon: number;
  createdAt: string;
  updatedAt: string;
  origin: string;
  originName: string;
  hlc: string;
  seq: number;
};

export type PlacesFile = { seq: number; places: StoredPlace[]; tombstones: Tombstone[] };

const ID = /^[0-9a-f-]{36}$/;
const nowSeconds = () => Math.floor(Date.now() / 1000);

/**
 * The places people put on the map (POIs), kept by core in
 * CORE_DATA_DIR/places.json (the maps container had them in SQLite; the
 * first start after the update moves them over, places-migration.ts). Held
 * in memory, every change saved at once.
 *
 * Global, not tied to a region. Syncable with the maps dataset: every
 * change gets this instance's HLC and the next `seq`, a deletion leaves a
 * tombstone; another outpost reads changes(since) and merges with
 * applyRemote(), per place the later HLC wins. The wire format is the maps
 * container's (ISO deletion times, `id`), so outposts on an older version
 * still sync with this one.
 */
@Injectable()
export class PlacesStore implements OnModuleInit {
  private readonly logger = new Logger('PlacesStore');
  private readonly file = JsonFile.inDataDir<Partial<PlacesFile>>('places.json', () => ({}));
  private data: PlacesFile = { seq: 0, places: [], tombstones: [] };
  private readonly byId = new Map<string, StoredPlace>();
  private readonly budget = ByteBudget.fromEnv('PLACES_MAX_MB', DEFAULT_MAX_MB);

  constructor(private readonly instance: InstanceService) {}

  async onModuleInit(): Promise<void> {
    const migrated = await migrateLegacyPlaces(MAPS_PATHS.legacyDb, this.file, this.instance).catch((err: Error) => {
      // the old file stays where it is: the next start tries again
      this.logger.error(`Could not move the places from ${MAPS_PATHS.legacyDb}: ${err.message}`);
      return null;
    });
    if (migrated !== null) this.logger.log(`Moved ${migrated} places from the maps module's database to ${this.file.path}`);
    await this.load();
  }

  /** (Re)reads places.json. */
  async load(): Promise<void> {
    const raw = await this.file.load();
    const places: StoredPlace[] = [];
    const seen = new Set<string>();
    for (const p of Array.isArray(raw.places) ? raw.places : []) {
      const clean = cleanPlace(p);
      if (!clean || seen.has(clean.id)) continue;
      seen.add(clean.id);
      clean.origin ||= this.instance.id;
      clean.originName ||= this.instance.name;
      clean.hlc = plausibleHlc(clean.hlc) ? clean.hlc : formatHlc(Math.max(0, Date.parse(clean.updatedAt) || 0), 0, this.instance.id);
      clean.seq = Number.isSafeInteger(p.seq) && p.seq > 0 ? p.seq : 0;
      this.instance.receive(clean.hlc);
      places.push(clean);
    }
    const tombstones = (Array.isArray(raw.tombstones) ? raw.tombstones : []).filter((t) => typeof t?.uid === 'string' && typeof t.hlc === 'string');
    let seq = [...places, ...tombstones].reduce((max, r) => Math.max(max, Number(r.seq) || 0), Number(raw.seq) || 0);
    // without a change number a place would never be offered to another outpost
    for (const p of places) if (!p.seq) p.seq = ++seq;
    this.data = { seq, places, tombstones };
    this.byId.clear();
    this.budget.clear();
    for (const p of places) {
      this.byId.set(p.id, p);
      this.budget.set(p.id, jsonSize(p));
    }
  }

  count(): number {
    return this.data.places.length;
  }

  /** Every place, or those inside BBOX; oldest first. */
  list(bbox?: Bbox): Poi[] {
    return this.data.places
      .filter((p) => !bbox || (p.lat >= bbox[1] && p.lat <= bbox[3] && p.lon >= bbox[0] && p.lon <= bbox[2]))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      .map(toPoi);
  }

  get(id: string): Poi | undefined {
    const p = this.byId.get(id);
    return p ? toPoi(p) : undefined;
  }

  async create(body: CreatePoiRequest): Promise<Poi> {
    if (this.data.places.length >= MAX_PLACES) throw new ConflictException(`There are ${MAX_PLACES} places on the map already. Delete old ones first.`);
    const at = new Date().toISOString();
    const p: StoredPlace = {
      id: randomUUID(),
      name: parseName(body?.name),
      emoji: parseEmoji(body?.emoji),
      lat: parseCoord(body?.lat, 'lat', 90),
      lon: parseCoord(body?.lon, 'lon', 180),
      createdAt: at,
      updatedAt: at,
      origin: this.instance.id,
      originName: this.instance.name,
      hlc: this.instance.now(),
      seq: ++this.data.seq,
    };
    const size = jsonSize(p);
    if (!this.budget.fits(p.id, size)) throw new ConflictException(FULL);
    this.data.places.push(p);
    this.byId.set(p.id, p);
    this.budget.set(p.id, size);
    await this.save();
    return toPoi(p);
  }

  /** Only the fields present in BODY change. */
  async update(id: string, body: UpdatePoiRequest): Promise<Poi> {
    const p = this.find(id);
    const next = { ...p };
    if (body?.name !== undefined) next.name = parseName(body.name);
    if (body?.emoji !== undefined) next.emoji = parseEmoji(body.emoji);
    if (body?.lat !== undefined) next.lat = parseCoord(body.lat, 'lat', 90);
    if (body?.lon !== undefined) next.lon = parseCoord(body.lon, 'lon', 180);
    const size = jsonSize(next);
    if (!this.budget.fits(id, size)) throw new ConflictException(FULL);
    Object.assign(p, next, { updatedAt: new Date().toISOString(), hlc: this.instance.now(), seq: ++this.data.seq });
    this.budget.set(id, jsonSize(p));
    await this.save();
    return toPoi(p);
  }

  /** Deletes a place; the tombstone tells other outposts. */
  async remove(id: string): Promise<void> {
    const p = this.find(id);
    this.data.places = this.data.places.filter((x) => x !== p);
    this.byId.delete(id);
    this.budget.delete(id);
    this.data.tombstones = this.data.tombstones.filter((t) => t.uid !== id);
    this.data.tombstones.push({ uid: id, origin: p.origin, hlc: this.instance.now(), seq: ++this.data.seq, deletedAt: nowSeconds() });
    this.data.tombstones = pruneTombstones(this.data.tombstones);
    await this.save();
  }

  // ------------------------------------------------------------- sync ----

  /**
   * Places and tombstones changed after SINCE, oldest change first, at most
   * LIMIT. BOXES limits the places to those inside one of them (null: all);
   * tombstones always go along (they carry no content).
   */
  changes(since: number, boxes: Bbox[] | null, limit = 500): PoiChanges {
    const inside = (p: StoredPlace) => !boxes || boxes.some((b) => p.lon >= b[0] && p.lon <= b[2] && p.lat >= b[1] && p.lat <= b[3]);
    type Item = { seq: number; p?: StoredPlace; t?: Tombstone };
    const items: Item[] = [
      ...this.data.places.filter((p) => p.seq > since).map((p) => ({ seq: p.seq, p })),
      ...this.data.tombstones.filter((t) => t.seq > since).map((t) => ({ seq: t.seq, t })),
    ].sort((a, b) => a.seq - b.seq);
    const page = items.slice(0, limit);
    const more = items.length > page.length;
    return {
      pois: page.flatMap(({ p }) => (p && inside(p) ? [toSyncPoi(p)] : [])),
      tombstones: page.flatMap(({ t }) => (t ? [{ id: t.uid, origin: t.origin || null, hlc: t.hlc, deletedAt: new Date(t.deletedAt * 1000).toISOString() }] : [])),
      next: more ? page[page.length - 1].seq : Math.max(since, this.data.seq),
      more,
    };
  }

  /** Merges places and tombstones from another outpost (untrusted: every field checked); per place the later HLC wins. */
  async applyRemote(rawPois: unknown, rawTombs: unknown): Promise<ApplyPoisResult> {
    const result: ApplyPoisResult = { added: 0, updated: 0, deleted: 0, skipped: 0 };
    const pois = Array.isArray(rawPois) ? rawPois : [];
    const tombs = Array.isArray(rawTombs) ? rawTombs : [];
    if (pois.length + tombs.length > MAX_APPLY) throw new BadRequestException(`At most ${MAX_APPLY} places and deletions at once.`);
    const tombById = new Map(this.data.tombstones.map((t) => [t.uid, t]));
    for (const raw of pois) {
      const r = cleanSyncPoi(raw);
      if (!r) {
        result.skipped += 1;
        continue;
      }
      this.instance.receive(r.hlc);
      const local = this.byId.get(r.id);
      if (!remoteWins(local ?? tombById.get(r.id), r)) continue;
      const fields = { name: r.name, emoji: r.emoji, lat: r.lat, lon: r.lon, origin: r.origin, originName: r.originName, hlc: r.hlc };
      if (local) {
        const size = jsonSize({ ...local, ...fields });
        if (!this.budget.fits(r.id, size)) {
          result.skipped += 1;
          continue;
        }
        Object.assign(local, fields, { updatedAt: r.updatedAt, seq: ++this.data.seq });
        this.budget.set(r.id, size);
        result.updated += 1;
      } else {
        const p: StoredPlace = { id: r.id, ...fields, createdAt: r.createdAt, updatedAt: r.updatedAt, seq: 0 };
        const size = jsonSize(p);
        if (this.byId.size >= MAX_PLACES || !this.budget.fits(r.id, size)) {
          result.skipped += 1;
          continue;
        }
        p.seq = ++this.data.seq;
        tombById.delete(r.id);
        this.byId.set(r.id, p);
        this.budget.set(r.id, size);
        result.added += 1;
      }
    }
    for (const raw of tombs) {
      const t = raw as { id?: unknown; origin?: unknown; hlc?: unknown; deletedAt?: unknown } | null;
      if (!t || typeof t.id !== 'string' || !ID.test(t.id) || !plausibleHlc(t.hlc)) {
        result.skipped += 1;
        continue;
      }
      const hlc = t.hlc;
      this.instance.receive(hlc);
      const local = this.byId.get(t.id);
      const tomb = tombById.get(t.id);
      if (!remoteWins(local ?? tomb, { hlc })) continue;
      if (local) {
        this.byId.delete(t.id);
        this.budget.delete(t.id);
        result.deleted += 1;
      }
      const ms = typeof t.deletedAt === 'string' ? Date.parse(t.deletedAt) : NaN;
      const deletedAt = remoteDeletedAt(Number.isNaN(ms) ? undefined : Math.floor(ms / 1000));
      const origin = typeof t.origin === 'string' && ID.test(t.origin) ? t.origin : '';
      tombById.set(t.id, { uid: t.id, origin, hlc, deletedAt, seq: ++this.data.seq });
    }
    this.data.places = [...this.byId.values()];
    this.data.tombstones = pruneTombstones([...tombById.values()]);
    if (result.added + result.updated + result.deleted > 0 || tombs.length) await this.save();
    return result;
  }

  private find(id: string): StoredPlace {
    const p = this.byId.get(id);
    if (!p) throw new NotFoundException('That place is not on the map (any more).');
    return p;
  }

  private save(): Promise<void> {
    return this.file.save(this.data);
  }
}

function toPoi(p: StoredPlace): Poi {
  return { id: p.id, name: p.name, emoji: p.emoji, lat: p.lat, lon: p.lon, createdAt: p.createdAt, updatedAt: p.updatedAt };
}

function toSyncPoi(p: StoredPlace): SyncPoi {
  return { ...toPoi(p), origin: p.origin, originName: p.originName, hlc: p.hlc };
}

const isoOrNow = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(Date.parse(v)).toISOString() : new Date().toISOString());

/** A stored place, checked (a hand-edited or migrated file); null when unusable. */
function cleanPlace(raw: unknown): StoredPlace | null {
  const r = raw as Partial<StoredPlace> | null;
  if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !ID.test(r.id)) return null;
  try {
    return {
      id: r.id,
      name: parseName(r.name),
      emoji: parseEmoji(r.emoji),
      lat: parseCoord(r.lat, 'lat', 90),
      lon: parseCoord(r.lon, 'lon', 180),
      createdAt: isoOrNow(r.createdAt),
      updatedAt: isoOrNow(r.updatedAt),
      origin: typeof r.origin === 'string' && ID.test(r.origin) ? r.origin : '',
      originName: typeof r.originName === 'string' ? r.originName.slice(0, 40) : '',
      hlc: typeof r.hlc === 'string' ? r.hlc : '',
      seq: 0,
    };
  } catch {
    return null;
  }
}

/** A place from another outpost: untrusted, every field checked like a request. */
function cleanSyncPoi(raw: unknown): SyncPoi | null {
  const r = raw as Partial<SyncPoi> | null;
  if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !ID.test(r.id)) return null;
  if (typeof r.origin !== 'string' || !ID.test(r.origin) || !plausibleHlc(r.hlc)) return null;
  try {
    return {
      id: r.id,
      name: parseName(r.name),
      emoji: parseEmoji(r.emoji),
      lat: parseCoord(r.lat, 'lat', 90),
      lon: parseCoord(r.lon, 'lon', 180),
      createdAt: isoOrNow(r.createdAt),
      updatedAt: isoOrNow(r.updatedAt),
      origin: r.origin,
      originName: typeof r.originName === 'string' ? r.originName.slice(0, 40) : '',
      hlc: r.hlc,
    };
  } catch {
    return null;
  }
}

function parseName(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new BadRequestException('name is required');
  const name = value.trim();
  if (name.length > PLACE_NAME_MAX) throw new BadRequestException(`name must be at most ${PLACE_NAME_MAX} characters`);
  return name;
}

function parseEmoji(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new BadRequestException('emoji is required');
  const emoji = value.trim();
  if (emoji.length > PLACE_EMOJI_MAX) throw new BadRequestException('emoji must be a single symbol');
  return emoji;
}

function parseCoord(value: unknown, field: 'lat' | 'lon', limit: number): number {
  const n = typeof value === 'string' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) throw new BadRequestException(`${field} must be a number`);
  if (n < -limit || n > limit) throw new BadRequestException(`${field} must be between -${limit} and ${limit}`);
  return n;
}

/** A `minLon,minLat,maxLon,maxLat` query value. */
export function parseBbox(value: string): Bbox {
  const parts = value.split(',').map((p) => Number(p.trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) throw new BadRequestException('bbox must be minLon,minLat,maxLon,maxLat');
  const [minLon, minLat, maxLon, maxLat] = parts;
  if (minLon > maxLon || minLat > maxLat) throw new BadRequestException('bbox is inverted');
  return [minLon, minLat, maxLon, maxLat];
}
