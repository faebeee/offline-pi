import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { gzipSync } from 'node:zlib';
import express, { type NextFunction, type Request, type Response } from 'express';
import type { Server } from 'node:http';

const dir = mkdtempSync(join(tmpdir(), 'maps-files-'));
process.env.MAPS_PATH = join(dir, 'maps');
process.env.MAPS_ASSETS_PATH = join(dir, 'assets');
/* eslint-disable @typescript-eslint/no-require-imports */
const { MapsFilesController } = require('./maps-files.controller') as typeof import('./maps-files.controller');
const { ArchiveService } = require('../infrastructure/archive.service') as typeof import('../infrastructure/archive.service');
const { RegistryService } = require('../infrastructure/registry.service') as typeof import('../infrastructure/registry.service');
const { StyleService, publicBase } = require('../application/style.service') as typeof import('../application/style.service');
/* eslint-enable @typescript-eslint/no-require-imports */

const TILE = Buffer.from('a vector tile, honestly');

function varints(values: number[]): Buffer {
  const out: number[] = [];
  for (let v of values) {
    while (v >= 0x80) {
      out.push((v & 0x7f) | 0x80);
      v = Math.floor(v / 128);
    }
    out.push(v);
  }
  return Buffer.from(out);
}

/** A PMTiles v3 archive with one gzip-compressed vector tile at 0/0/0. */
function pmtiles(): Buffer {
  const tile = gzipSync(TILE);
  // root directory: 1 entry; tile id 0, run length 1, its length, offset 0 (+1)
  const root = varints([1, 0, 1, tile.length, 1]);
  const meta = Buffer.from('{}');
  const h = Buffer.alloc(127);
  h.write('PMTiles', 0, 'latin1');
  h[7] = 3;
  const u64 = (pos: number, v: number) => h.writeBigUInt64LE(BigInt(v), pos);
  u64(8, 127);
  u64(16, root.length);
  u64(24, 127 + root.length);
  u64(32, meta.length);
  u64(40, 0);
  u64(48, 0);
  u64(56, 127 + root.length + meta.length);
  u64(64, tile.length);
  u64(72, 1);
  u64(80, 1);
  u64(88, 1);
  h[96] = 1; // clustered
  h[97] = 1; // internal compression: none
  h[98] = 2; // tile compression: gzip
  h[99] = 1; // mvt
  h[100] = 0;
  h[101] = 0;
  h.writeInt32LE(-1800000000, 102);
  h.writeInt32LE(-850000000, 106);
  h.writeInt32LE(1800000000, 110);
  h.writeInt32LE(850000000, 114);
  return Buffer.concat([h, root, meta, tile]);
}

let server: Server;
let base: string;
let archiveBytes: Buffer;

