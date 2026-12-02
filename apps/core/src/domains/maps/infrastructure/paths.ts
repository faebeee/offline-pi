import { join } from 'node:path';
import { MODULE_DIRS, MODULE_BINS } from '../../../platform/storage/module-dirs';

const data = MODULE_DIRS.maps;
const assets = MODULE_DIRS.mapsAssets;

/**
 * Where Maps keeps its files: MAPS_DATA_DIR (regions, unfinished
 * downloads, the registry, the Geofabrik index) and MAPS_ASSETS_DIR (fonts
 * and sprites of the styles), as core sees them (platform/storage/module-dirs.ts).
 */
export const MAPS_PATHS = {
  data,
  regionsDir: join(data, 'regions'),
  /** unfinished region downloads, one folder each (PartialStore), and imports */
  downloadsDir: join(data, 'downloads'),
  registry: join(data, 'regions.json'),
  /** the maps container's database of places (migrated to CORE_DATA_DIR/places.json) */
  legacyDb: join(data, 'offline-maps.db'),
  geofabrikIndex: join(data, 'geofabrik-index.json'),
  assets,
  fonts: join(assets, 'fonts'),
  sprites: join(assets, 'sprites'),
  pmtilesBin: MODULE_BINS.pmtiles,
} as const;

/** Tiles, glyphs and sprites are content-addressed by region and never change. */
export const IMMUTABLE = 'public, max-age=604800, immutable';

/** Upstream sources: downloads only, never needed to show a map. */
export const UPSTREAM = {
  basemapsAssets: 'https://github.com/protomaps/basemaps-assets/archive/refs/heads/main.tar.gz',
  geofabrikIndex: 'https://download.geofabrik.de/index-v1.json',
  nominatim: 'https://nominatim.openstreetmap.org/search',
  build: (date: string) => `https://build.protomaps.com/${date}.pmtiles`,
  userAgent: 'outpost-maps/1.0 (self-hosted offline map tiles)',
} as const;
