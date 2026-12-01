import { Body, Controller, Delete, Get, HttpCode, Put } from '@nestjs/common';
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
  constructor(private readonly connect: ConnectService) {}

  /** The Wi-Fi to join, the addresses and the HTTPS certificate, for the QR codes. */
  @Get()
  info(@CurrentUser() user: SessionUser | undefined): Promise<ConnectInfo> {
    return this.connect.info(user);
  }

  /** Set the Wi-Fi people should join (instead of the hotspot's, or when it isn't known). */
  @Put('wifi')
  @HttpCode(204)
  @AdminOnly()
  setWifi(@Body() body: SetWifiRequest): Promise<void> {
    return this.connect.setWifi(body);
  }

  /** Back to the hotspot's Wi-Fi (as its host helper reports it). */
  @Delete('wifi')
  @HttpCode(204)
  @AdminOnly()
  clearWifi(): Promise<void> {
    return this.connect.clearWifi();
  }
}
