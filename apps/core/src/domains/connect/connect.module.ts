import { Module } from '@nestjs/common';
import { NetworkModule } from '../network/network.module';
import { SystemModule } from '../system/system.module';
import { ConnectController } from './api/connect.controller';
import { CaptivePortalService } from './application/captive-portal.service';
import { ConnectService } from './application/connect.service';
import { ConnectStore } from './infrastructure/connect.store';

/** Domain "connect": QR codes for the Wi-Fi and the address, the HTTPS certificate (the Connect screen) and the captive portal on the hotspot. */
@Module({
  imports: [NetworkModule, SystemModule],
  controllers: [ConnectController],
  providers: [ConnectService, ConnectStore, CaptivePortalService],
  exports: [CaptivePortalService],
})
export class ConnectModule {}
