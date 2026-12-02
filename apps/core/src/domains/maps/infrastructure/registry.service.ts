import { Injectable } from '@nestjs/common';
import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { JsonFile } from '../../../platform/storage/json-file';
import type { Bbox, RegionRecord } from '../domain/maps.model';
import { MAPS_PATHS } from './paths';

type RegistryFile = { regions?: RegionRecord[] };

/**
 * MAPS_DATA_DIR/regions.json, the list of downloaded regions (the same file
 * the maps container kept). Read from disk on every call (it is small);
 * written whole, atomically, one change at a time.
 *
 * A broken file is an error, not an empty list: the startup cleanup deletes
 * archives the registry doesn't know, and must never do that because the
 * registry could not be read.
 */
@Injectable()
export class RegistryService {
  private readonly file = new JsonFile<RegistryFile>(MAPS_PATHS.registry, () => ({ regions: [] }));
  private queue: Promise<unknown> = Promise.resolve();

  regionFile(name: string): string {
    return join(MAPS_PATHS.regionsDir, `${name}.pmtiles`);
  }

  async readAll(): Promise<RegionRecord[]> {
    let raw: string;
    try {
      raw = await readFile(MAPS_PATHS.registry, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw err;
    }
    const parsed = JSON.parse(raw) as RegistryFile;
    return Array.isArray(parsed.regions) ? parsed.regions : [];
  }

  async get(name: string): Promise<RegionRecord | undefined> {
    return (await this.readAll()).find((r) => r.name === name);
  }

  /** Regions whose archive is on disk: one deleted by hand is hidden rather than served broken. */
  async readAvailable(): Promise<RegionRecord[]> {
    const out: RegionRecord[] = [];
    for (const region of await this.readAll()) {
      try {
        await access(this.regionFile(region.name));
        out.push(region);
      } catch {
        // archive gone
      }
    }
    return out;
  }

  upsert(region: RegionRecord): Promise<void> {
    return this.change((regions) => [...regions.filter((r) => r.name !== region.name), region]);
  }

  async remove(name: string): Promise<RegionRecord | undefined> {
    let found: RegionRecord | undefined;
    await this.change((regions) => {
      found = regions.find((r) => r.name === name);
      return regions.filter((r) => r.name !== name);
    });
    return found;
  }

  /** Read, change and write, one change at a time (a download and a delete may meet). */
  private change(fn: (regions: RegionRecord[]) => RegionRecord[]): Promise<void> {
    const next = this.queue.then(async () => {
      const regions = fn(await this.readAll()).sort((a, b) => a.name.localeCompare(b.name));
      await this.file.save({ regions });
    });
    this.queue = next.catch(() => undefined);
    return next;
  }
}

export function bboxCenter(bbox: Bbox): [number, number] {
  return [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2];
}

/** A place name as a region id: "Baden-Württemberg" -> "baden-wurttemberg". */
export function slugify(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
