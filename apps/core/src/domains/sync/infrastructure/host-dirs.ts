import { isAbsolute, join, resolve } from 'node:path';
import { HOST_ROOT } from '../../../platform/host/host';
import { APPS_DIR } from '../../../platform/modules/registry';

/**
 * A module's data folder (a *_DIR setting) as core sees it: through the
 * read-only host mount (/hostfs) in the container, the checkout in
 * development. Null when it can't be resolved. Core only reads there; the
 * module's own container writes.
 */
export function hostDir(envVar: string, fallback: string): string | null {
  const dir = process.env[envVar] || fallback;
  if (isAbsolute(dir)) return join(HOST_ROOT, dir);
  // install.sh writes absolute paths; a relative one is relative to the
  // checkout, which only development (HOST_ROOT=/) can resolve
  return HOST_ROOT === '/' ? resolve(APPS_DIR, '..', dir) : null;
}

/** MAPS_DATA_DIR/regions: the regions' .pmtiles files. */
export function mapsRegionsDir(): string | null {
  const d = hostDir('MAPS_DATA_DIR', './data/maps');
  return d ? join(d, 'regions') : null;
}

/**
 * A path on the host that a bundle may be imported from (a USB drive):
 * absolute, no "..", not in the kernel's or the system's folders.
 * Returns it as core sees it, or null.
 */
export function hostImportPath(abs: string): string | null {
  if (!isAbsolute(abs) || abs.split('/').includes('..')) return null;
  const clean = resolve(abs);
  if (/^\/(proc|sys|dev|run|etc|boot|bin|sbin|lib|usr)(\/|$)/.test(clean)) return null;
  return join(HOST_ROOT, clean);
}
