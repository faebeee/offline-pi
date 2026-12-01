import { randomUUID } from "node:crypto";
import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import {
  POI_EMOJI_MAX,
  POI_NAME_MAX,
  type ApplyPoisResult,
  type Bbox,
  type CreatePoiRequest,
  type Poi,
  type PoiChanges,
  type PoiStamp,
  type PoiTombstone,
  type SyncPoi,
  type UpdatePoiRequest,
} from "@outpost/maps-shared";
import { Between, IsNull, LessThan, MoreThan, Repository } from "typeorm";
import { PoiTombstoneEntity } from "../db/entities/poi-tombstone.entity.ts";
import { PoiEntity } from "../db/entities/poi.entity.ts";

/** "<13-digit ms>-<4-digit counter>-<instance id>", the format of core's HLC (string order = time order) */
const HLC = /^\d{13}-\d{4}-[0-9a-f-]{8,64}$/;
/**
 * How far ahead of the wall clock an HLC may be (core's MAX_REMOTE_AHEAD_MS):
 * a peer stamping a POI years ahead would win against every later edit.
 */
const MAX_AHEAD_MS = 30 * 86_400_000;
const plausibleHlc = (hlc: unknown): hlc is string =>
  typeof hlc === "string" && HLC.test(hlc) && Number(hlc.slice(0, 13)) <= Date.now() + MAX_AHEAD_MS;
const ID = /^[0-9a-f-]{36}$/;
/** tombstones older than this are dropped (core's SYNC_TOMBSTONE_DAYS default) */
const TOMBSTONE_DAYS = Number(process.env.SYNC_TOMBSTONE_DAYS) || 180;
/** places on the map, in all */
export const MAX_POIS = 20_000;
/** remembered deletions; beyond it the oldest go first (core's MAX_TOMBSTONES) */
export const MAX_POI_TOMBSTONES = 20_000;
/** entries one apply() takes (a bundle holds everything at once) */
const MAX_APPLY = 50_000;

/** A remote deletion time, never in the future (it would never be purged). */
function remoteDeletedAt(v: unknown): string {
  const now = Date.now();
  const ms = typeof v === "string" ? Date.parse(v) : NaN;
  return new Date(Number.isNaN(ms) ? now : Math.min(ms, now)).toISOString();
}

const hlcFromMs = (ms: number, node: string) => `${String(Math.max(0, Math.floor(ms))).padStart(13, "0")}-0000-${node}`;

/** A stamp from core, checked; undefined when absent or malformed. */
function cleanStamp(s: unknown): PoiStamp | undefined {
  const r = s as Partial<PoiStamp> | null | undefined;
  if (!r || typeof r !== "object") return undefined;
  if (typeof r.origin !== "string" || !ID.test(r.origin) || !plausibleHlc(r.hlc)) return undefined;
  return { origin: r.origin, originName: typeof r.originName === "string" ? r.originName.slice(0, 40) : "", hlc: r.hlc };
}

/**
 * CRUD over the `pois` table. POIs are global — they are not tied to a region.
 *
 * Syncable (core's domain sync): every change carries core's stamp (origin
 * and HLC) and gets the next `seq`; a deletion leaves a tombstone. Another
 * instance reads `changes(since)` and this one merges with `apply()`: per
 * POI the later HLC wins.
 */
@Injectable()
export class PoisService {
  constructor(
    @InjectRepository(PoiEntity)
    private readonly repo: Repository<PoiEntity>,
    @InjectRepository(PoiTombstoneEntity)
    private readonly tombs: Repository<PoiTombstoneEntity>,
  ) {}

  /** The next change number: after every POI and tombstone. */
  private async nextSeq(): Promise<number> {
    const a = await this.repo.maximum("seq");
    const b = await this.tombs.maximum("seq");
    return Math.max(a ?? 0, b ?? 0) + 1;
  }

  async list(bbox?: Bbox): Promise<Poi[]> {
    const rows = await this.repo.find({
      where: bbox
        ? { lat: Between(bbox[1], bbox[3]), lon: Between(bbox[0], bbox[2]) }
        : undefined,
      // sqlite timestamps are second-resolution, so break ties on the id to
      // keep the order stable between calls.
      order: { createdAt: "ASC", id: "ASC" },
    });
    return rows.map(toPoi);
  }

  async get(id: string): Promise<Poi> {
    return toPoi(await this.find(id));
  }

  async create(body: CreatePoiRequest): Promise<Poi> {
    if ((await this.repo.count()) >= MAX_POIS) throw new ConflictException(`There are ${MAX_POIS} places on the map already. Delete old ones first.`);
    const stamp = cleanStamp(body?.stamp);
    const entity = this.repo.create({
      id: randomUUID(),
      name: parseName(body?.name),
      emoji: parseEmoji(body?.emoji),
      lat: parseCoord(body?.lat, "lat", 90),
      lon: parseCoord(body?.lon, "lon", 180),
      origin: stamp?.origin ?? null,
      originName: stamp?.originName ?? null,
      hlc: stamp?.hlc ?? null,
      seq: await this.nextSeq(),
    });
    return toPoi(await this.repo.save(entity));
  }

