import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { ActivityStore } from '../../../platform/activity/activity.store';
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
import { InstanceService } from '../../../platform/instance/instance.service';
import { MapsClient } from '../infrastructure/maps.client';

/**
 * Domain "maps": offline vector maps (the maps container). JSON API here;
 * tiles, fonts, sprites and .pmtiles files go through the passthrough at
 * /svc/maps/. Live job progress: socket namespace /maps.
 *
 * Every change needs the CSRF header; deleting a finished region or
 * replacing one (force) deletes shared data, so only an admin may.
 */
@ApiTags('maps')
@Controller('api/maps')
export class MapsController {
  constructor(
    private readonly maps: MapsClient,
    private readonly instance: InstanceService,
    private readonly activity: ActivityStore,
  ) {}

  /** The sync fields of a POI change made here (domain sync merges by them). */
  private stamp() {
    return { origin: this.instance.id, originName: this.instance.name, hlc: this.instance.now() };
  }

  /** What the first-run setup still has to do. */
  @Get('status')
  status(): Promise<MapsStatus> {
    return this.maps.status();
  }

  /** Start the first-run setup (pmtiles, fonts, sprites, catalogue). */
  @Post('setup')
  @HttpCode(202)
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  setup(@Headers('x-pi-monitor') piMonitor: string | undefined): Promise<Job> {
    assertCsrf(piMonitor);
    return this.maps.setup();
  }

  @Get('regions')
  regions(): Promise<RegionsResponse> {
    return this.maps.regions();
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
    await this.maps.deleteRegion(name);
    this.activity.record(req, 'maps.delete-region', name);
  }

  /** Candidate boundaries for a new region (Geofabrik index, Nominatim). */
  @Get('places')
  places(@Query('q') q: string): Promise<PlacesResponse> {
    return this.maps.places(q ?? '');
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
    return this.maps.createDownload(body);
  }

  @Post('downloads/:id/confirm')
  @HttpCode(200)
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  confirmDownload(@Param('id') id: string, @Headers('x-pi-monitor') piMonitor: string | undefined): Promise<Job> {
    assertCsrf(piMonitor);
    return this.maps.confirmDownload(id);
  }

  /** Unfinished downloads (paused, failed, interrupted by a restart). */
  @Get('downloads')
  partialDownloads(): Promise<PartialDownloadsResponse> {
    return this.maps.partialDownloads();
  }

  /** Go on with an unfinished download from where it stopped. */
  @Post('downloads/:name/resume')
  @HttpCode(202)
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  resumeDownload(@Param('name') name: string, @Headers('x-pi-monitor') piMonitor: string | undefined): Promise<Job> {
    assertCsrf(piMonitor);
    return this.maps.resumeDownload(name);
  }

  /** Delete an unfinished download and everything it fetched. */
  @Delete('downloads/:name')
  @HttpCode(204)
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async discardDownload(@Param('name') name: string, @Headers('x-pi-monitor') piMonitor: string | undefined): Promise<void> {
    assertCsrf(piMonitor);
    await this.maps.discardDownload(name);
  }

  @Get('jobs')
  jobs(): Promise<JobsResponse> {
    return this.maps.jobs();
  }

  @Get('jobs/:id')
  job(@Param('id') id: string): Promise<Job> {
    return this.maps.job(id);
  }

  /** Pause a running download: what it fetched is kept for a resume. */
  @Post('jobs/:id/pause')
  @HttpCode(200)
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  pauseJob(@Param('id') id: string, @Headers('x-pi-monitor') piMonitor: string | undefined): Promise<Job> {
    assertCsrf(piMonitor);
    return this.maps.pauseJob(id);
  }

  /**
   * Cancel a running job, or decline one waiting for confirmation. A
   * cancelled download deletes what it fetched.
   */
  @Delete('jobs/:id')
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  cancelJob(@Param('id') id: string, @Headers('x-pi-monitor') piMonitor: string | undefined): Promise<Job> {
    assertCsrf(piMonitor);
    return this.maps.cancelJob(id);
  }

  @Get('pois')
  @ApiQuery({ name: 'bbox', required: false, description: 'minLon,minLat,maxLon,maxLat' })
  pois(@Query('bbox') bbox?: string): Promise<PoisResponse> {
    return this.maps.pois(bbox);
  }

  @Post('pois')
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  createPoi(@Body() body: CreatePoiRequest, @Headers('x-pi-monitor') piMonitor: string | undefined): Promise<Poi> {
    assertCsrf(piMonitor);
    return this.maps.createPoi(body, this.stamp());
  }

  @Patch('pois/:id')
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  updatePoi(@Param('id') id: string, @Body() body: UpdatePoiRequest, @Headers('x-pi-monitor') piMonitor: string | undefined): Promise<Poi> {
    assertCsrf(piMonitor);
    return this.maps.updatePoi(id, body, this.stamp());
  }

  @Delete('pois/:id')
  @HttpCode(204)
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async deletePoi(@Param('id') id: string, @Headers('x-pi-monitor') piMonitor: string | undefined, @Req() req: Request): Promise<void> {
    assertCsrf(piMonitor);
    // its name for the activity log; the place may already be gone
    const name = await this.maps
      .pois()
      .then((r) => r.pois.find((p) => p.id === id)?.name)
      .catch(() => undefined);
    await this.maps.deletePoi(id, this.instance.now());
    this.activity.record(req, 'maps.delete-place', name || id);
  }

  /**
   * MapLibre style for one region, or "_all" for every region at once. Its
   * source URLs point at /svc/maps/ on the host the browser used.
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
    return this.maps.style(name, theme ?? 'light', host, req.secure);
  }
}
