import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnApplicationBootstrap } from '@nestjs/common';
import { mkdir, readdir, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ModulesService } from '../../../platform/modules/modules.service';
import type { CreateDownloadRequest, DownloadEstimate, Job, PartialDownload } from '../domain/maps.dto';
import { DEFAULT_MAXZOOM, MAX_ZOOM, NAME_PATTERN, type Place, type RegionRecord } from '../domain/maps.model';
import { ArchiveService, readHeader } from '../infrastructure/archive.service';
import { exists, formatBytes, moveDir } from '../infrastructure/files';
import { simplifyPolygonAsync } from '../infrastructure/geometry';
import { PartialStore, type PartialState } from '../infrastructure/partial.store';
import { MAPS_PATHS, UPSTREAM } from '../infrastructure/paths';
import { PmtilesService } from '../infrastructure/pmtiles.service';
import { RANGE_FILE, startRangeCache } from '../infrastructure/range-cache';
import { bboxCenter, RegistryService } from '../infrastructure/registry.service';
import type { JobContext } from './job.record';
import { JobsService } from './jobs.service';
import { PlanetBuildService, RegionSearchService } from './region-search.service';

type Plan = { place: Place; name: string; minzoom: number; maxzoom: number; build?: string; force?: boolean };

/** The size estimate's scratch folder: its ranges become the download's first ones. */
const ESTIMATE_PREFIX = '.estimate-';

/**
 * Adding a region: resolve a planet build, measure the extract, wait for the
 * user to accept the size, then download. Every step reports into a job.
 *
 * Once accepted, a download is resumable: its state and every byte range
 * it fetched live in MAPS_DATA_DIR/downloads/<name>/ (PartialStore,
 * RangeCache). A failure, a pause or a restart of core keeps them; resume
 * goes on from there, and only a cancel (or discard) deletes them.
 */
@Injectable()
export class DownloadService implements OnApplicationBootstrap {
  private readonly logger = new Logger('MapsDownloads');

  constructor(
    private readonly modules: ModulesService,
    private readonly search: RegionSearchService,
    private readonly builds: PlanetBuildService,
    private readonly registry: RegistryService,
    private readonly archives: ArchiveService,
    private readonly pmtiles: PmtilesService,
    private readonly jobs: JobsService,
    private readonly partials: PartialStore,
  ) {}

  /**
   * After a restart: a half-written archive is useless (pmtiles rewrites
   * it), and so are estimate scratch folders and archives in regions/ that
   * the registry doesn't know (a download cut off while moving it in).
   */
  async onApplicationBootstrap(): Promise<void> {
    if (!this.modules.isInstalled('maps')) return;
    for (const state of await this.partials.list()) {
      await rm(this.partials.archiveFile(state.name), { force: true });
      if (state.status === 'downloading') this.logger.warn(`The download of ${state.name} was interrupted; resume it on the Maps screen`);
    }
    for (const name of await readdir(MAPS_PATHS.downloadsDir).catch(() => [] as string[])) {
      if (name.startsWith(ESTIMATE_PREFIX)) await rm(join(MAPS_PATHS.downloadsDir, name), { recursive: true, force: true });
    }
    let known: Set<string>;
    try {
      known = new Set((await this.registry.readAll()).map((r) => `${r.name}.pmtiles`));
    } catch (err) {
      // never delete archives because the registry could not be read
      this.logger.error(`${MAPS_PATHS.registry} can't be read (${(err as Error).message}); fix or remove it`);
      return;
    }
    for (const file of await readdir(MAPS_PATHS.regionsDir).catch(() => [] as string[])) {
      if (!file.endsWith('.pmtiles') || known.has(file)) continue;
      await rm(join(MAPS_PATHS.regionsDir, file), { force: true });
      this.logger.warn(`Removed the orphaned archive ${file}`);
    }
  }

  /** Checks the request first, so bad input is a 400 and not a failed job. */
  async start(request: CreateDownloadRequest): Promise<Job> {
    await this.requirePmtiles();
    const place = this.search.candidate(request.placeId);
    if (!place) throw new NotFoundException('That search result expired: search again.');
    const maxzoom = request.maxzoom ?? DEFAULT_MAXZOOM;
    const minzoom = request.minzoom ?? 0;
    if (!Number.isInteger(maxzoom) || maxzoom < 1 || maxzoom > MAX_ZOOM) throw new BadRequestException(`maxzoom must be an integer between 1 and ${MAX_ZOOM}`);
    if (!Number.isInteger(minzoom) || minzoom < 0 || minzoom > maxzoom) throw new BadRequestException('minzoom must be an integer between 0 and maxzoom');
    if (request.build !== undefined && !/^\d{8}$/.test(request.build)) throw new BadRequestException('build must be a YYYYMMDD date');
    const name = request.name ?? place.name;
    if (!NAME_PATTERN.test(name)) throw new BadRequestException('name must be lowercase letters, digits and dashes, starting with a letter or digit');
    if ((await exists(this.registry.regionFile(name))) && !request.force) throw new ConflictException(`region "${name}" already exists`);
    if (await this.partials.read(name)) throw new ConflictException(`an unfinished download of "${name}" exists: resume or cancel it first`);

    const plan: Plan = { place, name, minzoom, maxzoom, build: request.build, force: request.force };
    return this.jobs.start('download', 'resolving planet build', (ctx) => this.measure(ctx, plan), { name, label: place.label, minzoom, maxzoom });
  }

