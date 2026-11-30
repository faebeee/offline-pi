import fs from "node:fs/promises";
import path from "node:path";
import { BadRequestException, ConflictException, Injectable } from "@nestjs/common";
import {
  MAX_ZOOM,
  type Bbox,
  type ImportRegionRequest,
  type Job,
  type Polygon,
  type Region,
} from "@outpost/maps-shared";
import { PATHS } from "../config/paths.ts";
import { UPSTREAM } from "../config/upstream.ts";
import { exists, moveDir, statFile } from "../common/files.ts";
import { formatBytes } from "../common/terminal.ts";
import { NAME_PATTERN } from "../downloads/download.service.ts";
import type { JobContext } from "../jobs/job.record.ts";
import { JobsService } from "../jobs/jobs.service.ts";
import { ArchiveService } from "../regions/archive.service.ts";
import { bboxCenter, RegistryService } from "../regions/registry.service.ts";
import { PmtilesService } from "../tools/pmtiles.service.ts";

/** How long to wait for the response headers. */
const CONNECT_TIMEOUT_MS = 30_000;
/** How long the body may stall before the connection counts as dropped. */
const IDLE_TIMEOUT_MS = 60_000;
/** Dropped connections retried (resuming) before the job fails. */
const RETRIES = 3;

type ImportRegion = Omit<Region, "addedAt">;

/** Which archive a partial file belongs to: a different one starts over. */
type PartialMeta = { name: string; build: string; bytes: number };

/** A failure worth another try (the connection, not the request). */
class TransientError extends Error {}

/**
 * Adds a finished region archive fetched from a URL, e.g. another outpost
 * sharing its regions (sync). Unlike a download there is nothing to extract:
 * the `.pmtiles` file is streamed as is into `data/downloads/`, resumed with
 * a range request after a dropped connection or a failed attempt, checked and
 * moved into place.
 */
@Injectable()
export class ImportService {
  constructor(
    private readonly registry: RegistryService,
    private readonly archives: ArchiveService,
    private readonly pmtiles: PmtilesService,
    private readonly jobs: JobsService,
  ) {}

  /** Validates the request up front, so bad input is a 400 and not a failed job. */
  async start(request: ImportRegionRequest): Promise<Job> {
    const url = parseUrl(request?.url);
    const region = parseRegion(request?.region);
    if (request.force !== undefined && typeof request.force !== "boolean") {
      throw new BadRequestException("force must be a boolean");
    }
    if ((await exists(this.registry.regionFile(region.name))) && !request.force) {
      throw new ConflictException(`region "${region.name}" already exists`);
    }

    return this.jobs.start(
      "import",
      "downloading region",
      (ctx) => this.run(ctx, url, region),
      { name: region.name, label: region.label, minzoom: region.minzoom, maxzoom: region.maxzoom },
    );
  }

  private partialFile(name: string): string {
    return path.join(PATHS.downloadsDir, `import-${name}.pmtiles.partial`);
  }

  private metaFile(name: string): string {
    return path.join(PATHS.downloadsDir, `import-${name}.json`);
  }

  private async run(ctx: JobContext, url: string, region: ImportRegion): Promise<void> {
    const { name, bytes: total } = region;
    const partial = this.partialFile(name);
    await fs.mkdir(PATHS.downloadsDir, { recursive: true });
    await this.preparePartial(region);

    let fetched = (await statFile(partial))?.size ?? 0;
    const report = () =>
      ctx.setProgress({
        bytes: fetched,
        total,
        // 100 only once the region is added
        percent: Math.min(99, Math.floor((fetched / total) * 100)),
      });
    if (fetched > 0) ctx.log(`resuming: ${formatBytes(fetched)} already downloaded`);
    ctx.setStage(
      fetched > 0 ? `downloading region (resumed at ${formatBytes(fetched)})` : "downloading region",
      "running",
    );
    report();
    const ticker = setInterval(report, 1000);

    try {
      for (let attempt = 0; ; attempt++) {
        try {
          await this.fetchInto(ctx, url, partial, total, (n) => {
            fetched = n;
          });
          break;
        } catch (err) {
          if (ctx.signal.aborted) throw err;
          if (!(err instanceof TransientError) || attempt >= RETRIES) throw err;
          ctx.log(`${err.message}; retrying (${attempt + 1}/${RETRIES})`);
          await wait(2000 * (attempt + 1), ctx.signal);
        }
      }
    } catch (err) {
      clearInterval(ticker);
      if (ctx.signal.aborted) {
        await this.removePartial(name);
        ctx.log("cancelled; what was downloaded is deleted");
      } else {
        report();
        ctx.log(`failed at ${formatBytes(fetched)}; importing again resumes from there`);
      }
      throw err;
    }
    clearInterval(ticker);
    report();

    ctx.setStage("checking archive");
    const size = (await statFile(partial))?.size ?? 0;
    if (size !== total) {
      await this.removePartial(name);
      throw new Error(`archive is ${formatBytes(size)}, expected ${formatBytes(total)}`);
    }
    let header;
    try {
      header = await this.pmtiles.readHeader(partial);
    } catch (err) {
      await this.removePartial(name);
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`not a readable pmtiles archive: ${message}`, { cause: err });
    }

