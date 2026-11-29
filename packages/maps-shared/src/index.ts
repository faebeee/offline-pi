/**
 * The HTTP contract between the backend and the viewer. Both sides import these
 * types so a change to the registry shape breaks the typecheck on both ends.
 */

export type Bbox = [minLon: number, minLat: number, maxLon: number, maxLat: number];

export type Polygon =
  | { type: "Polygon"; coordinates: number[][][] }
  | { type: "MultiPolygon"; coordinates: number[][][][] };

export type Region = {
  /** url-safe id, e.g. "switzerland" */
  name: string;
  /** human label, e.g. "Switzerland" */
  label: string;
  source: "geofabrik" | "nominatim";
  bbox: Bbox;
  center: [lon: number, lat: number];
  minzoom: number;
  maxzoom: number;
  /** protomaps build date, YYYYMMDD */
  build: string;
  bytes: number;
  addedAt: string;
  /**
   * Boundary the extract was cut to. Recorded for provenance; the viewer no
   * longer draws it.
   */
  polygon?: Polygon;
};

/** `GET /api/regions` */
export type RegionsResponse = { regions: Region[] };

export const THEMES = ["light", "dark", "white", "grayscale", "black"] as const;
export type Theme = (typeof THEMES)[number];

export function isTheme(value: string): value is Theme {
  return (THEMES as readonly string[]).includes(value);
}

export const MAX_ZOOM = 15;
export const DEFAULT_MAXZOOM = 15;

// ------------------------------------------------------------- places ---

/**
 * A candidate boundary returned by `GET /api/places`. The full polygon stays on
 * the server, keyed by `id`; `preview` is a coarse outline for the map.
 */
export type PlaceCandidate = {
  id: string;
  /** suggested region id, e.g. "berlin" */
  name: string;
  label: string;
  /** extra context shown when disambiguating, e.g. "Germany" or the OSM type */
  detail: string;
  source: "geofabrik" | "nominatim";
  bbox: Bbox;
  /** rough degree span, e.g. "0.38° × 0.42°" */
  span: string;
  preview: Polygon;
};

/** `GET /api/places?q=` */
export type PlacesResponse = { places: PlaceCandidate[] };

// --------------------------------------------------------------- jobs ---

/** "import": a region copied from a URL (another outpost), see ImportRegionRequest */
export type JobType = "download" | "setup" | "import";

export type JobState =
  | "estimating"
  | "awaiting-confirmation"
  | "running"
  | "done"
  | "failed"
  | "cancelled"
  /** a download stopped on request; what it fetched is kept for a resume */
  | "paused";

export type DownloadEstimate = {
  archiveBytes: number;
  transferBytes: number;
  build: string;
  /** set when the archive would not comfortably fit on the disk */
  diskWarning?: string;
};

export type JobProgress = {
  bytes: number;
  /** expected total, from the estimate; 0 when unknown */
  total: number;
  percent: number;
};

export type Job = {
  id: string;
  type: JobType;
  state: JobState;
  /** short human label for the current step, e.g. "downloading tiles" */
  stage: string;
  createdAt: string;
  updatedAt: string;
  /** download jobs only */
  region?: { name: string; label: string; minzoom: number; maxzoom: number };
  estimate?: DownloadEstimate;
  progress?: JobProgress;
  error?: string;
  /**
   * download jobs only: what was fetched is kept on disk, so the download can
   * go on from there (`POST /api/downloads/:name/resume`) instead of starting
   * over. Set on a failed or paused download.
   */
  resumable?: boolean;
  log: string[];
};

export type JobsResponse = { jobs: Job[] };

export function isJobFinished(job: Job): boolean {
  return (
    job.state === "done" || job.state === "failed" || job.state === "cancelled" || job.state === "paused"
  );
}

/** `POST /api/downloads` */
export type CreateDownloadRequest = {
  placeId: string;
  /** override the region id used in URLs and filenames */
  name?: string;
  minzoom?: number;
  maxzoom?: number;
  /** planet build to extract from, YYYYMMDD; omit for the latest */
  build?: string;
  /** replace an existing region of the same name */
  force?: boolean;
};

/**
 * `POST /api/imports`: fetch a finished region archive (`.pmtiles`) from a URL,
 * e.g. another outpost's core, and add it with the given registry record.
 * The URL must answer `Range: bytes=N-` with 206 for a retry to resume.
 */
