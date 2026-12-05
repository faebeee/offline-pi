import { BadRequestException, Body, Controller, Delete, Get, Headers, HttpCode, NotFoundException, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { rm } from 'node:fs/promises';
import { ActivityStore } from '../../../platform/activity/activity.store';
import { JournalStore } from '../../../platform/journal/journal.store';
import type { Request } from 'express';
import { ApiHeader, ApiOkResponse, ApiQuery, ApiTags } from '@nestjs/swagger';
import {
  CreateDownloadRequest,
  CreatePoiRequest,
  Job,
  JobsResponse,
  MapsStatus,
  PartialDownloadsResponse,
  PlacesResponse,
  Poi,
  PoisResponse,
  RegionsResponse,
  UpdatePoiRequest,
} from '../domain/maps.dto';
import { CurrentUser } from '../../../platform/auth/current-user.decorator';
import type { SessionUser } from '../../../platform/auth/auth.service';
import { assertControl, assertCsrf } from '../../../platform/http/control-guard';
import { DownloadService } from '../application/download.service';
import { JobsService } from '../application/jobs.service';
import { RegionSearchService } from '../application/region-search.service';
import { SetupService } from '../application/setup.service';
import { StyleService } from '../application/style.service';
import { ArchiveService } from '../infrastructure/archive.service';
import { parseBbox, PlacesStore } from '../infrastructure/places.store';
import { RegistryService } from '../infrastructure/registry.service';
import { MapsInstalledGuard } from './maps-installed.guard';

/**
 * Domain "maps": offline vector maps, served by core itself. JSON API
 * here; tiles, fonts, sprites, styles and .pmtiles files at /svc/maps/
 * (MapsFilesController). Live job progress: socket namespace /maps.
 * 404 while Maps is not installed.
 *
 * Every change needs the CSRF header; deleting a finished region or
 * replacing one (force) deletes shared data, so only an admin may.
 */
@ApiTags('maps')
@Controller('api/maps')
@UseGuards(MapsInstalledGuard)
export class MapsController {
  constructor(
    private readonly setupService: SetupService,
    private readonly registry: RegistryService,
    private readonly archives: ArchiveService,
    private readonly search: RegionSearchService,
    private readonly downloads: DownloadService,
    private readonly jobsService: JobsService,
    private readonly placesStore: PlacesStore,
    private readonly styles: StyleService,
    private readonly activity: ActivityStore,
    private readonly journal: JournalStore,
  ) {}

  /** What the first-run setup still has to do. */
  @Get('status')
  status(): Promise<MapsStatus> {
    return this.setupService.status();
  }

  /** Start the first-run setup (pmtiles, fonts, sprites, catalogue). */
  @Post('setup')
  @HttpCode(202)
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  setup(@Headers('x-pi-monitor') piMonitor: string | undefined): Promise<Job> {
    assertCsrf(piMonitor);
    return Promise.resolve(this.setupService.start());
  }

  @Get('regions')
  async regions(): Promise<RegionsResponse> {
    return { regions: await this.registry.readAvailable() };
  }

  @Delete('regions/:name')
  @HttpCode(204)
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async deleteRegion(
    @Param('name') name: string,
    @Headers('x-pi-monitor') piMonitor: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
    @Req() req: Request,
  ): Promise<void> {
    assertControl(piMonitor, user);
    if (!(await this.registry.get(name))) throw new NotFoundException(`no region named "${name}"`);
    // closed first: the open handle would keep serving the deleted file
    await this.archives.close(name);
    await rm(this.registry.regionFile(name), { force: true });
    await this.registry.remove(name);
    this.activity.record(req, 'maps.delete-region', name);
  }

  /** Candidate boundaries for a new region (Geofabrik index, Nominatim). */
  @Get('places')
  async places(@Query('q') q: string): Promise<PlacesResponse> {
    const query = (typeof q === 'string' ? q : '').trim();
    if (query.length < 2) throw new BadRequestException('search for at least two characters');
    if (query.length > 120) throw new BadRequestException('search query too long');
    return { places: await this.search.search(query) };
  }

  /** Estimate a download; it waits in "awaiting-confirmation". */
  @Post('downloads')
  @HttpCode(202)
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  createDownload(
    @Body() body: CreateDownloadRequest,
    @Headers('x-pi-monitor') piMonitor: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
  ): Promise<Job> {
    // force replaces an existing region: a delete
    if (body.force) assertControl(piMonitor, user);
    else assertCsrf(piMonitor);
    return this.downloads.start(body);
  }

  @Post('downloads/:id/confirm')
  @HttpCode(200)
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  confirmDownload(@Param('id') id: string, @Headers('x-pi-monitor') piMonitor: string | undefined): Promise<Job> {
    assertCsrf(piMonitor);
    return Promise.resolve(this.jobsService.confirm(id));
  }

  /** Unfinished downloads (paused, failed, interrupted by a restart). */
  @Get('downloads')
  async partialDownloads(): Promise<PartialDownloadsResponse> {
    return { downloads: await this.downloads.list() };
  }

  /** Go on with an unfinished download from where it stopped. */
  @Post('downloads/:name/resume')
  @HttpCode(202)
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  resumeDownload(@Param('name') name: string, @Headers('x-pi-monitor') piMonitor: string | undefined): Promise<Job> {
    assertCsrf(piMonitor);
    return this.downloads.resume(name);
  }

  /** Delete an unfinished download and everything it fetched. */
  @Delete('downloads/:name')
  @HttpCode(204)
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async discardDownload(@Param('name') name: string, @Headers('x-pi-monitor') piMonitor: string | undefined): Promise<void> {
    assertCsrf(piMonitor);
    await this.downloads.discard(name);
  }

  @Get('jobs')
  jobs(): Promise<JobsResponse> {
    return Promise.resolve({ jobs: this.jobsService.list() });
  }

  @Get('jobs/:id')
  job(@Param('id') id: string): Promise<Job> {
    return Promise.resolve(this.jobsService.get(id));
  }

  /** Pause a running download: what it fetched is kept for a resume. */
  @Post('jobs/:id/pause')
  @HttpCode(200)
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  pauseJob(@Param('id') id: string, @Headers('x-pi-monitor') piMonitor: string | undefined): Promise<Job> {
    assertCsrf(piMonitor);
    return Promise.resolve(this.jobsService.pause(id));
  }

  /**
   * Cancel a running job, or decline one waiting for confirmation. A
   * cancelled download deletes what it fetched.
   */
  @Delete('jobs/:id')
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  cancelJob(@Param('id') id: string, @Headers('x-pi-monitor') piMonitor: string | undefined): Promise<Job> {
    assertCsrf(piMonitor);
    return Promise.resolve(this.jobsService.cancel(id));
  }

  @Get('pois')
  @ApiQuery({ name: 'bbox', required: false, description: 'minLon,minLat,maxLon,maxLat' })
  pois(@Query('bbox') bbox?: string): Promise<PoisResponse> {
    const box = typeof bbox === 'string' && bbox.trim() ? parseBbox(bbox) : undefined;
    return Promise.resolve({ pois: this.placesStore.list(box) });
  }

  @Post('pois')
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async createPoi(@Body() body: CreatePoiRequest, @Headers('x-pi-monitor') piMonitor: string | undefined, @Req() req: Request): Promise<Poi> {
    assertCsrf(piMonitor);
    const poi = await this.placesStore.create(body);
    this.journal.record(req, { kind: 'place.added', title: poi.name, ref: `place:${poi.id}`, link: `/maps?place=${poi.id}` });
    return poi;
  }

  @Patch('pois/:id')
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async updatePoi(@Param('id') id: string, @Body() body: UpdatePoiRequest, @Headers('x-pi-monitor') piMonitor: string | undefined, @Req() req: Request): Promise<Poi> {
    assertCsrf(piMonitor);
    const poi = await this.placesStore.update(id, body);
    this.journal.record(req, { kind: 'place.updated', title: poi.name, ref: `place:${poi.id}`, link: `/maps?place=${poi.id}` });
    return poi;
  }

  @Delete('pois/:id')
  @HttpCode(204)
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async deletePoi(@Param('id') id: string, @Headers('x-pi-monitor') piMonitor: string | undefined, @Req() req: Request): Promise<void> {
    assertCsrf(piMonitor);
    // its name for the activity log
    const name = this.placesStore.get(id)?.name;
    await this.placesStore.remove(id);
    this.activity.record(req, 'maps.delete-place', name || id);
    this.journal.record(req, { kind: 'place.deleted', title: name || '', ref: `place:${id}` });
  }

  /**
   * MapLibre style for one region, or "_all" for every region at once. Its
   * source URLs point at /svc/maps/ on the host and scheme the browser used.
   */
  @Get('styles/:name')
  @ApiQuery({ name: 'theme', required: false, enum: ['light', 'dark', 'white', 'grayscale', 'black'] })
  @ApiOkResponse({ schema: { type: 'object', additionalProperties: true } })
  style(
    @Param('name') name: string,
    @Query('theme') theme: string | undefined,
    @Headers('host') host: string | undefined,
    @Req() req: Request,
  ): Promise<Record<string, unknown>> {
    return this.styles.style(name, theme ?? 'light', req.secure, host);
  }
}
