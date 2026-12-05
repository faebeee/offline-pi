import { Module } from '@nestjs/common';
import { BoardModule } from '../board/board.module';
import { MapsModule } from '../maps/maps.module';
import { MissionsModule } from '../missions/missions.module';
import { NotesModule } from '../notes/notes.module';
import { SuppliesModule } from '../supplies/supplies.module';
import { SystemModule } from '../system/system.module';
import { DashboardController } from './api/dashboard.controller';
import { DashboardService } from './application/dashboard.service';

/** Domain "dashboard": the home screen's digest; reads the other domains' stores and the system sample. */
@Module({
  imports: [BoardModule, MapsModule, MissionsModule, NotesModule, SuppliesModule, SystemModule],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
