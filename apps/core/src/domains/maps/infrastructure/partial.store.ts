import { Injectable } from '@nestjs/common';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { DownloadEstimate, PartialDownload } from '../domain/maps.dto';
import { NAME_PATTERN, type Bbox, type Polygon, type RegionRecord } from '../domain/maps.model';
import { MAPS_PATHS } from './paths';
import { cachedBytes } from './range-cache';

/**
 * What a download needs to go on after a pause, a failure or a restart.
 * Written once the user accepts the estimate, so the search result it came
 * from (which expires) is no longer needed.
 */
export type PartialState = {
  name: string;
  label: string;
  source: RegionRecord['source'];
  bbox: Bbox;
  minzoom: number;
  maxzoom: number;
  build: string;
  estimate: DownloadEstimate;
  /** the build's ETag: a resume against a changed build fails instead of mixing data */
  etag?: string;
  /** replaces an existing region of the same name when done */
  force?: boolean;
  /** "downloading" while a job runs it; found that way after a restart = interrupted */
  status: 'downloading' | 'paused' | 'failed';
  error?: string;
  createdAt: string;
  updatedAt: string;
};

/**
 * Unfinished downloads, one folder each in MAPS_DATA_DIR/downloads/<name>/
 * (the same layout the maps container used, so downloads it left resume):
 *
 *   download.json     PartialState
 *   boundary.geojson  the region's polygon (--region for pmtiles extract)
 *   ranges/           byte ranges of the build fetched so far (RangeCache)
 *   <name>.pmtiles    the archive while pmtiles writes it
 *
 * The folder is removed when the region is done or the download cancelled.
 */
@Injectable()
export class PartialStore {
  dir(name: string): string {
    return join(MAPS_PATHS.downloadsDir, name);
  }

  rangesDir(name: string): string {
    return join(this.dir(name), 'ranges');
  }

  boundaryFile(name: string): string {
    return join(this.dir(name), 'boundary.geojson');
  }

  archiveFile(name: string): string {
    return join(this.dir(name), `${name}.pmtiles`);
  }

  async create(state: PartialState, boundary: Polygon): Promise<void> {
    await mkdir(this.rangesDir(state.name), { recursive: true });
    await writeFile(this.boundaryFile(state.name), JSON.stringify(boundary));
    await this.write(state);
  }

  async read(name: string): Promise<PartialState | undefined> {
    if (!NAME_PATTERN.test(name)) return undefined;
    try {
      return JSON.parse(await readFile(join(this.dir(name), 'download.json'), 'utf8')) as PartialState;
    } catch {
      return undefined;
    }
  }

  async boundary(name: string): Promise<Polygon> {
    return JSON.parse(await readFile(this.boundaryFile(name), 'utf8')) as Polygon;
  }

  async update(name: string, patch: Partial<PartialState>): Promise<PartialState | undefined> {
    const state = await this.read(name);
    if (!state) return undefined;
    const next = { ...state, ...patch, updatedAt: new Date().toISOString() };
    await this.write(next);
    return next;
  }

  async list(): Promise<PartialState[]> {
    let names: string[];
    try {
      names = await readdir(MAPS_PATHS.downloadsDir);
    } catch {
      return [];
    }
    const states: PartialState[] = [];
    for (const name of names) {
      const state = await this.read(name);
      if (state) states.push(state);
    }
    return states.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async remove(name: string): Promise<void> {
    if (!NAME_PATTERN.test(name)) return;
    await rm(this.dir(name), { recursive: true, force: true });
  }

  downloadedBytes(name: string): Promise<number> {
    return cachedBytes(this.rangesDir(name));
  }

  async view(state: PartialState): Promise<PartialDownload> {
    return {
      name: state.name,
      label: state.label,
      minzoom: state.minzoom,
      maxzoom: state.maxzoom,
      build: state.build,
      estimate: state.estimate,
      downloadedBytes: await this.downloadedBytes(state.name),
      // "downloading" without a job (the caller skips the running one): cut off by a restart
      reason: state.status === 'downloading' ? 'interrupted' : state.status,
      ...(state.error ? { error: state.error } : {}),
      createdAt: state.createdAt,
      updatedAt: state.updatedAt,
    };
  }

  private async write(state: PartialState): Promise<void> {
    const file = join(this.dir(state.name), 'download.json');
    const tmp = `${file}.tmp`;
    await writeFile(tmp, `${JSON.stringify(state, null, 2)}\n`);
    await rename(tmp, file);
  }
}