  /** Partial update: only the keys actually present in the body are touched. */
  async update(id: string, body: UpdatePoiRequest): Promise<Poi> {
    const entity = await this.find(id);
    const patch = body ?? {};

    if (patch.name !== undefined) entity.name = parseName(patch.name);
    if (patch.emoji !== undefined) entity.emoji = parseEmoji(patch.emoji);
    if (patch.lat !== undefined) entity.lat = parseCoord(patch.lat, "lat", 90);
    if (patch.lon !== undefined) entity.lon = parseCoord(patch.lon, "lon", 180);
    const stamp = cleanStamp(patch.stamp);
    if (stamp) entity.hlc = stamp.hlc;
    entity.seq = await this.nextSeq();

    return toPoi(await this.repo.save(entity));
  }

  /** Deletes a POI; with core's HLC (`hlc`) it leaves a tombstone for sync. */
  async remove(id: string, hlc?: string): Promise<void> {
    const entity = await this.repo.findOneBy({ id });
    if (!entity) throw new NotFoundException(`no poi with id "${id}"`);
    await this.repo.delete({ id });
    if (hlc && HLC.test(hlc)) {
      await this.tombs.save(this.tombs.create({ id, origin: entity.origin, hlc, seq: await this.nextSeq(), deletedAt: new Date().toISOString() }));
    }
  }

  // ------------------------------------------------------------ sync ----

  /** POIs from before sync get core's origin and a clock from their last change. */
  async stamp(origin: unknown, originName: unknown): Promise<number> {
    if (typeof origin !== "string" || !ID.test(origin)) throw new BadRequestException("origin must be an instance id");
    const name = typeof originName === "string" ? originName.slice(0, 40) : "";
    const rows = await this.repo.find({ where: { hlc: IsNull() } });
    for (const p of rows) {
      p.origin ??= origin;
      p.originName ??= name;
      p.hlc = hlcFromMs(p.updatedAt.getTime(), p.origin);
      await this.repo.save(p);
    }
    return rows.length;
  }

  /**
   * POIs and tombstones changed after SINCE, oldest change first, at most
   * LIMIT. BOXES limits the POIs to those inside one of them (null: all);
   * tombstones always go along (they carry no content).
   */
  async changes(since: number, boxes: Bbox[] | null, limit = 500): Promise<PoiChanges> {
    const inside = (p: PoiEntity) => !boxes || boxes.some((b) => p.lon >= b[0] && p.lon <= b[2] && p.lat >= b[1] && p.lat <= b[3]);
    const pois = (await this.repo.find({ where: { seq: MoreThan(since) }, order: { seq: "ASC" } })).filter((p) => p.hlc);
    const tombs = await this.tombs.find({ where: { seq: MoreThan(since) }, order: { seq: "ASC" } });
    const items = [
      ...pois.map((p) => ({ seq: p.seq, poi: p })),
      ...tombs.map((t) => ({ seq: t.seq, tomb: t })),
    ].sort((a, b) => a.seq - b.seq);
    const page = items.slice(0, limit);
    const more = items.length > page.length;
    const max = Math.max(since, (await this.repo.maximum("seq")) ?? 0, (await this.tombs.maximum("seq")) ?? 0);
    return {
      pois: page.flatMap((i) => ("poi" in i && i.poi && inside(i.poi) ? [toSyncPoi(i.poi)] : [])),
      tombstones: page.flatMap((i) => ("tomb" in i && i.tomb ? [{ id: i.tomb.id, origin: i.tomb.origin, hlc: i.tomb.hlc, deletedAt: i.tomb.deletedAt }] : [])),
      next: more ? page[page.length - 1]!.seq : max,
      more,
    };
  }

