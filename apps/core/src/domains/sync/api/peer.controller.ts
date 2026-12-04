import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Param, Post, Query, Req, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { isLocalPeer } from '../../../platform/auth/auth.service';
import { NoCsrf } from '../../../platform/http/security.guard';
import { AutoSyncService } from '../application/auto-sync.service';
import { PairingService, type PairAnswer, type PairHello } from '../application/pairing.service';
import { PeerGuard } from '../application/peer-guard.service';
import { SenderService } from '../application/sender.service';
import type { BoardChanges } from '../../board/infrastructure/board.store';
import type { MissionChanges } from '../../missions/infrastructure/missions.store';
import type { NoteChanges } from '../../notes/infrastructure/notes.store';
import type { BookWire, FileEntryWire, Offered, PoiChangesWire, RegionWire, SuppliesSnapshot } from '../domain/wire';
import { peerProof } from '../infrastructure/peer-auth';
import { PeersStore } from '../infrastructure/peers.store';
import { Staging } from '../infrastructure/staging';

/**
 * What another outpost calls. authMiddleware lets /api/sync/peer/* and
 * /api/sync/pair through without a login, so every route here checks the
 * caller itself: the pairing proof (pair), the request signature
 * (PeerGuard.verify), a signed link (blob) or loopback plus a token
 * (staged). A peer only ever gets what this device's profile for it marks
 * "send" (SenderService). Not in the web app's API (excluded from OpenAPI).
 */
@ApiExcludeController()
// other outposts send no CSRF header: every route here checks the caller itself
@NoCsrf()
@Controller('api/sync')
export class PeerController {
  constructor(
    private readonly guard: PeerGuard,
    private readonly sender: SenderService,
    private readonly pairing: PairingService,
    private readonly autoSync: AutoSyncService,
    private readonly staging: Staging,
    private readonly peers: PeersStore,
  ) {}

  private offeredTo(req: Request): Offered {
    const peer = this.guard.verify(req);
    return this.sender.offered(peer.profile);
  }

  /** Public: the other device pairs with the code shown here. */
  @Post('pair')
  @HttpCode(200)
  pair(@Body() body: unknown, @Req() req: Request): Promise<PairAnswer> {
    return this.pairing.answer(body as PairHello, req.socket.remoteAddress);
  }

  /** What this device shares with the caller; also tells it the caller is in reach (automatic sync). */
  @Get('peer/hello')
  async hello(@Req() req: Request, @Query('port') port?: string): Promise<Offered> {
    const peer = this.guard.verify(req);
    await this.autoSync.heard(peer, req.socket.remoteAddress, Number(port));
    return this.sender.offered(peer.profile);
  }

  /**
   * Proves this device holds the pairing secret and answers on the address
   * the caller reached (discovery: before the caller follows a new address
   * for this device). Unlike hello it never notes where the request came
   * from: the caller sends it to an address anyone may have announced, and
   * whoever sits there could pass it on to make this device store theirs.
   */
  @Get('peer/proof')
  proof(@Req() req: Request, @Query('challenge') challenge?: string): { proof: string } {
    const peer = this.guard.verify(req);
    if (typeof challenge !== 'string' || !/^[0-9a-f]{64}$/.test(challenge)) throw new BadRequestException('A challenge is 64 hex digits.');
    return { proof: peerProof(this.peers.secret(peer), challenge, req.socket.localAddress ?? '') };
  }

  @Get('peer/board')
  board(@Req() req: Request, @Query('since') since?: string): BoardChanges {
    return this.sender.boardChanges(this.offeredTo(req), Number(since) || 0);
  }

  @Get('peer/notes')
  notes(@Req() req: Request, @Query('since') since?: string): NoteChanges {
    return this.sender.notesChanges(this.offeredTo(req), Number(since) || 0);
  }

  @Get('peer/missions')
  missions(@Req() req: Request, @Query('since') since?: string): MissionChanges {
    return this.sender.missionsChanges(this.offeredTo(req), Number(since) || 0);
  }

  @Get('peer/supplies')
  supplies(@Req() req: Request): SuppliesSnapshot {
    return this.sender.supplySnapshot(this.offeredTo(req));
  }

  @Get('peer/files')
  files(@Req() req: Request): Promise<FileEntryWire[]> {
    return this.sender.files(this.offeredTo(req));
  }

  @Get('peer/file')
  async file(@Req() req: Request, @Res() res: Response, @Query('path') path?: string): Promise<void> {
    const { stream, size } = await this.sender.openFile(this.offeredTo(req), String(path ?? ''));
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(size));
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  }

  @Get('peer/regions')
  regions(@Req() req: Request): Promise<RegionWire[]> {
    return this.sender.regions(this.offeredTo(req));
  }

  @Get('peer/pois')
  pois(@Req() req: Request, @Query('since') since?: string): Promise<PoiChangesWire> {
    return this.sender.poiChanges(this.offeredTo(req), Number(since) || 0);
  }

  @Get('peer/books')
  books(@Req() req: Request): Promise<BookWire[]> {
    return this.sender.books(this.offeredTo(req));
  }

  /** A region or book for the other device's container: a signed link, with ranges. */
  @Get('peer/blob/:kind/:name')
  async blob(@Param('kind') kind: string, @Param('name') name: string, @Query() query: Record<string, unknown>, @Res() res: Response): Promise<void> {
    if (kind !== 'maps' && kind !== 'library') throw new NotFoundException();
    const peer = this.guard.verifyBlob(kind, name, query);
    const offered = this.sender.offered(peer.profile);
    const path = kind === 'maps' ? await this.sender.regionPath(offered, name) : await this.sender.bookPath(offered, name);
    res.sendFile(path, { dotfiles: 'allow', acceptRanges: true, cacheControl: false });
  }

  /** A file of an imported bundle, for this device's own containers (loopback only). */
  @Get('peer/staged/:token')
  staged(@Param('token') token: string, @Req() req: Request, @Res() res: Response): void {
    if (!isLocalPeer(req.socket.remoteAddress)) throw new ForbiddenException();
    const path = this.staging.path(token);
    if (!path) throw new NotFoundException('Unknown or expired link.');
    res.sendFile(path, { dotfiles: 'allow', acceptRanges: true, cacheControl: false });
  }

  /** The other device finished a sync with this one: fetch from it in turn, if automatic sync is on here. */
  @Post('peer/pull-request')
  @HttpCode(200)
  pullRequest(@Req() req: Request, @Query('port') port?: string): Promise<{ started: boolean; message: string }> {
    const peer = this.guard.verify(req);
    return this.autoSync.pullRequest(peer, req.socket.remoteAddress, Number(port));
  }
}