    ctx.setStage("writing registry");
    await fs.mkdir(PATHS.regionsDir, { recursive: true });
    // a replaced region: drop the open handle on the old file first
    await this.archives.close(name);
    await moveDir(partial, this.registry.regionFile(name));
    await fs.rm(this.metaFile(name), { force: true });
    await this.registry.upsert({ ...region, addedAt: new Date().toISOString() });
    ctx.setProgress({ bytes: total, total, percent: 100 });
    ctx.log(`imported ${name} (${formatBytes(total)}, z${header.minZoom}–${header.maxZoom})`);
  }

  /** Keeps a partial file only when it belongs to the same archive. */
  private async preparePartial(region: ImportRegion): Promise<void> {
    const meta: PartialMeta = { name: region.name, build: region.build, bytes: region.bytes };
    let previous: PartialMeta | undefined;
    try {
      previous = JSON.parse(await fs.readFile(this.metaFile(region.name), "utf8")) as PartialMeta;
    } catch {
      previous = undefined;
    }
    if (!previous || previous.build !== meta.build || previous.bytes !== meta.bytes) {
      await fs.rm(this.partialFile(region.name), { force: true });
    }
    await fs.writeFile(this.metaFile(region.name), JSON.stringify(meta));
  }

  private async removePartial(name: string): Promise<void> {
    await fs.rm(this.partialFile(name), { force: true });
    await fs.rm(this.metaFile(name), { force: true });
  }

  /**
   * One attempt: appends to the partial file from where it stops (206) or
   * rewrites it (200). Resolves once the file has `total` bytes.
   */
  private async fetchInto(
    ctx: JobContext,
    url: string,
    file: string,
    total: number,
    onSize: (bytes: number) => void,
  ): Promise<void> {
    let size = (await statFile(file))?.size ?? 0;
    if (size > total) {
      await fs.rm(file, { force: true });
      size = 0;
    }
    onSize(size);
    if (size === total) return;

    const attempt = new AbortController();
    let timer = setTimeout(() => attempt.abort(), CONNECT_TIMEOUT_MS);
    const signal = AbortSignal.any([ctx.signal, attempt.signal]);
    const timedOut = () => attempt.signal.aborted && !ctx.signal.aborted;

    let res: Response;
    try {
      res = await fetch(url, {
        headers: {
          "User-Agent": UPSTREAM.userAgent,
          ...(size > 0 ? { Range: `bytes=${size}-` } : {}),
        },
        // The URL comes from another outpost: a redirect could point this
        // container (which trusts loopback) at a module port or a LAN host.
        // A 3xx then fails below as "source answered 3xx".
        redirect: "manual",
        signal,
      });
    } catch (err) {
      clearTimeout(timer);
      if (ctx.signal.aborted) throw err;
      throw new TransientError(timedOut() ? "no answer from the source" : `connection failed: ${describe(err)}`);
    }

    let append: boolean;
    if (res.status === 206 && size > 0) {
      const start = /^bytes (\d+)-/.exec(res.headers.get("content-range") ?? "")?.[1];
      if (start !== undefined && Number(start) !== size) {
        clearTimeout(timer);
        await res.body?.cancel().catch(() => undefined);
        await fs.rm(file, { force: true });
        throw new TransientError(`source resumed at byte ${start} instead of ${size}; starting over`);
      }
      append = true;
    } else if (res.status === 200) {
      if (size > 0) ctx.log("source does not resume; starting over");
      append = false;
      size = 0;
    } else if (res.status === 416 && size > 0) {
      clearTimeout(timer);
      await res.body?.cancel().catch(() => undefined);
      await fs.rm(file, { force: true });
      throw new TransientError("source refused to resume; starting over");
    } else {
      clearTimeout(timer);
      const text = (await res.text().catch(() => "")).slice(0, 200).trim();
      const message = `source answered ${res.status}${text ? `: ${text}` : ""}`;
      throw res.status >= 500 ? new TransientError(message) : new Error(message);
    }
    if (!res.body) {
      clearTimeout(timer);
      throw new TransientError("source sent no data");
    }

    const handle = await fs.open(file, append ? "a" : "w");
    onSize(size);
    let oversize = false;
    try {
      clearTimeout(timer);
      timer = setTimeout(() => attempt.abort(), IDLE_TIMEOUT_MS);
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        clearTimeout(timer);
        if (size + chunk.length > total) {
          oversize = true;
          throw new Error(`source sent more than the expected ${formatBytes(total)}`);
        }
        await handle.write(chunk);
        size += chunk.length;
        onSize(size);
        timer = setTimeout(() => attempt.abort(), IDLE_TIMEOUT_MS);
      }
    } catch (err) {
      if (ctx.signal.aborted || oversize) throw err;
      throw new TransientError(timedOut() ? "connection stalled" : `connection dropped: ${describe(err)}`);
    } finally {
      clearTimeout(timer);
      await handle.close().catch(() => undefined);
      if (oversize) await fs.rm(file, { force: true });
    }
    if (size < total) {
      throw new TransientError(`connection closed at ${formatBytes(size)} of ${formatBytes(total)}`);
    }
  }
}

