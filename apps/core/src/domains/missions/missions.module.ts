import { Module } from '@nestjs/common';
import { MissionsController } from './api/missions.controller';
import { MissionsStore } from './infrastructure/missions.store';
import { MissionsEvents } from './missions.events';

/** Domain "missions": mission plans, kept by core (CORE_DATA_DIR/missions.json). */
@Module({
  controllers: [MissionsController],
  providers: [MissionsStore, MissionsEvents],
  exports: [MissionsStore],
})
export class MissionsModule {}
