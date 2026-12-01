import { BadRequestException, Body, Controller, Delete, Get, Headers, HttpCode, Ip, Param, Post, Put, Req } from '@nestjs/common';
import { ActivityStore } from '../../../platform/activity/activity.store';
import type { Request } from 'express';
import { ApiHeader, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../platform/auth/current-user.decorator';
import type { SessionUser } from '../../../platform/auth/auth.service';
import { assertControl } from '../../../platform/http/control-guard';
import { BlockRequest, HotspotClient, NetworkStatus, SetDeviceNameRequest } from '../domain/network.dto';
import { DeviceNamesStore, MAX_DEVICE_NAMES, normalizeMac } from '../infrastructure/device-names.store';
import { NetworkClient } from '../infrastructure/network.client';

/** "::ffff:10.42.0.5" -> "10.42.0.5" */
const plainIp = (ip: string | undefined) => ip?.replace(/^::ffff:/, '');

/**
 * Domain "network": the devices on the Pi's Wi-Fi hotspot (the network
 * container reads them) and blocking them. Blocks are control actions like
 * module start/stop: X-Pi-Monitor header and an admin. The host helper
 * host/network-guard enforces them in the firewall. Switching the hotspot
 * itself is not in the API on purpose: only ./install.sh and
 * ./manage.sh network hotspot on|off (on the Pi) do it.
 */
@ApiTags('network')
@Controller('api/network')
export class NetworkController {
  constructor(
    private readonly network: NetworkClient,
    private readonly names: DeviceNamesStore,
    private readonly activity: ActivityStore,
  ) {}

  /** A device for the activity log: its MAC address and name. */
  private device(mac: string): string {
    const m = normalizeMac(mac) ?? mac;
    const name = normalizeMac(mac) ? this.names.get(m) : null;
    return name ? `${m} (${name})` : m;
  }

  /** A device with the name an admin gave it. */
  private named = (c: HotspotClient): HotspotClient => ({ ...c, name: this.names.get(c.mac) });

  /** The hotspot interface, counts and whether blocking is enforced. */
  @Get('status')
  status(): Promise<NetworkStatus> {
    return this.network.status();
  }

  /** Every device connected now, blocked, or seen in the last 30 days; connected first. */
  @Get('clients')
  async clients(@Ip() ip: string): Promise<HotspotClient[]> {
    return (await this.network.clients(plainIp(ip))).map(this.named);
  }

  /** Block a device by MAC: it gets disconnected and no traffic through the Pi. */
  @Post('clients/:mac/block')
  @HttpCode(200)
  @ApiParam({ name: 'mac', example: 'b8:27:eb:11:22:33' })
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async block(
    @Param('mac') mac: string,
    @Body() body: BlockRequest,
    @Headers('x-pi-monitor') piMonitor: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
    @Ip() ip: string,
    @Req() req: Request,
  ): Promise<HotspotClient> {
    assertControl(piMonitor, user);
    const c = this.named(await this.network.block(mac, body.note, plainIp(ip)));
    this.activity.record(req, 'network.block', this.device(mac));
    return c;
  }

  /** Let a blocked device back in. */
  @Delete('clients/:mac/block')
  @ApiParam({ name: 'mac', example: 'b8:27:eb:11:22:33' })
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async unblock(
    @Param('mac') mac: string,
    @Headers('x-pi-monitor') piMonitor: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
    @Ip() ip: string,
    @Req() req: Request,
  ): Promise<HotspotClient> {
    assertControl(piMonitor, user);
    const c = this.named(await this.network.unblock(mac, plainIp(ip)));
    this.activity.record(req, 'network.unblock', this.device(mac));
    return c;
  }

  /** Remove a device that is gone from the list (blocked devices: unblock first). */
  @Delete('clients/:mac')
  @HttpCode(204)
  @ApiParam({ name: 'mac', example: 'b8:27:eb:11:22:33' })
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async forget(
    @Param('mac') mac: string,
    @Headers('x-pi-monitor') piMonitor: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
    @Req() req: Request,
  ): Promise<void> {
    assertControl(piMonitor, user);
    await this.network.forget(mac);
    this.activity.record(req, 'network.forget', this.device(mac));
    const m = normalizeMac(mac);
    if (m) await this.names.set(m, null);
  }

  /**
   * Give a device a name ("Anna's phone"), shown instead of its hostname or
   * vendor; an empty name removes it. Kept by core, by MAC address, also
   * for devices not seen right now.
   */
  @Put('clients/:mac/name')
  @HttpCode(204)
  @ApiParam({ name: 'mac', example: 'b8:27:eb:11:22:33' })
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async setName(
    @Param('mac') mac: string,
    @Body() body: SetDeviceNameRequest,
    @Headers('x-pi-monitor') piMonitor: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
    @Req() req: Request,
  ): Promise<void> {
    assertControl(piMonitor, user);
    const m = normalizeMac(mac);
    if (!m) throw new BadRequestException('Not a MAC address.');
    const before = this.names.get(m);
    if (!(await this.names.set(m, body.name ?? null))) throw new BadRequestException(`At most ${MAX_DEVICE_NAMES} devices can have a name.`);
    const after = this.names.get(m);
    if (after !== before) this.activity.record(req, 'network.name', after ? `${m} (${after})` : `${m} (was ${before})`);
  }
}
