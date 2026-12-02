import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { ModulesService } from '../../../platform/modules/modules.service';
import { InternetService } from '../../system/application/internet.service';
import type { Job, MapsStatus } from '../domain/maps.dto';
import { fetchStream } from '../infrastructure/download';
import { exists, formatBytes, replaceDir } from '../infrastructure/files';
import { MAPS_PATHS, UPSTREAM } from '../infrastructure/paths';
import { PmtilesService } from '../infrastructure/pmtiles.service';
import { RegistryService } from '../infrastructure/registry.service';
import { extractTarGz } from '../infrastructure/tar';
import { JobsService } from './jobs.service';
import { RegionSearchService } from './region-search.service';

/** basemaps-assets is about 100 MB packed; far more is not it. */
const MAX_ASSETS_BYTES = 1024 * 1024 * 1024;
/** How often the first start looks again whether it can fetch the assets. */
const RETRY_MS = 5 * 60_000;

const fontsReady = () => exists(join(MAPS_PATHS.fonts, 'Noto Sans Regular', '0-255.pbf'));
const spritesReady = () => exists(join(MAPS_PATHS.sprites, 'light.json'));

/**
 * What Maps needs before it can show and download maps: fonts and sprites
 * (protomaps/basemaps-assets, into MAPS_ASSETS_DIR) and the Geofabrik region
 * index. The pmtiles tool comes with core's image. The setup runs as a job
 * (the Maps screen's button, mapsSetup) and by itself at the first start
 * with internet (InternetService), retried every few minutes until it worked.
 */
@Injectable()
export class SetupService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('MapsSetup');
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly modules: ModulesService,
    private readonly internet: InternetService,
    private readonly pmtiles: PmtilesService,
    private readonly registry: RegistryService,
    private readonly search: RegionSearchService,
    private readonly jobs: JobsService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.modules.isInstalled('maps')) return;
    // the first look waits a little: the internet check runs at start too
    this.timer = setTimeout(() => void this.autoSetup(), 15_000);
  }

  onModuleDestroy(): void {
    clearTimeout(this.timer);
  }

  async status(): Promise<MapsStatus> {
    const [version, fonts, sprites, catalogReady, regions] = await Promise.all([
      this.pmtiles.version(),
      fontsReady(),
      spritesReady(),
      this.search.catalogReady(),
      this.registry.readAvailable().catch(() => []),
    ]);
    const installed = version !== undefined;
    return {
      pmtiles: { installed, ...(version ? { version } : {}) },
      assets: { fonts, sprites },
      catalog: { ready: catalogReady, count: catalogReady ? await this.search.ensureCatalog().catch(() => 0) : 0 },
      regions: regions.length,
      ready: installed && fonts && sprites,
    };
  }

  /** Starts the setup job: fonts, sprites, the region catalog. */
  start(): Job {
    return this.jobs.start('setup', 'checking tools', async (ctx) => {
      const version = await this.pmtiles.version();
      ctx.log(version ? `pmtiles ${version}` : `the pmtiles tool (${MAPS_PATHS.pmtilesBin}) is missing: maps can be shown, not downloaded`);
      ctx.setStage('downloading fonts and sprites');
      await this.fetchAssets((line) => ctx.log(line), ctx.signal);
      ctx.setStage('fetching region catalog');
      const count = await this.search.ensureCatalog((line) => ctx.log(line), ctx.signal);
      ctx.log(`region catalog ready (${count} named regions)`);
    });
  }

  /** Fetches fonts and sprites unless they are there. */
  async fetchAssets(report: (line: string) => void, signal?: AbortSignal): Promise<void> {
    if ((await fontsReady()) && (await spritesReady())) {
      report('map fonts and sprites already present');
      return;
    }
    report('downloading map fonts and sprites (protomaps basemaps-assets)');
    // unpacked next to their place (same drive), then swapped in
    const staging = join(MAPS_PATHS.assets, '.setup');
    await rm(staging, { recursive: true, force: true });
    await mkdir(staging, { recursive: true });
    try {
      const input = await fetchStream(UPSTREAM.basemapsAssets, {
        maxBytes: MAX_ASSETS_BYTES,
        signal,
        onProgress: (received) => report(`  fonts and sprites ${formatBytes(received)}`),
      });
      // fonts/ and sprites/v4/ (what @protomaps/basemaps v5 styles use) only
      const { files } = await extractTarGz(input, staging, { strip: 1, signal, filter: (p) => p.startsWith('fonts/') || p.startsWith('sprites/v4/') });
      report(`unpacked ${files} files`);
      // swapped in, not deleted first: on a damaged exFAT drive the old ones may not be removable
      const leftovers = [
        ...(await replaceDir(join(staging, 'fonts'), MAPS_PATHS.fonts)),
        ...(await replaceDir(join(staging, 'sprites', 'v4'), MAPS_PATHS.sprites)),
      ];
      for (const p of leftovers) report(`could not remove the old ${p} (damaged file system? check the drive)`);
      const stacks = (await readdir(MAPS_PATHS.fonts, { withFileTypes: true })).filter((e) => e.isDirectory()).length;
      const sheets = (await readdir(MAPS_PATHS.sprites)).filter((f) => f.endsWith('.json')).length;
      report(`${stacks} font stacks, ${sheets} sprite sheets`);
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }

  /** At the first start: the setup by itself, once online and nothing else runs. */
  private async autoSetup(): Promise<void> {
    this.timer = undefined;
    try {
      const done = (await fontsReady()) && (await spritesReady()) && (await this.search.catalogReady());
      if (done) return;
      if (this.internet.state.state === 'online' && !this.jobs.active()) {
        this.logger.log('Fonts, sprites or the region catalog are missing: fetching them');
        const job = this.start();
        // follow it: a failed one is tried again later
        const ok = await new Promise<boolean>((resolve) => {
          const sub = this.jobs.updates$.subscribe((j) => {
            if (j.id !== job.id || !['done', 'failed', 'cancelled'].includes(j.state)) return;
            sub.unsubscribe();
            if (j.state === 'failed') this.logger.warn(`Setup failed: ${j.error}`);
            resolve(j.state === 'done');
          });
        });
        if (ok) return;
      }
    } catch (err) {
      this.logger.warn(`Setup: ${(err as Error).message}`);
    }
    this.timer = setTimeout(() => void this.autoSetup(), RETRY_MS);
  }
}
