import { isAbsolute, join, resolve } from 'node:path';

/**
 * The data folders of the modules core serves itself (Maps, Library,
 * Network) and the native tools they need.
 *
 * In the container, compose mounts each folder at a fixed path and says so
 * in the `*_PATH` variable (core also sees the whole .env, whose `*_DIR`
 * values are the host's paths and mean nothing inside the container). In
 * development, core runs on the host: then the `*_DIR` from .env is the
 * right folder, and without one a folder under ./data.
 */
function dir(containerVar: string, hostVar: string, fallback: string): string {
  const inContainer = process.env[containerVar];
  if (inContainer) return inContainer;
  const host = process.env[hostVar];
  // a relative *_DIR in .env means the project folder (OUTPOST_DIR), not
  // the folder core happens to run in
  if (host) return isAbsolute(host) || !process.env.OUTPOST_DIR ? host : resolve(process.env.OUTPOST_DIR, host);
  return join(process.cwd(), 'data', fallback);
}

export const MODULE_DIRS = {
  /** regions (.pmtiles), partial downloads, the region registry, the search index */
  maps: dir('MAPS_PATH', 'MAPS_DATA_DIR', 'maps'),
  /** fonts and sprites of the map styles */
  mapsAssets: dir('MAPS_ASSETS_PATH', 'MAPS_ASSETS_DIR', 'maps-assets'),
  /** zim/ (the books), library.xml, the selection and download state */
  knowledge: dir('KNOWLEDGE_PATH', 'KNOWLEDGE_CONTENT_DIR', 'knowledge'),
  /** blocked.json, blocked.macs, seen.json, hotspot.request: the host helpers watch this folder */
  network: dir('NETWORK_PATH', 'NETWORK_DATA_DIR', 'network'),
  /** NetworkManager's dnsmasq lease files (read only) */
  leases: process.env.NETWORK_LEASES || process.env.NETWORK_LEASES_PATH || '/var/lib/NetworkManager',
} as const;

/** The native tools; on PATH in core's image, configurable for development. */
export const MODULE_BINS = {
  pmtiles: process.env.PMTILES_BIN || 'pmtiles',
  kiwixServe: process.env.KIWIX_SERVE_BIN || 'kiwix-serve',
  kiwixManage: process.env.KIWIX_MANAGE_BIN || 'kiwix-manage',
  iw: process.env.IW_BIN || 'iw',
  /** the IEEE registry (Debian's ieee-data: oui.csv, mam.csv, oui36.csv) */
  ouiDir: process.env.OUI_DIR || '/usr/share/ieee-data',
} as const;