  /** Unfinished downloads, except the one running now. */
  async list(): Promise<PartialDownload[]> {
    const running = this.runningName();
    const states = (await this.partials.list()).filter((s) => s.name !== running);
    return Promise.all(states.map((s) => this.partials.view(s)));
  }

  async resume(name: string): Promise<Job> {
    this.requireName(name);
    await this.requirePmtiles();
    const state = await this.partials.read(name);
    if (!state) throw new NotFoundException(`no unfinished download "${name}"`);
    return this.jobs.start(
      'download',
      'resuming download',
      async (ctx) => {
        ctx.setEstimate(state.estimate);
        await this.download(ctx, state);
      },
      { name, label: state.label, minzoom: state.minzoom, maxzoom: state.maxzoom },
    );
  }

  async discard(name: string): Promise<void> {
    this.requireName(name);
    if (this.runningName() === name) throw new ConflictException(`"${name}" is downloading right now: cancel the job instead`);
    if (!(await this.partials.read(name))) throw new NotFoundException(`no unfinished download "${name}"`);
    await this.partials.remove(name);
  }

  /** Resolves the build, measures the extract and waits for the user's OK. */
  private async measure(ctx: JobContext, plan: Plan): Promise<void> {
    const { place, name, minzoom, maxzoom } = plan;
    ctx.log(`looking up planet build for ${place.label}`);
    const build = await this.builds.resolve(plan.build);
    ctx.log(`using build ${build}`);

    // the dry run reads the build's directories through a range cache too:
    // pmtiles needs no TLS of its own, and the real extract reuses them
    const scratch = join(MAPS_PATHS.downloadsDir, `${ESTIMATE_PREFIX}${name}`);
    await rm(scratch, { recursive: true, force: true });
    await mkdir(join(scratch, 'ranges'), { recursive: true });
    const polyFile = join(scratch, 'boundary.geojson');
    await writeFile(polyFile, JSON.stringify(place.polygon));

    let estimate: DownloadEstimate;
    let etag: string | undefined;
    try {
      ctx.setStage('estimating size', 'estimating');
      const cache = await startRangeCache({ upstream: UPSTREAM.build(build), dir: join(scratch, 'ranges'), signal: ctx.signal, onLog: (line) => ctx.log(line) });
      let figures;
      try {
        figures = await this.pmtiles.estimate(
          { source: cache.url, outFile: join(scratch, `${name}.pmtiles`), regionFile: polyFile, minzoom, maxzoom },
          { signal: ctx.signal, onLog: (chunk) => ctx.log(chunk) },
        );
      } catch (err) {
        throw new Error(cache.failure() ?? (err as Error).message, { cause: err });
      } finally {
        etag = cache.etag();
        await cache.close();
      }
      if (figures.archiveBytes === 0) throw new Error('no tiles cover that boundary: try a different place');
      estimate = { archiveBytes: figures.archiveBytes, transferBytes: figures.transferBytes, build };
      const warning = await this.diskWarning(figures.archiveBytes + figures.transferBytes);
      if (warning) estimate.diskWarning = warning;
      ctx.setEstimate(estimate);
      ctx.log(`archive ${formatBytes(figures.archiveBytes)}, ${formatBytes(figures.transferBytes)} to download`);
      await ctx.awaitConfirmation();

      // from here on the download survives failures, pauses and restarts
      const now = new Date().toISOString();
      const state: PartialState = {
        name, label: place.label, source: place.source, bbox: place.bbox, minzoom, maxzoom, build, estimate, etag,
        force: plan.force, status: 'downloading', createdAt: now, updatedAt: now,
      };
      await this.partials.create(state, place.polygon);
      await this.adoptRanges(join(scratch, 'ranges'), this.partials.rangesDir(name));
      await rm(scratch, { recursive: true, force: true });
      await this.download(ctx, state, false);
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }

  /** The estimate's complete ranges become the download's (the same build, the same requests). */
  private async adoptRanges(from: string, to: string): Promise<void> {
    for (const file of await readdir(from).catch(() => [] as string[])) {
      if (!RANGE_FILE.test(file) || file.endsWith('.part')) continue;
      await rename(join(from, file), join(to, file)).catch(() => undefined);
    }
  }

  /**
   * Runs the extract through the range cache and adds the region. Leaves the
   * download resumable when it fails or is paused, removes it when cancelled.
   */
  private async download(ctx: JobContext, initial: PartialState, resuming = true): Promise<void> {
    const { name } = initial;
    let state = (await this.partials.update(name, { status: 'downloading', error: undefined })) ?? initial;
    const total = state.estimate.transferBytes;
    let fetched = await this.partials.downloadedBytes(name);
    const report = () =>
      ctx.setProgress({
        bytes: fetched,
        total,
        // the estimate is close, not exact: 100 only once the region is added
        percent: total > 0 ? Math.min(99, Math.floor((fetched / total) * 100)) : 0,
      });
    ctx.setStage(resuming && fetched > 0 ? `downloading tiles (resumed at ${formatBytes(fetched)})` : 'downloading tiles', 'running');
    report();
    if (resuming && fetched > 0) ctx.log(`resuming: ${formatBytes(fetched)} already downloaded`);

    const cache = await startRangeCache({
      upstream: UPSTREAM.build(state.build),
      dir: this.partials.rangesDir(name),
      etag: state.etag,
      signal: ctx.signal,
      onBytes: (n) => {
        fetched += n;
      },
      onEtag: (etag) => {
        // the folder may be gone already (cancelled): nothing to keep then
        void this.partials
          .update(name, { etag })
          .then((s) => {
            if (s) state = s;
          })
          .catch(() => undefined);
      },
      onLog: (line) => ctx.log(line),
    });
    const ticker = setInterval(report, 1000);
    const outFile = this.partials.archiveFile(name);
    try {
      await this.pmtiles.extract(
        { source: cache.url, outFile, regionFile: this.partials.boundaryFile(name), minzoom: state.minzoom, maxzoom: state.maxzoom },
        { signal: ctx.signal, onLog: (chunk) => ctx.log(chunk) },
      );
    } catch (err) {
      clearInterval(ticker);
      report();
      await cache.close();
      await rm(outFile, { force: true });
      if (ctx.signal.aborted) {
        if (ctx.pausing()) {
          await this.partials.update(name, { status: 'paused' });
          ctx.setResumable(true);
          ctx.log(`paused at ${formatBytes(fetched)}; resume it to go on from there`);
        } else {
          await this.partials.remove(name);
          ctx.log('cancelled; what was downloaded is deleted');
        }
        throw err;
      }
      // the proxy knows why a range gave up better than pmtiles' "unexpected EOF"
      const message = cache.failure() ?? (err instanceof Error ? err.message : String(err));
      await this.partials.update(name, { status: 'failed', error: message });
      ctx.setResumable(true);
      throw new Error(message, { cause: err });
    }
    clearInterval(ticker);
    await cache.close();

    ctx.setStage('writing registry');
    const header = await readHeader(outFile);
    const { size } = await stat(outFile);
    await mkdir(MAPS_PATHS.regionsDir, { recursive: true });
    // a replaced region: drop the open handle on the old file first
    await this.archives.close(name);
    await moveDir(outFile, this.registry.regionFile(name));
    const region: RegionRecord = {
      name,
      label: state.label,
      source: state.source,
      bbox: state.bbox,
      center: bboxCenter(state.bbox),
      minzoom: header.minZoom,
      maxzoom: header.maxZoom,
      build: state.build,
      bytes: size,
      addedAt: new Date().toISOString(),
      // simplified: the registry goes to the browser on every load
      polygon: await simplifyPolygonAsync(await this.partials.boundary(name)),
    };
    await this.registry.upsert(region);
    await this.partials.remove(name);
    ctx.setProgress({ bytes: fetched, total: Math.max(total, fetched), percent: 100 });
    ctx.log(`added ${name} (${formatBytes(size)}, z${header.minZoom}-${header.maxZoom})`);
  }

  /** Names become folder names: never one that leaves downloads/. */
  private requireName(name: string): void {
    if (!NAME_PATTERN.test(name)) throw new NotFoundException(`no unfinished download "${name}"`);
  }

  private async requirePmtiles(): Promise<void> {
    if (!(await this.pmtiles.isInstalled())) throw new ConflictException(`The pmtiles tool (${MAPS_PATHS.pmtilesBin}) is missing: core's image has it, in development set PMTILES_BIN.`);
  }

  private runningName(): string | undefined {
    const active = this.jobs.active();
    return active?.type === 'download' ? active.region?.name : undefined;
  }

  /** Warns before filling the disk, which `pmtiles extract` would happily do (ranges plus the archive). */
  private async diskWarning(bytes: number): Promise<string | undefined> {
    try {
      await mkdir(MAPS_PATHS.downloadsDir, { recursive: true });
      const s = await statfs(MAPS_PATHS.downloadsDir);
      const free = s.bavail * s.bsize;
      if (bytes > free) return `needs ${formatBytes(bytes)} while downloading, only ${formatBytes(free)} free on disk`;
      if (bytes > free * 0.9) return `this would leave under ${formatBytes(free - bytes)} free while downloading`;
      return undefined;
    } catch {
      return undefined;
    }
  }
}
