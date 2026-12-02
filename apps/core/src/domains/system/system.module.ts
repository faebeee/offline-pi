import { Module } from '@nestjs/common';
import { PackageController } from './api/package.controller';
import { SystemController } from './api/system.controller';
import { CollectorService } from './application/collector.service';
import { HistoryService } from './application/history.service';
import { InternetService } from './application/internet.service';
import { PackageService } from './application/package.service';
import { UpdateService } from './application/update.service';
import { SystemEvents } from './system.events';

/** Domain "system": the Pi's health, power, storage, network and containers. */
@Module({
  controllers: [SystemController, PackageController],
  providers: [CollectorService, HistoryService, InternetService, UpdateService, PackageService, SystemEvents],
  exports: [CollectorService, InternetService, UpdateService],
})
export class SystemModule {}
