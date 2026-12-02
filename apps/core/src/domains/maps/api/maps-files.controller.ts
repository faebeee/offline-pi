import { All, BadRequestException, Controller, Get, Headers, HttpException, NotFoundException, Param, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { createReadStream } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { StyleService } from '../application/style.service';
import { NAME_PATTERN } from '../domain/maps.model';
import { ArchiveService } from '../infrastructure/archive.service';
import { safeJoin, statFile } from '../infrastructure/files';
import { IMMUTABLE, MAPS_PATHS } from '../infrastructure/paths';
import { MapsInstalledGuard } from './maps-installed.guard';

const TILE_EXT = /\.(mvt|pbf|png|jpg|webp|avif)$/;
const GLYPH_RANGE = /^\d+-\d+\.pbf$/;

/**
 * /svc/maps/: the files a map is drawn from, with the URLs the maps
 * container had behind core's passthrough (styles saved in browsers and
 * other outposts use them): tiles, .pmtiles archives (range requests),
 * fonts, sprites and the styles. Read only (GET and HEAD), behind the login
 * like all of /svc/ (auth.middleware.ts). The passthrough hands these
 * requests on to this controller (ModulesService.servedByCore).
 * Not part of the API document: the web app's client doesn't call them.
 */
@ApiExcludeController()
@Controller('svc/maps')
@UseGuards(MapsInstalledGuard)
export class MapsFilesController {
  constructor(
    private readonly archives: ArchiveService,
    private readonly styles: StyleService,
  ) {}

  @Get('tiles/:region/:z/:x/:file')
  async tile(@Param('region') region: string, @Param('z') z: string, @Param('x') x: string, @Param('file') file: string, @Req() req: Request, @Res() res: Response): Promise<void> {
    if (!TILE_EXT.test(file)) throw new NotFoundException('unknown tile format');
    const coords = [z, x, file.replace(TILE_EXT, '')].map((v) => (/^\d{1,8}$/.test(v) ? Number(v) : NaN));
    if (!coords.every(Number.isInteger)) throw new BadRequestException('bad tile coordinates');
    if (!NAME_PATTERN.test(region)) throw new NotFoundException(`unknown region "${region}"`);
    let archive;
    try {
      archive = await this.archives.get(region);
    } catch {
      throw new NotFoundException(`unknown region "${region}"`);
    }
    const tile = await this.archives.readTile(region, coords[0], coords[1], coords[2]);
    res.setHeader('Content-Type', archive.contentType);
    res.setHeader('Cache-Control', IMMUTABLE);
    // an empty 204 for absent tiles: MapLibre takes it as "nothing here", not an error
    if (!tile) {
      res.status(204).end();
      return;
    }
    const body = Buffer.from(tile);
    // stored compressed, normally sent as is; clients that don't take the
    // encoding (curl, QGIS) get gzip tiles unpacked
    const accepts = req.headers['accept-encoding'];
    if (archive.tileEncoding && !(typeof accepts === 'string' && accepts.includes(archive.tileEncoding)) && archive.tileEncoding === 'gzip') {
      res.end(gunzipSync(body));
      return;
    }
    if (archive.tileEncoding) res.setHeader('Content-Encoding', archive.tileEncoding);
    res.end(body);
  }

  /** A region's archive, with range requests (pmtiles clients, QGIS, the export button). */
  @Get('pmtiles/:file')
  async archive(@Param('file') fileParam: string, @Res() res: Response): Promise<void> {
    const name = fileParam.endsWith('.pmtiles') ? fileParam.slice(0, -'.pmtiles'.length) : '';
    if (!NAME_PATTERN.test(name)) throw new NotFoundException('not a pmtiles archive');
    const file = safeJoin(MAPS_PATHS.regionsDir, `${name}.pmtiles`);
    const stat = file ? await statFile(file) : undefined;
    if (!file || !stat) throw new NotFoundException(`unknown region "${name}"`);
    await new Promise<void>((resolve, reject) => {
      res.sendFile(
        file,
        { acceptRanges: true, cacheControl: false, lastModified: true, headers: { 'Content-Type': 'application/vnd.pmtiles', 'Cache-Control': IMMUTABLE } },
        (err?: Error & { status?: number }) => {
          if (!err || res.headersSent) return resolve();
          if (err.status === 416) {
            // a range past the end
            res.status(416).setHeader('Content-Range', `bytes */${stat.size}`);
            res.end();
            return resolve();
          }
          reject(err.status === 404 ? new NotFoundException(`unknown region "${name}"`) : err);
        },
      );
    });
  }

  @Get('fonts/:fontstack/:range')
  async glyphs(@Param('fontstack') fontstack: string, @Param('range') range: string, @Res() res: Response): Promise<void> {
    if (!GLYPH_RANGE.test(range)) throw new NotFoundException('bad glyph range');
    // MapLibre sends fallbacks separated by commas: the first stack there is
    for (const stack of fontstack.split(',')) {
      const file = safeJoin(MAPS_PATHS.fonts, stack.trim(), range);
      const stat = file ? await statFile(file) : undefined;
      if (!file || !stat) continue;
      sendStream(res, file, 'application/x-protobuf', stat.size);
      return;
    }
    throw new NotFoundException('glyph range not found');
  }

  @Get('sprites/*file')
  async sprite(@Param('file') segments: string[] | string, @Res() res: Response): Promise<void> {
    const name = (Array.isArray(segments) ? segments : [segments]).join('/');
    const file = safeJoin(MAPS_PATHS.sprites, name);
    const stat = file ? await statFile(file) : undefined;
    if (!file || !stat) throw new NotFoundException('sprite not found');
    sendStream(res, file, name.endsWith('.png') ? 'image/png' : 'application/json', stat.size);
  }

  /** A style ("_all.json": every region), as the container served it at /svc/maps/api/styles/. */
  @Get('api/styles/:file')
  style(@Param('file') file: string, @Query('theme') theme: string | undefined, @Headers('host') host: string | undefined, @Req() req: Request): Promise<Record<string, unknown>> {
    if (!file.endsWith('.json')) throw new NotFoundException('styles are served as .json');
    return this.styles.style(file.slice(0, -'.json'.length), theme ?? 'light', req.secure, host);
  }

  /** Anything else: 404, and 405 for a change (the passthrough's rule: changes go through /api/). */
  @All('*rest')
  other(@Req() req: Request, @Res() res: Response): void {
    if (req.method === 'GET' || req.method === 'HEAD') throw new NotFoundException('Not found.');
    res.setHeader('Allow', 'GET, HEAD');
    throw new HttpException('Read only: changes go through /api/.', 405);
  }
}

function sendStream(res: Response, file: string, type: string, size: number): void {
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Length', String(size));
  res.setHeader('Cache-Control', IMMUTABLE);
  if (res.req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = createReadStream(file);
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}
