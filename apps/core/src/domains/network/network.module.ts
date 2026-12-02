import { Module } from '@nestjs/common';
import { NetworkController } from './api/network.controller';
import { NetworkService } from './application/network.service';
import { DeviceNamesStore } from './infrastructure/device-names.store';

/**
 * Domain "network": the devices on the Pi's hotspot and blocking them. Core
 * reads them itself (iw, leases, ARP) and keeps the block list in the data
 * folder the host helpers (host/network-guard) watch; no container.
 */
@Module({
  controllers: [NetworkController],
  providers: [NetworkService, DeviceNamesStore],
  exports: [NetworkService],
})
export class NetworkModule {}