function describe(err: unknown): string {
  if (err instanceof Error) {
    const cause = (err as Error & { cause?: unknown }).cause;
    return cause instanceof Error ? `${err.message} (${cause.message})` : err.message;
  }
  return String(err);
}

/** Waits, but stops early (with an error) when the job is cancelled. */
function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error("cancelled"));
    const done = () => {
      clearTimeout(timer);
      reject(new Error("cancelled"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", done);
      resolve();
    }, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

function parseUrl(value: unknown): string {
  if (typeof value !== "string") throw new BadRequestException("url is required");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new BadRequestException("url is not a valid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new BadRequestException("url must be http or https");
  }
  return url.toString();
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isZoom = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= MAX_ZOOM;
const isLon = (v: unknown) => isNum(v) && v >= -180 && v <= 180;
const isLat = (v: unknown) => isNum(v) && v >= -90 && v <= 90;

/** Checks the registry record and keeps only its known fields. */
function parseRegion(value: unknown): ImportRegion {
  if (!value || typeof value !== "object") throw new BadRequestException("region is required");
  const r = value as Record<string, unknown>;
  const bad = (message: string) => new BadRequestException(`region.${message}`);

  if (typeof r.name !== "string" || !NAME_PATTERN.test(r.name)) {
    throw bad("name must be lowercase letters, digits and dashes, starting with a letter or digit");
  }
  if (typeof r.label !== "string" || !r.label.trim() || r.label.length > 200) {
    throw bad("label must be a non-empty string");
  }
  if (r.source !== "geofabrik" && r.source !== "nominatim") {
    throw bad('source must be "geofabrik" or "nominatim"');
  }
  const bbox = r.bbox;
  if (
    !Array.isArray(bbox) ||
    bbox.length !== 4 ||
    !isLon(bbox[0]) ||
    !isLat(bbox[1]) ||
    !isLon(bbox[2]) ||
    !isLat(bbox[3]) ||
    bbox[0] > bbox[2] ||
    bbox[1] > bbox[3]
  ) {
    throw bad("bbox must be [minLon, minLat, maxLon, maxLat]");
  }
  let center: [number, number] = bboxCenter(bbox as Bbox);
  if (r.center !== undefined) {
    const c = r.center;
    if (!Array.isArray(c) || c.length !== 2 || !isLon(c[0]) || !isLat(c[1])) {
      throw bad("center must be [lon, lat]");
    }
    center = [c[0] as number, c[1] as number];
  }
  if (!isZoom(r.minzoom) || !isZoom(r.maxzoom) || r.minzoom > r.maxzoom) {
    throw bad(`minzoom and maxzoom must be integers, 0 <= minzoom <= maxzoom <= ${MAX_ZOOM}`);
  }
  if (typeof r.build !== "string" || !/^\d{8}$/.test(r.build)) {
    throw bad("build must be a YYYYMMDD date");
  }
  if (!Number.isSafeInteger(r.bytes) || (r.bytes as number) <= 0) {
    throw bad("bytes must be a positive integer");
  }

  const region: ImportRegion = {
    name: r.name,
    label: r.label.trim(),
    source: r.source,
    bbox: bbox as Bbox,
    center,
    minzoom: r.minzoom,
    maxzoom: r.maxzoom,
    build: r.build,
    bytes: r.bytes as number,
  };
  if (r.polygon !== undefined && r.polygon !== null) {
    const p = r.polygon as Record<string, unknown>;
    if (
      typeof p !== "object" ||
      (p.type !== "Polygon" && p.type !== "MultiPolygon") ||
      !Array.isArray(p.coordinates)
    ) {
      throw bad("polygon must be a GeoJSON Polygon or MultiPolygon");
    }
    region.polygon = { type: p.type, coordinates: p.coordinates } as Polygon;
  }
  return region;
}
