import { getMapsStyleUrl, type GeoPolygon, type Job, type MapsStyleTheme, type Region } from "@outpost/api-client";

/** [minLon, minLat, maxLon, maxLat]; the API types it as number[]. */
export type Bbox = [minLon: number, minLat: number, maxLon: number, maxLat: number];

export const toBbox = (b: number[]): Bbox => [b[0] ?? 0, b[1] ?? 0, b[2] ?? 0, b[3] ?? 0];

/** done, failed, cancelled or paused: no more updates will come. */
export function isJobFinished(job: Job): boolean {
  return job.state === "done" || job.state === "failed" || job.state === "cancelled" || job.state === "paused";
}

/** "20250105" as "2025-01-05". */
export function formatBuild(build: string): string {
  if (!/^\d{8}$/.test(build)) return build;
  return `${build.slice(0, 4)}-${build.slice(4, 6)}-${build.slice(6, 8)}`;
}

/** Style rendering every downloaded region at once (absolute: MapLibre fetches it). */
export function allStyleUrl(theme: MapsStyleTheme): string {
  return new URL(getMapsStyleUrl("_all", { theme }), location.origin).href;
}

/** A region's archive, for exporting it (core's passthrough to the maps container). */
export function pmtilesUrl(name: string): string {
  return `/svc/maps/pmtiles/${encodeURIComponent(name)}.pmtiles`;
}

/** Smallest box containing every region, for framing the map on first load. */
export function unionBbox(regions: Region[]): Bbox | undefined {
  const [first, ...rest] = regions;
  if (!first) return undefined;
  return rest.reduce<Bbox>(
    (acc, r) => [
      Math.min(acc[0], r.bbox[0] ?? acc[0]),
      Math.min(acc[1], r.bbox[1] ?? acc[1]),
      Math.max(acc[2], r.bbox[2] ?? acc[2]),
      Math.max(acc[3], r.bbox[3] ?? acc[3]),
    ],
    toBbox(first.bbox),
  );
}

/**
 * Identity of the region set, so effects re-run when a region is added,
 * removed or rebuilt, but not on every refresh that returns the same list.
 */
export function regionsKey(regions: Region[]): string {
  return regions.map((r) => `${r.name}@${r.build}`).join(",");
}

/** Bounding box of a preview polygon, for framing the map on it. */
export function polygonBounds(polygon: GeoPolygon): Bbox | undefined {
  let minLon = 180;
  let minLat = 90;
  let maxLon = -180;
  let maxLat = -90;
  const visit = (node: unknown): void => {
    if (!Array.isArray(node)) return;
    if (typeof node[0] === "number" && typeof node[1] === "number") {
      const [lon, lat] = node as [number, number];
      minLon = Math.min(minLon, lon);
      minLat = Math.min(minLat, lat);
      maxLon = Math.max(maxLon, lon);
      maxLat = Math.max(maxLat, lat);
      return;
    }
    for (const child of node) visit(child);
  };
  visit(polygon.coordinates);
  return maxLon > minLon ? [minLon, minLat, maxLon, maxLat] : undefined;
}

const EARTH_M = 6_371_008.8;
const rad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in metres between two [lon, lat] points (haversine). */
export function metres(a: readonly [number, number], b: readonly [number, number]): number {
  const dLat = rad(b[1] - a[1]);
  const dLon = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial bearing in degrees (0 = north, clockwise) from A to B, both [lon, lat]. */
export function bearingTo(a: readonly [number, number], b: readonly [number, number]): number {
  const y = Math.sin(rad(b[0] - a[0])) * Math.cos(rad(b[1]));
  const x = Math.cos(rad(a[1])) * Math.sin(rad(b[1])) - Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(rad(b[0] - a[0]));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** The length of a line through POINTS ([lon, lat]), in metres. */
export function pathMetres(points: readonly (readonly [number, number])[]): number {
  let m = 0;
  for (let i = 1; i < points.length; i++) m += metres(points[i - 1]!, points[i]!);
  return m;
}
