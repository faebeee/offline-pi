import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { Bbox, Polygon } from '../domain/maps.model';

type Ring = number[][];

/** Perpendicular distance from p to the segment a-b, in degrees. */
function segmentDistance(p: number[], a: number[], b: number[]): number {
  const [px, py] = p;
  const [ax, ay] = a;
  const [bx, by] = b;
  const dx = bx - ax;
  const dy = by - ay;
  if (dx === 0 && dy === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Ramer-Douglas-Peucker, iterative so very long rings don't overflow the stack. */
function simplifyRing(ring: Ring, tolerance: number): Ring {
  if (ring.length <= 4) return ring;
  const keep = new Uint8Array(ring.length);
  keep[0] = 1;
  keep[ring.length - 1] = 1;
  const stack: [number, number][] = [[0, ring.length - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    let maxDist = 0;
    let index = -1;
    for (let i = start + 1; i < end; i++) {
      const dist = segmentDistance(ring[i], ring[start], ring[end]);
      if (dist > maxDist) {
        maxDist = dist;
        index = i;
      }
    }
    if (index !== -1 && maxDist > tolerance) {
      keep[index] = 1;
      stack.push([start, index], [index, end]);
    }
  }
  const out = ring.filter((_, i) => keep[i] === 1);
  // a ring needs at least 4 positions (first == last) to stay valid
  return out.length >= 4 ? out : ring;
}

/**
 * Shrinks a boundary to something cheap to ship to the browser. The outline
 * is only a guide: tile coverage always reaches a little past it.
 */
export function simplifyPolygon(polygon: Polygon, tolerance = 0.002): Polygon {
  if (polygon.type === 'Polygon') return { type: 'Polygon', coordinates: polygon.coordinates.map((r) => simplifyRing(r, tolerance)) };
  return { type: 'MultiPolygon', coordinates: polygon.coordinates.map((poly) => poly.map((r) => simplifyRing(r, tolerance))) };
}

/** Number of positions in a polygon. */
export function pointCount(polygon: Polygon): number {
  let n = 0;
  if (polygon.type === 'Polygon') for (const r of polygon.coordinates) n += r.length;
  else for (const p of polygon.coordinates) for (const r of p) n += r.length;
  return n;
}

/** Above this many positions, simplifying runs in a worker thread: a country from Nominatim can have 100 000 and more. */
const WORKER_THRESHOLD = 20_000;
const WORKER_FILE = join(__dirname, 'geometry.worker.js');

/** simplifyPolygon, off core's event loop when the polygon is big. */
export function simplifyPolygonAsync(polygon: Polygon, tolerance = 0.002): Promise<Polygon> {
  if (pointCount(polygon) < WORKER_THRESHOLD || !existsSync(WORKER_FILE)) return Promise.resolve(simplifyPolygon(polygon, tolerance));
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER_FILE, { workerData: { polygon, tolerance } });
    worker.once('message', (out: Polygon) => {
      resolve(out);
      void worker.terminate();
    });
    worker.once('error', reject);
    worker.once('exit', (code) => {
      if (code !== 0) reject(new Error(`geometry worker stopped with code ${code}`));
    });
  });
}

export function bboxOf(geometry: Polygon): Bbox {
  let minLon = 180;
  let minLat = 90;
  let maxLon = -180;
  let maxLat = -90;
  const visit = (node: unknown): void => {
    if (!Array.isArray(node)) return;
    if (typeof node[0] === 'number' && typeof node[1] === 'number') {
      const [lon, lat] = node as [number, number];
      if (lon < minLon) minLon = lon;
      if (lat < minLat) minLat = lat;
      if (lon > maxLon) maxLon = lon;
      if (lat > maxLat) maxLat = lat;
      return;
    }
    for (const child of node) visit(child);
  };
  visit(geometry.coordinates);
  return [minLon, minLat, maxLon, maxLat];
}

/** Rough degree span, to warn about accidentally huge boundaries. */
export function bboxSpan(bbox: Bbox): string {
  return `${(bbox[2] - bbox[0]).toFixed(2)}° × ${(bbox[3] - bbox[1]).toFixed(2)}°`;
}