  /** Merges POIs and tombstones from another instance: per POI the later HLC wins. */
  async apply(rawPois: unknown, rawTombs: unknown): Promise<ApplyPoisResult> {
    const result: ApplyPoisResult = { added: 0, updated: 0, deleted: 0, skipped: 0 };
    const later = (local: { hlc: string | null } | null, remote: string) => !local || !local.hlc || remote > local.hlc;
    const pois = Array.isArray(rawPois) ? rawPois : [];
    const tombs = Array.isArray(rawTombs) ? rawTombs : [];
    if (pois.length + tombs.length > MAX_APPLY) throw new BadRequestException(`At most ${MAX_APPLY} places and deletions at once.`);
    let count = await this.repo.count();
    for (const raw of pois) {
      const r = cleanSyncPoi(raw);
      if (!r) {
        result.skipped += 1;
        continue;
      }
      const poi = await this.repo.findOneBy({ id: r.id });
      const tomb = poi ? null : await this.tombs.findOneBy({ id: r.id });
      if (!later(poi ?? tomb, r.hlc)) continue;
      const fields = { name: r.name, emoji: r.emoji, lat: r.lat, lon: r.lon, origin: r.origin, originName: r.originName, hlc: r.hlc, seq: await this.nextSeq() };
      if (poi) {
        Object.assign(poi, fields);
        await this.repo.save(poi);
        result.updated += 1;
      } else {
        if (count >= MAX_POIS) {
          result.skipped += 1;
          continue;
        }
        count += 1;
        if (tomb) await this.tombs.delete({ id: r.id });
        const created = new Date(r.createdAt);
        await this.repo.save(this.repo.create({ id: r.id, ...fields, ...(Number.isNaN(created.getTime()) ? {} : { createdAt: created }) }));
        result.added += 1;
      }
    }
    for (const raw of tombs) {
      const t = raw as Partial<PoiTombstone> | null;
      if (!t || typeof t.id !== "string" || !ID.test(t.id) || !plausibleHlc(t.hlc)) {
        result.skipped += 1;
        continue;
      }
      const poi = await this.repo.findOneBy({ id: t.id });
      const tomb = poi ? null : await this.tombs.findOneBy({ id: t.id });
      if (!later(poi ?? tomb, t.hlc)) continue;
      if (poi) {
        await this.repo.delete({ id: t.id });
        count -= 1;
        result.deleted += 1;
      }
      const deletedAt = remoteDeletedAt(t.deletedAt);
      const origin = typeof t.origin === "string" && ID.test(t.origin) ? t.origin : null;
      await this.tombs.save(this.tombs.create({ id: t.id, origin, hlc: t.hlc, seq: await this.nextSeq(), deletedAt }));
    }
    await this.tombs.delete({ deletedAt: LessThan(new Date(Date.now() - TOMBSTONE_DAYS * 86_400_000).toISOString()) });
    // at most MAX_POI_TOMBSTONES: the oldest go
    const extra = await this.tombs.find({ select: { id: true }, order: { deletedAt: "DESC" }, skip: MAX_POI_TOMBSTONES });
    if (extra.length) await this.tombs.delete(extra.map((t) => t.id));
    return result;
  }

  private async find(id: string): Promise<PoiEntity> {
    const entity = await this.repo.findOneBy({ id });
    if (!entity) throw new NotFoundException(`no poi with id "${id}"`);
    return entity;
  }
}

/** A POI from another instance: untrusted, every field checked like a request. */
function cleanSyncPoi(raw: unknown): SyncPoi | null {
  const r = raw as Partial<SyncPoi> | null;
  if (!r || typeof r !== "object" || typeof r.id !== "string" || !ID.test(r.id)) return null;
  const stamp = cleanStamp(r);
  if (!stamp) return null;
  try {
    return {
      id: r.id,
      name: parseName(r.name),
      emoji: parseEmoji(r.emoji),
      lat: parseCoord(r.lat, "lat", 90),
      lon: parseCoord(r.lon, "lon", 180),
      createdAt: typeof r.createdAt === "string" ? r.createdAt : new Date().toISOString(),
      updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : new Date().toISOString(),
      ...stamp,
    };
  } catch {
    return null;
  }
}

function toSyncPoi(entity: PoiEntity): SyncPoi {
  return { ...toPoi(entity), origin: entity.origin ?? "", originName: entity.originName ?? "", hlc: entity.hlc ?? "" };
}

/** Entity -> wire shape. Dates cross the wire as ISO strings. */
function toPoi(entity: PoiEntity): Poi {
  return {
    id: entity.id,
    name: entity.name,
    emoji: entity.emoji,
    lat: entity.lat,
    lon: entity.lon,
    createdAt: entity.createdAt.toISOString(),
    updatedAt: entity.updatedAt.toISOString(),
    origin: entity.origin,
    originName: entity.originName,
  };
}

function parseName(value: unknown): string {
  if (typeof value !== "string") throw new BadRequestException("name is required");
  const name = value.trim();
  if (!name) throw new BadRequestException("name is required");
  if (name.length > POI_NAME_MAX) {
    throw new BadRequestException(`name must be at most ${POI_NAME_MAX} characters`);
  }
  return name;
}

function parseEmoji(value: unknown): string {
  if (typeof value !== "string") throw new BadRequestException("emoji is required");
  const emoji = value.trim();
  if (!emoji) throw new BadRequestException("emoji is required");
  if (emoji.length > POI_EMOJI_MAX) throw new BadRequestException("emoji must be a single symbol");
  return emoji;
}

function parseCoord(value: unknown, field: "lat" | "lon", limit: number): number {
  const n = typeof value === "string" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isFinite(n)) {
    throw new BadRequestException(`${field} must be a number`);
  }
  if (n < -limit || n > limit) {
    throw new BadRequestException(`${field} must be between -${limit} and ${limit}`);
  }
  return n;
}

/** Parses a `minLon,minLat,maxLon,maxLat` query string. */
export function parseBbox(value: string): Bbox {
  const parts = value.split(",").map((p) => Number(p.trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    throw new BadRequestException("bbox must be minLon,minLat,maxLon,maxLat");
  }
  const [minLon, minLat, maxLon, maxLat] = parts as [number, number, number, number];
  if (minLon > maxLon || minLat > maxLat) throw new BadRequestException("bbox is inverted");
  return [minLon, minLat, maxLon, maxLat];
}
