import { Module } from '@nestjs/common';
import { NetworkController } from './api/network.controller';
import { DeviceNamesStore } from './infrastructure/device-names.store';
import { NetworkClient } from './infrastructure/network.client';

/** Domain "network": the devices on the Pi's hotspot and blocking them, backed by the network container. */
@Module({
  controllers: [NetworkController],
  providers: [NetworkClient, DeviceNamesStore],
  exports: [NetworkClient],
})
export class NetworkModule {}
