import { Module } from '@nestjs/common';
import { SystemModule } from '../system/system.module';
import { MapsFilesController } from './api/maps-files.controller';
import { MapsInstalledGuard } from './api/maps-installed.guard';
import { MapsController } from './api/maps.controller';
import { DownloadService } from './application/download.service';
import { ImportService } from './application/import.service';
import { JobsService } from './application/jobs.service';
import { PlanetBuildService, RegionSearchService } from './application/region-search.service';
import { SetupService } from './application/setup.service';
import { StyleService } from './application/style.service';
import { ArchiveService } from './infrastructure/archive.service';
import { PartialStore } from './infrastructure/partial.store';
import { PlacesStore } from './infrastructure/places.store';
import { PmtilesService } from './infrastructure/pmtiles.service';
import { RegistryService } from './infrastructure/registry.service';
import { MapsEvents } from './maps.events';

/**
 * Domain "maps": offline vector maps, served by core itself (no container):
 * regions in MAPS_DATA_DIR, fonts and sprites in MAPS_ASSETS_DIR, the places
 * on the map in CORE_DATA_DIR/places.json, downloads with the pmtiles tool
 * from core's image. SystemModule: the internet check (the first setup).
 * Domain sync uses the registry, the places and the imports.
 */
@Module({
  imports: [SystemModule],
  controllers: [MapsController, MapsFilesController],
  providers: [
    MapsInstalledGuard,
    RegistryService,
    ArchiveService,
    PmtilesService,
    PartialStore,
    PlacesStore,
    JobsService,
    RegionSearchService,
    PlanetBuildService,
    DownloadService,
    ImportService,
    SetupService,
    StyleService,
    MapsEvents,
  ],
  exports: [RegistryService, PlacesStore, ImportService, JobsService],
})
export class MapsModule {}