before(async () => {
  archiveBytes = pmtiles();
  mkdirSync(join(dir, 'maps', 'regions'), { recursive: true });
  writeFileSync(join(dir, 'maps', 'regions', 'tiny.pmtiles'), archiveBytes);
  writeFileSync(
    join(dir, 'maps', 'regions.json'),
    JSON.stringify({ regions: [{ name: 'tiny', label: 'Tiny', source: 'geofabrik', bbox: [-1, -1, 1, 1], center: [0, 0], minzoom: 0, maxzoom: 0, build: '20260101', bytes: archiveBytes.length, addedAt: '2026-01-01T00:00:00.000Z' }] }),
  );
  mkdirSync(join(dir, 'assets', 'fonts', 'Noto Sans Regular'), { recursive: true });
  writeFileSync(join(dir, 'assets', 'fonts', 'Noto Sans Regular', '0-255.pbf'), 'glyphs');

  const registry = new RegistryService();
  const ctl = new MapsFilesController(new ArchiveService(registry), new StyleService(registry));
  const app = express();
  const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res)
      .then((body) => {
        if (body !== undefined && !res.headersSent) res.json(body);
      })
      .catch((err: { status?: number; message: string; getStatus?: () => number }) => {
        if (res.headersSent) return next(err);
        res.status(err.getStatus?.() ?? 500).json({ message: err.message });
      });
  app.get('/svc/maps/tiles/:region/:z/:x/:file', wrap((req, res) => ctl.tile(String(req.params.region), String(req.params.z), String(req.params.x), String(req.params.file), req, res)));
  app.get('/svc/maps/pmtiles/:file', wrap((req, res) => ctl.archive(String(req.params.file), res)));
  app.get('/svc/maps/fonts/:fontstack/:range', wrap((req, res) => ctl.glyphs(String(req.params.fontstack), String(req.params.range), res)));
  app.get('/svc/maps/api/styles/:file', wrap((req) => ctl.style(String(req.params.file), req.query.theme as string | undefined, req.headers.host, req)));
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/svc/maps`;
});

after(() => server.close());

test('a .pmtiles archive answers range requests, with the caching headers', async () => {
  const whole = await fetch(`${base}/pmtiles/tiny.pmtiles`);
  assert.equal(whole.status, 200);
  assert.equal(whole.headers.get('accept-ranges'), 'bytes');
  assert.equal(whole.headers.get('content-type'), 'application/vnd.pmtiles');
  assert.equal(whole.headers.get('cache-control'), 'public, max-age=604800, immutable');
  assert.deepEqual(Buffer.from(await whole.arrayBuffer()), archiveBytes);

  const part = await fetch(`${base}/pmtiles/tiny.pmtiles`, { headers: { Range: 'bytes=0-6' } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), `bytes 0-6/${archiveBytes.length}`);
  assert.equal(Buffer.from(await part.arrayBuffer()).toString('latin1'), 'PMTiles');

  const tail = await fetch(`${base}/pmtiles/tiny.pmtiles`, { headers: { Range: `bytes=${archiveBytes.length - 4}-` } });
  assert.equal(tail.status, 206);
  assert.deepEqual(Buffer.from(await tail.arrayBuffer()), archiveBytes.subarray(-4));

  assert.equal((await fetch(`${base}/pmtiles/tiny.pmtiles`, { headers: { Range: `bytes=${archiveBytes.length + 10}-` } })).status, 416);
  assert.equal((await fetch(`${base}/pmtiles/missing.pmtiles`)).status, 404);
  assert.equal((await fetch(`${base}/pmtiles/..%2Fregions.json`)).status, 404);
});

test('tiles: stored gzip passes through, unpacked for clients without gzip; absent tiles are 204', async () => {
  const raw = await fetch(`${base}/tiles/tiny/0/0/0.mvt`, { headers: { 'Accept-Encoding': 'identity' } });
  assert.equal(raw.status, 200);
  assert.equal(raw.headers.get('content-encoding'), null);
  assert.equal(raw.headers.get('cache-control'), 'public, max-age=604800, immutable');
  assert.equal(raw.headers.get('content-type'), 'application/vnd.mapbox-vector-tile');
  assert.equal(Buffer.from(await raw.arrayBuffer()).toString(), TILE.toString());
  // fetch takes gzip and unpacks it itself
  const gz = await fetch(`${base}/tiles/tiny/0/0/0.mvt`);
  assert.equal(gz.headers.get('content-encoding'), 'gzip');
  assert.equal(Buffer.from(await gz.arrayBuffer()).toString(), TILE.toString());
  assert.equal((await fetch(`${base}/tiles/tiny/1/0/0.mvt`)).status, 204);
  assert.equal((await fetch(`${base}/tiles/nope/0/0/0.mvt`)).status, 404);
  assert.equal((await fetch(`${base}/tiles/tiny/a/0/0.mvt`)).status, 400);
});

test('fonts: the first stack of a fallback list that exists', async () => {
  const res = await fetch(`${base}/fonts/${encodeURIComponent('Missing,Noto Sans Regular')}/0-255.pbf`);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'glyphs');
  assert.equal((await fetch(`${base}/fonts/${encodeURIComponent('../..')}/0-255.pbf`)).status, 404);
});

test('styles point at /svc/maps/ on the host and scheme the browser used', async () => {
  assert.equal(publicBase(false, 'pi.local:8080'), 'http://pi.local:8080/svc/maps');
  assert.equal(publicBase(true, '192.168.4.1:8080'), 'https://192.168.4.1:8080/svc/maps');
  assert.equal(publicBase(true, '[fe80::1]:8080'), 'https://[fe80::1]:8080/svc/maps');
  assert.throws(() => publicBase(false, 'evil.com/"><x'), /Host/);
  assert.throws(() => publicBase(false, undefined), /Host/);

  const styles = new StyleService(new RegistryService());
  const https = (await styles.style('_all', 'dark', true, 'outpost.local:8080')) as { glyphs: string; sprite: string; sources: Record<string, { tiles: string[] }> };
  assert.equal(https.glyphs, 'https://outpost.local:8080/svc/maps/fonts/{fontstack}/{range}.pbf');
  assert.equal(https.sprite, 'https://outpost.local:8080/svc/maps/sprites/dark');
  assert.deepEqual(https.sources['pm-tiny'].tiles, ['https://outpost.local:8080/svc/maps/tiles/tiny/{z}/{x}/{y}.mvt']);
  const http = (await styles.style('tiny', 'light', false, 'outpost.local:8080')) as { sources: { protomaps: { tiles: string[] } } };
  assert.deepEqual(http.sources.protomaps.tiles, ['http://outpost.local:8080/svc/maps/tiles/tiny/{z}/{x}/{y}.mvt']);
  await assert.rejects(styles.style('tiny', 'neon', false, 'x'), /unknown theme/);
  await assert.rejects(styles.style('nope', 'light', false, 'x'), /unknown region/);

  // the container's URL for it still answers (over the test's plain HTTP)
  const res = await fetch(`${base}/api/styles/_all.json?theme=light`);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { glyphs: string };
  assert.match(body.glyphs, /^http:\/\/127\.0\.0\.1:\d+\/svc\/maps\/fonts\//);
});
