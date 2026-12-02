import { Injectable } from '@nestjs/common';
import type * as Shared from '@outpost/maps-shared';
import { UpstreamClient, UpstreamService } from '../../../platform/upstream/upstream.service';
import { readSse } from '../../../platform/upstream/sse';
import type {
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

// Compile-time check: the container's types (maps-shared) fit the domain DTOs.
type Fits<Upstream, Domain> = Upstream extends Domain ? true : never;
const _fits: [
  Fits<Shared.Status, MapsStatus>,
  Fits<Shared.RegionsResponse, RegionsResponse>,
  Fits<Shared.PlacesResponse, PlacesResponse>,
  Fits<Shared.Job, Job>,
  Fits<Shared.JobsResponse, JobsResponse>,
  Fits<Shared.PartialDownloadsResponse, PartialDownloadsResponse>,
  Fits<Shared.Poi, Poi>,
  Fits<Shared.PoisResponse, PoisResponse>,
] = [true, true, true, true, true, true, true, true];
void _fits;

/** The maps container's HTTP API (apps/maps/backend), on loopback. */
@Injectable()
export class MapsClient {
  constructor(private readonly upstream: UpstreamService) {}

  private get c(): UpstreamClient {
    return this.upstream.client('maps');
  }

  status() {
    return this.c.get<MapsStatus>('/api/status');
  }
  setup() {
    return this.c.post<Job>('/api/setup');
  }
  regions() {
    return this.c.get<RegionsResponse>('/api/regions');
  }
  deleteRegion(name: string) {
    return this.c.delete<void>(`/api/regions/${encodeURIComponent(name)}`);
  }
  places(q: string) {
    return this.c.get<PlacesResponse>('/api/places', { query: { q }, timeoutMs: 30_000 });
  }
  createDownload(body: CreateDownloadRequest) {
    return this.c.post<Job>('/api/downloads', body, { timeoutMs: 60_000 });
  }
  /**
   * Starts an import job: the container fetches a finished region archive
   * from `body.url` (another outpost, or this core on loopback) and adds it
   * with the given registry record.
   */
  importRegion(body: Shared.ImportRegionRequest) {
    return this.c.post<Job>('/api/imports', body, { timeoutMs: 60_000 });
  }
  confirmDownload(id: string) {
    return this.c.post<Job>(`/api/downloads/${encodeURIComponent(id)}/confirm`);
  }
  partialDownloads() {
    return this.c.get<PartialDownloadsResponse>('/api/downloads');
  }
  resumeDownload(name: string) {
    return this.c.post<Job>(`/api/downloads/${encodeURIComponent(name)}/resume`);
  }
  discardDownload(name: string) {
    return this.c.delete<void>(`/api/downloads/${encodeURIComponent(name)}`);
  }
  pauseJob(id: string) {
    return this.c.post<Job>(`/api/jobs/${encodeURIComponent(id)}/pause`);
  }
  jobs() {
    return this.c.get<JobsResponse>('/api/jobs');
  }
  job(id: string) {
    return this.c.get<Job>(`/api/jobs/${encodeURIComponent(id)}`);
  }
  cancelJob(id: string) {
    return this.c.delete<Job>(`/api/jobs/${encodeURIComponent(id)}`);
  }
  pois(bbox?: string) {
    return this.c.get<PoisResponse>('/api/pois', { query: { bbox } });
  }
  /** STAMP: the sync fields (origin, HLC) of this change. */
  createPoi(body: CreatePoiRequest, stamp?: Shared.PoiStamp) {
    return this.c.post<Poi>('/api/pois', { ...body, stamp });
  }
  updatePoi(id: string, body: UpdatePoiRequest, stamp?: Shared.PoiStamp) {
    return this.c.patch<Poi>(`/api/pois/${encodeURIComponent(id)}`, { ...body, stamp });
  }
  /** HLC: the clock of the deletion, so it leaves a tombstone for sync. */
  deletePoi(id: string, hlc?: string) {
    return this.c.delete<void>(`/api/pois/${encodeURIComponent(id)}`, { query: { hlc } });
  }

  // sync (domain sync): POIs changed since a seq, merging, stamping old ones
  poiChanges(since: number, boxes: number[][] | null) {
    const b = boxes ? boxes.map((x) => x.join(',')).join(';') : undefined;
    return this.c.get<Shared.PoiChanges>('/api/pois/changes', { query: { since: String(since), boxes: b } });
  }
  applyPois(body: Shared.ApplyPoisRequest) {
    return this.c.post<Shared.ApplyPoisResult>('/api/pois/apply', body, { timeoutMs: 60_000 });
  }
  stampPois(body: Shared.StampPoisRequest) {
    return this.c.post<{ stamped: number }>('/api/pois/stamp', body);
  }

  /**
   * A MapLibre style. Its tile, font and sprite URLs are absolute and built
   * by the container from the forwarded host and prefix, so they point at
   * core's passthrough (/svc/maps/...).
   */
  style(name: string, theme: string, host: string | undefined, secure: boolean) {
    const c = this.c;
    return c.get<Record<string, unknown>>(`/api/styles/${encodeURIComponent(name)}.json`, {
      query: { theme },
      headers: c.forwarded(host, secure),
    });
  }

  /** Live updates of one job until it settles (the container's SSE stream). */
  async *watchJob(id: string, signal: AbortSignal): AsyncGenerator<Job> {
    const res = await this.c.fetch('GET', `/api/jobs/${encodeURIComponent(id)}/events`, {
      headers: { accept: 'text/event-stream' },
      signal,
      timeoutMs: 24 * 60 * 60_000,
    });
    for await (const ev of readSse(res)) yield JSON.parse(ev.data) as Job;
  }
}
