import { parentPort, workerData } from 'node:worker_threads';
import type { Polygon } from '../domain/maps.model';
import { simplifyPolygon } from './geometry';

// A worker thread for simplifyPolygonAsync (geometry.ts): one big polygon in, the simplified one out.
const { polygon, tolerance } = workerData as { polygon: Polygon; tolerance: number };
parentPort?.postMessage(simplifyPolygon(polygon, tolerance));
