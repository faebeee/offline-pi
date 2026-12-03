import { Module } from '@nestjs/common';
import { BoardModule } from '../board/board.module';
import { FilesModule } from '../files/files.module';
import { LibraryModule } from '../library/library.module';
import { MapsModule } from '../maps/maps.module';
import { MissionsModule } from '../missions/missions.module';
import { NotesModule } from '../notes/notes.module';
import { SuppliesModule } from '../supplies/supplies.module';
import { SearchController } from './api/search.controller';
import { SearchService } from './application/search.service';

/** Domain "search": the overall search; reads the other domains' stores. */
@Module({
  imports: [BoardModule, SuppliesModule, NotesModule, MissionsModule, MapsModule, FilesModule, LibraryModule],
  controllers: [SearchController],
  providers: [SearchService],
})
export class SearchModule {}
