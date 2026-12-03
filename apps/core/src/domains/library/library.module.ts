import { Module } from '@nestjs/common';
import { LibraryController } from './api/library.controller';
import { CatalogService } from './application/catalog.service';
import { EmergencyService } from './application/emergency.service';
import { KiwixServer } from './application/kiwix-server.service';
import { LibraryFilesService } from './application/library-files.service';
import { LibrarySearch } from './application/search.service';
import { ContentDir } from './infrastructure/content-dir';
import { KiwixClient } from './infrastructure/kiwix.client';

/** Domain "library": kiwix books; core downloads them and runs kiwix-serve (KiwixServer). */
@Module({
  controllers: [LibraryController],
  providers: [KiwixClient, ContentDir, LibraryFilesService, KiwixServer, CatalogService, EmergencyService, LibrarySearch],
  // the sync domain installs books from other outposts through these;
  // the search domain lists the books through KiwixClient
  exports: [ContentDir, LibraryFilesService, KiwixClient],
})
export class LibraryModule {}
