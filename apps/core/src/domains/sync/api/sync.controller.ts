import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Query, Req } from '@nestjs/common';
import { ActivityStore } from '../../../platform/activity/activity.store';
import type { Request } from 'express';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../platform/auth/current-user.decorator';
import type { SessionUser } from '../../../platform/auth/auth.service';
import { assertControl } from '../../../platform/http/control-guard';
import { AutoSyncService } from '../application/auto-sync.service';
import { DiscoveryService } from '../application/discovery.service';
import { PairingService } from '../application/pairing.service';
import { RunService } from '../application/run.service';
import { SyncService } from '../application/sync.service';
import {
  AddPeerRequest,
  ExportRequest,
  ImportRequest,
  LocalItems,
  NearbyList,
  PairCode,
  PeerView,
  RenameInstanceRequest,
  RunRequest,
  RunState,
  SetAutoRequest,
  SyncInstance,
  SyncPreview,
  SyncStatus,
  UpdateProfileRequest,
} from '../domain/sync.dto';

/**
 * Domain "sync": sharing board posts, supplies, files, maps and books with
 * another outpost, over the network (paired devices) or as a bundle on a
 * USB drive. Admins only (module "admin": true); every change also needs
 * the CSRF header. The other instance talks to /api/sync/peer/*
 * (PeerController), never to these routes.
 */
@ApiTags('sync')
@Controller('api/sync')
export class SyncController {
  constructor(
    private readonly sync: SyncService,
    private readonly pairing: PairingService,
    private readonly runs: RunService,
    private readonly autoSync: AutoSyncService,
    private readonly discovery: DiscoveryService,
    private readonly activity: ActivityStore,
  ) {}

  /** This device, the paired ones, the running (or last) sync and an open pairing code. */
  @Get('status')
  status(): SyncStatus {
    return this.sync.status();
  }

  /** Other outposts heard on the local network (discovery), to pair with. */
  @Get('nearby')
  nearby(): NearbyList {
    return { discovery: this.discovery.status(), outposts: this.discovery.nearby() };
  }

  /** What this device could share: board kinds, Files folders, map regions, books. */
  @Get('local')
  local(): Promise<LocalItems> {
    return this.sync.local();
  }

  /** The name other devices see. */
  @Put('instance')
  async rename(
    @Body() body: RenameInstanceRequest,
    @Headers('x-pi-monitor') pm: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
    @Req() req: Request,
  ): Promise<SyncInstance> {
    assertControl(pm, user);
    const r = await this.sync.rename(body.name);
    this.activity.record(req, 'sync.rename', body.name);
    return r;
  }

  /** A pairing code (10 minutes, one use) to type on the other device. */
  @Post('pair/code')
  newCode(@Headers('x-pi-monitor') pm: string | undefined, @CurrentUser() user: SessionUser | undefined): PairCode {
    assertControl(pm, user);
    return this.pairing.newCode();
  }

  /** Close the open pairing code. */
  @Delete('pair/code')
  @HttpCode(204)
  cancelCode(@Headers('x-pi-monitor') pm: string | undefined, @CurrentUser() user: SessionUser | undefined): void {
    assertControl(pm, user);
    this.pairing.cancelCode();
  }

  /** Pair with another device: its address and the code it shows. */
  @Post('peers')
  async addPeer(
    @Body() body: AddPeerRequest,
    @Headers('x-pi-monitor') pm: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
    @Req() req: Request,
  ): Promise<PeerView> {
    assertControl(pm, user);
    const peer = await this.pairing.pair(body.url, body.code);
    this.activity.record(req, 'sync.pair', `${peer.name} (${peer.url})`);
    return peer;
  }

  /** What is shared with a paired device. */
  @Put('peers/:id/profile')
  updateProfile(
    @Param('id') id: string,
    @Body() body: UpdateProfileRequest,
    @Headers('x-pi-monitor') pm: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
  ): Promise<PeerView> {
    assertControl(pm, user);
    return this.sync.updateProfile(id, body.profile);
  }

  /** Automatic sync with a paired device: whenever the two see each other (off: only by hand). */
  @Put('peers/:id/auto')
  async setAuto(
    @Param('id') id: string,
    @Body() body: SetAutoRequest,
    @Headers('x-pi-monitor') pm: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
  ): Promise<PeerView> {
    assertControl(pm, user);
    const peer = await this.autoSync.setAuto(id, body.auto);
    return this.sync.view(peer);
  }

  /** Unpair (this side only; the other device keeps its entry until it unpairs too). */
  @Delete('peers/:id')
  @HttpCode(204)
  async removePeer(
    @Param('id') id: string,
    @Headers('x-pi-monitor') pm: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
    @Req() req: Request,
  ): Promise<void> {
    assertControl(pm, user);
    const name = await this.sync.removePeer(id);
    this.activity.record(req, 'sync.unpair', name);
  }

  /** What a sync with that device would bring here now. */
  @Get('peers/:id/preview')
  preview(@Param('id') id: string): Promise<SyncPreview> {
    return this.runs.previewPeer(id);
  }

  /** Sync now: fetch from the device, then ask it to fetch from here. */
  @Post('peers/:id/run')
  run(@Param('id') id: string, @Body() body: RunRequest, @Headers('x-pi-monitor') pm: string | undefined, @CurrentUser() user: SessionUser | undefined): RunState {
    assertControl(pm, user);
    return this.runs.startPeer(id, body.skip ?? []);
  }

  /** What importing a bundle would bring. */
  @Get('import/preview')
  importPreview(@Query('path') path: string): Promise<SyncPreview> {
    return this.runs.previewBundle(String(path ?? ''));
  }

  /** Import a bundle (from Files or a folder on the Pi). */
  @Post('import')
  importBundle(
    @Body() body: ImportRequest,
    @Headers('x-pi-monitor') pm: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
    @Req() req: Request,
  ): RunState {
    assertControl(pm, user);
    const state = this.runs.startImport(body.path, body.skip ?? []);
    this.activity.record(req, 'sync.import', body.path);
    return state;
  }

  /** Export a bundle into Files (Sync/...), for a paired device or with chosen datasets. */
  @Post('export')
  exportBundle(@Body() body: ExportRequest, @Headers('x-pi-monitor') pm: string | undefined, @CurrentUser() user: SessionUser | undefined): RunState {
    assertControl(pm, user);
    return this.runs.startExport(body);
  }

  /** Stop the running sync after its current step. */
  @Post('run/cancel')
  @HttpCode(204)
  cancel(@Headers('x-pi-monitor') pm: string | undefined, @CurrentUser() user: SessionUser | undefined): void {
    assertControl(pm, user);
    this.runs.cancel();
  }
}
