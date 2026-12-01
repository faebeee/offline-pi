import { Module } from '@nestjs/common';
import { NetworkModule } from '../network/network.module';
import { ConnectController } from './api/connect.controller';
import { ConnectService } from './application/connect.service';
import { ConnectStore } from './infrastructure/connect.store';

/** Domain "connect": QR codes for the Wi-Fi and the address, and the HTTPS certificate (the Connect screen). */
@Module({
  imports: [NetworkModule],
  controllers: [ConnectController],
  providers: [ConnectService, ConnectStore],
})
export class ConnectModule {}
