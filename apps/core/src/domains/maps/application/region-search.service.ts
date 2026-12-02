import { BadGatewayException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { PlaceCandidate } from '../domain/maps.dto';
import type { Bbox, Place, Polygon } from '../domain/maps.model';
import { downloadFile } from '../infrastructure/download';
import { exists } from '../infrastructure/files';
import { bboxOf, bboxSpan, simplifyPolygonAsync } from '../infrastructure/geometry';
import { MAPS_PATHS, UPSTREAM } from '../infrastructure/paths';
import { slugify } from '../infrastructure/registry.service';

/** How long a search result stays downloadable, and how many are kept. */
const CANDIDATE_TTL_MS = 15 * 60 * 1000;
const MAX_CANDIDATES = 100;
/** Coarse enough to keep a country outline at a few kB. */
const PREVIEW_TOLERANCE = 0.02;
/** The Geofabrik index is a few MB; a bigger file is not one. */
const MAX_INDEX_BYTES = 64 * 1024 * 1024;

type GeofabrikFeature = { properties: { id: string; parent?: string; name: string }; geometry: Polygon };

/** A catalog entry with what the search compares, worked out once. */
type CatalogEntry = { feature: GeofabrikFeature; keys: string[] };

type NominatimResult = {
  display_name: string;
  name?: string;
  type: string;
  addresstype?: string;
  boundingbox: [string, string, string, string];
  geojson?: Polygon;
};

function titleCase(input: string): string {
  return input
    .split(/[-_\s]+/)
    .map((w) => (w.length > 2 ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ');
}

function labelFor(f: GeofabrikFeature): string {
  // some entries (US states) carry an id-shaped name like "us/texas"
  if (f.properties.name.includes('/')) return titleCase(f.properties.name.split('/').pop()!);
  return f.properties.name;
}

/**
 * Turns a place name into region boundaries: the Geofabrik catalog first
 * (exact borders, no network once the index is there), then Nominatim. The
 * full boundaries stay here; the browser gets ids and a coarse outline, and
 * a download names the id, so a client never hands core a polygon of its own.
 */
@Injectable()
export class RegionSearchService {
  private catalog: CatalogEntry[] | undefined;
  private readonly candidates = new Map<string, { place: Place; expiresAt: number }>();

  catalogReady(): Promise<boolean> {
    return exists(MAPS_PATHS.geofabrikIndex);
  }

  /** The Geofabrik region index: downloaded on first use, then read from disk once. */
  async ensureCatalog(report?: (line: string) => void, signal?: AbortSignal): Promise<number> {
    if (this.catalog) return this.catalog.length;
    if (!(await exists(MAPS_PATHS.geofabrikIndex))) {
      report?.('downloading the region catalog (Geofabrik index)');
      await downloadFile(UPSTREAM.geofabrikIndex, MAPS_PATHS.geofabrikIndex, { maxBytes: MAX_INDEX_BYTES, signal });
    }
    const parsed = JSON.parse(await readFile(MAPS_PATHS.geofabrikIndex, 'utf8')) as { features?: GeofabrikFeature[] };
    const features = (parsed.features ?? []).filter((f) => typeof f?.properties?.id === 'string' && typeof f.properties.name === 'string' && f.geometry);
    this.catalog = features.map((feature) => {
      const id = feature.properties.id;
      return { feature, keys: [...new Set([slugify(id), slugify(id.split('/').pop()!), slugify(feature.properties.name)])] };
    });
    return this.catalog.length;
  }

  /** Candidates for a search: ids and coarse outlines; the boundaries stay here. */
  async search(query: string): Promise<PlaceCandidate[]> {
    await this.ensureCatalog();
    let places = this.searchCatalog(query);
    if (!places.length) places = await this.searchNominatim(query);
    const out: PlaceCandidate[] = [];
    for (const place of places) {
      const id = randomUUID();
      this.candidates.set(id, { place, expiresAt: Date.now() + CANDIDATE_TTL_MS });
      out.push({
        id,
        name: place.name,
        label: place.label,
        detail: place.detail,
        source: place.source,
        bbox: place.bbox,
        span: bboxSpan(place.bbox),
        preview: await simplifyPolygonAsync(place.polygon, PREVIEW_TOLERANCE),
      });
    }
    this.prune();
    return out;
  }

  /** A search result by the id search() handed out; undefined once expired. */
  candidate(id: string): Place | undefined {
    this.prune();
    return this.candidates.get(id)?.place;
  }

  private prune(): void {
    const now = Date.now();
    for (const [id, entry] of this.candidates) if (entry.expiresAt < now) this.candidates.delete(id);
    // a hard cap, oldest first, for someone who searches a lot without downloading
    const overflow = this.candidates.size - MAX_CANDIDATES;
    if (overflow > 0) for (const id of [...this.candidates.keys()].slice(0, overflow)) this.candidates.delete(id);
  }

  private searchCatalog(query: string): Place[] {
    const q = slugify(query);
    if (!q) return [];
    const scored: { entry: CatalogEntry; score: number }[] = [];
    for (const entry of this.catalog ?? []) {
      let score = 0;
      if (entry.keys.includes(q)) score = 100;
      else if (entry.keys.some((k) => k.startsWith(q))) score = 60;
      else if (entry.keys.some((k) => k.includes(q))) score = 30;
      if (score === 0) continue;
      // bigger administrative units first: countries over their sub-regions
      const parent = entry.feature.properties.parent;
      if (!parent) score += 6;
      else if (!parent.includes('/')) score += 3;
      scored.push({ entry, score });
    }
    return scored
      .sort((a, b) => b.score - a.score || labelFor(a.entry.feature).length - labelFor(b.entry.feature).length)
      .slice(0, 6)
      .map(({ entry: { feature: f } }) => ({
        name: slugify(f.properties.id.split('/').pop()!),
        label: labelFor(f),
        detail: f.properties.parent ? titleCase(f.properties.parent.split('/').pop()!) : 'catalog',
        source: 'geofabrik' as const,
        bbox: bboxOf(f.geometry),
        polygon: f.geometry,
      }));
  }

  private async searchNominatim(query: string): Promise<Place[]> {
    const url = new URL(UPSTREAM.nominatim);
    url.searchParams.set('q', query);
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('limit', '5');
    url.searchParams.set('polygon_geojson', '1');
    let results: NominatimResult[];
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UPSTREAM.userAgent }, signal: AbortSignal.timeout(25_000) });
      if (!res.ok) throw new Error(`answered ${res.status}`);
      results = (await res.json()) as NominatimResult[];
    } catch (err) {
      throw new BadGatewayException(`Not in the region catalog, and the OpenStreetMap search failed (${(err as Error).message}).`);
    }
    return (Array.isArray(results) ? results : [])
      .filter((r): r is NominatimResult & { geojson: Polygon } => r.geojson?.type === 'Polygon' || r.geojson?.type === 'MultiPolygon')
      .map((r) => {
        const [south, north, west, east] = r.boundingbox.map(Number);
        const parts = r.display_name.split(',').map((s) => s.trim());
        return {
          name: slugify(r.name ?? parts[0] ?? query),
          label: parts[0] ?? query,
          detail: [parts.slice(1).join(', '), r.addresstype ?? r.type].filter(Boolean).join(' · '),
          source: 'nominatim' as const,
          bbox: [west, south, east, north] as Bbox,
          polygon: r.geojson,
        };
      });
  }
}

/** Picks which weekly Protomaps planet build to extract from. */
@Injectable()
export class PlanetBuildService {
  async exists(date: string): Promise<boolean> {
    try {
      const res = await fetch(UPSTREAM.build(date), { method: 'HEAD', headers: { 'User-Agent': UPSTREAM.userAgent }, signal: AbortSignal.timeout(20_000) });
      return res.ok;
    } catch {
      return false;
    }
  }

  /** Protomaps publishes a planet build each Monday: walks back from the latest Monday until one answers. */
  async latest(maxWeeksBack = 8): Promise<string> {
    const d = new Date();
    d.setUTCHours(0, 0, 0, 0);
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    for (let i = 0; i < maxWeeksBack; i++) {
      const date = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
      if (await this.exists(date)) return date;
      d.setUTCDate(d.getUTCDate() - 7);
    }
    throw new Error('could not find a published planet build on build.protomaps.com');
  }

  async resolve(requested?: string): Promise<string> {
    if (!requested || requested === 'latest') return this.latest();
    if (!/^\d{8}$/.test(requested)) throw new Error(`build must be YYYYMMDD, got "${requested}"`);
    if (!(await this.exists(requested))) throw new Error(`build ${requested} not found`);
    return requested;
  }
}
