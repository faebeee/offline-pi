import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseIntPipe, Patch, Post, Put, Req } from '@nestjs/common';
import { ActivityStore } from '../../../platform/activity/activity.store';
import { JournalStore } from '../../../platform/journal/journal.store';
import type { Request } from 'express';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../platform/auth/current-user.decorator';
import type { SessionUser } from '../../../platform/auth/auth.service';
import { assertControl, assertCsrf } from '../../../platform/http/control-guard';
import {
  AdjustItemRequest,
  CreateItemRequest,
  PeerStock,
  SuppliesSettings,
  SuppliesStatus,
  SupplyItem,
  UpdateItemRequest,
  UpdateSettingsRequest,
} from '../domain/supplies.dto';
import { PeerStockStore } from '../infrastructure/peer-stock.store';
import { SuppliesStore } from '../infrastructure/supplies.store';

/** "12 l" (what is left), for the log. */
const amount = (i: SupplyItem) => `${i.quantity}${i.unit ? ` ${i.unit}` : ''}`;
const tone = (i: SupplyItem) => (i.expired ? 'crit' : i.expiring || i.low ? 'cau' : 'info') as 'crit' | 'cau' | 'info';

/**
 * Domain "supplies": the household's emergency stock (what, how much,
 * where, until when), kept by core itself (CORE_DATA_DIR/supplies.json). Anyone on the
 * network may add and change items; deleting one is a control action
 * (admin only).
 */
@ApiTags('supplies')
@Controller('api/supplies')
export class SuppliesController {
  constructor(
    private readonly supplies: SuppliesStore,
    private readonly peerStock: PeerStockStore,
    private readonly activity: ActivityStore,
    private readonly journal: JournalStore,
  ) {}

  /** The stock of paired instances, as of their last sync (domain sync, read only). */
  @Get('peers')
  peers(): Promise<PeerStock[]> {
    return this.peerStock.list();
  }

  /** Counts, warnings (expired, expiring, low) and how many days the water lasts. */
  @Get('status')
  status(): SuppliesStatus {
    return this.supplies.status();
  }

  /** Every item, by category and name. */
  @Get('items')
  items(): SupplyItem[] {
    return this.supplies.items();
  }

  /** Add an item. */
  @Post('items')
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async create(@Body() body: CreateItemRequest, @Headers('x-pi-monitor') piMonitor: string | undefined, @Req() req: Request): Promise<SupplyItem> {
    assertCsrf(piMonitor);
    const item = await this.supplies.create(body);
    this.journal.record(req, { kind: 'supply.added', title: item.name, detail: amount(item), ref: `supply:${item.id}`, link: `/supplies?item=${item.id}`, tone: tone(item) });
    return item;
  }

  /** Change an item. */
  @Patch('items/:id')
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async update(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpdateItemRequest,
    @Headers('x-pi-monitor') piMonitor: string | undefined,
    @Req() req: Request,
  ): Promise<SupplyItem> {
    assertCsrf(piMonitor);
    const item = await this.supplies.update(id, body);
    this.journal.record(req, { kind: 'supply.updated', title: item.name, detail: amount(item), ref: `supply:${item.id}`, link: `/supplies?item=${item.id}`, tone: tone(item) });
    return item;
  }

  /** Add to or take from an item's quantity (never below 0). */
  @Post('items/:id/adjust')
  @HttpCode(200)
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async adjust(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: AdjustItemRequest,
    @Headers('x-pi-monitor') piMonitor: string | undefined,
    @Req() req: Request,
  ): Promise<SupplyItem> {
    assertCsrf(piMonitor);
    const item = await this.supplies.adjust(id, body.delta);
    // the amount left: repeated taps count up one line
    const kind = body.delta < 0 ? 'supply.used' : 'supply.restocked';
    this.journal.record(req, { kind, title: item.name, detail: amount(item), ref: `supply:${item.id}`, link: `/supplies?item=${item.id}`, tone: tone(item) });
    return item;
  }

  /** Delete an item. */
  @Delete('items/:id')
  @HttpCode(204)
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async remove(
    @Param('id', ParseIntPipe) id: number,
    @Headers('x-pi-monitor') piMonitor: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
    @Req() req: Request,
  ): Promise<void> {
    assertControl(piMonitor, user);
    const name = this.supplies.items().find((i) => i.id === id)?.name ?? `#${id}`;
    await this.supplies.remove(id);
    this.activity.record(req, 'supplies.delete', name);
    this.journal.record(req, { kind: 'supply.deleted', title: name, ref: `supply:${id}` });
  }

  /** People, water per day, target days and the expiry warning window. */
  @Get('settings')
  settings(): SuppliesSettings {
    return this.supplies.settings();
  }

  /** Change the settings. */
  @Put('settings')
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  saveSettings(@Body() body: UpdateSettingsRequest, @Headers('x-pi-monitor') piMonitor: string | undefined): Promise<SuppliesSettings> {
    assertCsrf(piMonitor);
    return this.supplies.saveSettings(body);
  }
}