export type ImportRegionRequest = {
  /** http(s) URL serving the raw `.pmtiles` file */
  url: string;
  /** the registry record; `bytes` must be the file's exact size */
  region: Omit<Region, "addedAt"> & { addedAt?: string };
  /** replace an existing region of the same name */
  force?: boolean;
};

/**
 * A region download that did not finish: paused, failed, or cut off by a
 * restart. Its fetched data stays in `data/downloads/<name>/` until it is
 * resumed to the end or discarded.
 */
export type PartialDownload = {
  name: string;
  label: string;
  minzoom: number;
  maxzoom: number;
  /** protomaps build date, YYYYMMDD: a resume always continues this build */
  build: string;
  estimate: DownloadEstimate;
  /** bytes fetched so far, out of `estimate.transferBytes` */
  downloadedBytes: number;
  /** why it stopped; "interrupted" = the module stopped while it ran */
  reason: "paused" | "failed" | "interrupted";
  error?: string;
  createdAt: string;
  updatedAt: string;
};

/** `GET /api/downloads`: every unfinished download except the one running now */
export type PartialDownloadsResponse = { downloads: PartialDownload[] };

// --------------------------------------------------------------- pois ---

/**
 * A user-placed point of interest. POIs live in the sqlite database, are global
 * rather than owned by a region, and so survive deleting or re-downloading the
 * region they happen to sit in.
 */
export type Poi = {
  id: string;
  name: string;
  /** a single emoji, rendered as the map marker */
  emoji: string;
  lat: number;
  lon: number;
  createdAt: string;
  updatedAt: string;
  /** the instance that created it (sync); null: this one, from before sync */
  origin?: string | null;
  originName?: string | null;
};

/** `GET /api/pois` (optionally `?bbox=minLon,minLat,maxLon,maxLat`) */
export type PoisResponse = { pois: Poi[] };

/**
 * Sync fields of a POI (core's domain sync): the instance that created it,
 * its name, and the hybrid logical clock of the last change. Core sends them
 * with every change it makes; the container only stores and compares them.
 */
export type PoiStamp = { origin: string; originName: string; hlc: string };

/** `POST /api/pois`; `stamp` comes from core (sync) */
export type CreatePoiRequest = { name: string; emoji: string; lat: number; lon: number; stamp?: PoiStamp };

/** A POI as another instance gets it. */
export type SyncPoi = Poi & PoiStamp;

/** A deleted POI, remembered so a sync doesn't bring it back. */
export type PoiTombstone = { id: string; origin: string | null; hlc: string; deletedAt: string };

/** `GET /api/pois/changes?since=<seq>[&boxes=minLon,minLat,maxLon,maxLat;...]` */
export type PoiChanges = { pois: SyncPoi[]; tombstones: PoiTombstone[]; next: number; more: boolean };

/** `POST /api/pois/apply`: POIs and tombstones from another instance (untrusted, checked). */
export type ApplyPoisRequest = { pois: unknown[]; tombstones: unknown[] };
export type ApplyPoisResult = { added: number; updated: number; deleted: number; skipped: number };

/** `POST /api/pois/stamp`: gives POIs from before sync their sync fields. */
export type StampPoisRequest = { origin: string; originName: string };

/** `PATCH /api/pois/:id` — every field is optional, omitted ones are untouched. */
export type UpdatePoiRequest = Partial<CreatePoiRequest>;

/** Quick-pick palette shown next to the emoji input. */
export const POI_EMOJI_PRESETS = [
  "📍",
  "⭐",
  "🏠",
  "🍽️",
  "☕",
  "🏔️",
  "🏕️",
  "⛽",
  "🚲",
  "🏖️",
  "🅿️",
  "⚓",
] as const;

export const POI_NAME_MAX = 80;
/** UTF-16 units, not characters: one emoji with modifiers can be several units. */
export const POI_EMOJI_MAX = 8;
export const DEFAULT_POI_EMOJI = "📍";

// ------------------------------------------------------------- status ---

/** `GET /api/status` — what the first-run setup still has to do. */
export type Status = {
  pmtiles: { installed: boolean; version?: string };
  assets: { fonts: boolean; sprites: boolean };
  catalog: { ready: boolean; count: number };
  regions: number;
  /** true once tiles can actually be downloaded and rendered */
  ready: boolean;
};
