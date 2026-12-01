import { Body, Controller, Delete, Get, HttpCode, Put, Req } from '@nestjs/common';
import { ActivityStore } from '../../../platform/activity/activity.store';
import type { Request } from 'express';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../platform/auth/current-user.decorator';
import type { SessionUser } from '../../../platform/auth/auth.service';
import { AdminOnly } from '../../../platform/http/security.guard';
import { ConnectService } from '../application/connect.service';
import { ConnectInfo, SetWifiRequest } from '../domain/connect.dto';

/**
 * Domain "connect": getting a phone onto outpost (the Connect screen).
 * Reading is for every account; which Wi-Fi to show is an admin's call.
 */
@ApiTags('connect')
@Controller('api/connect')
export class ConnectController {
  constructor(
    private readonly connect: ConnectService,
    private readonly activity: ActivityStore,
  ) {}

  /** The Wi-Fi to join, the addresses and the HTTPS certificate, for the QR codes. */
  @Get()
  info(@CurrentUser() user: SessionUser | undefined): Promise<ConnectInfo> {
    return this.connect.info(user);
  }

  /** Set the Wi-Fi people should join (instead of the hotspot's, or when it isn't known). */
  @Put('wifi')
  @HttpCode(204)
  @AdminOnly()
  async setWifi(@Body() body: SetWifiRequest, @Req() req: Request): Promise<void> {
    await this.connect.setWifi(body);
    this.activity.record(req, 'connect.wifi', body.ssid);
  }

  /** Back to the hotspot's Wi-Fi (as its host helper reports it). */
  @Delete('wifi')
  @HttpCode(204)
  @AdminOnly()
  async clearWifi(@Req() req: Request): Promise<void> {
    await this.connect.clearWifi();
    this.activity.record(req, 'connect.wifi-hotspot');
  }
}
