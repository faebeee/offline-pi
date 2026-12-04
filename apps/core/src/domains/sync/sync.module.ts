import { Module } from '@nestjs/common';
import { BoardModule } from '../board/board.module';
import { FilesModule } from '../files/files.module';
import { LibraryModule } from '../library/library.module';
import { MapsModule } from '../maps/maps.module';
import { MissionsModule } from '../missions/missions.module';
import { NotesModule } from '../notes/notes.module';
import { SuppliesModule } from '../supplies/supplies.module';
import { PeerController } from './api/peer.controller';
import { SyncController } from './api/sync.controller';
import { AutoSyncService } from './application/auto-sync.service';
import { DiscoveryService } from './application/discovery.service';
import { PairingService } from './application/pairing.service';
import { PeerGuard } from './application/peer-guard.service';
import { RunService } from './application/run.service';
import { SenderService } from './application/sender.service';
import { SyncService } from './application/sync.service';
import { FilesIndex } from './infrastructure/files-index';
import { PeerClient } from './infrastructure/peer.client';
import { PeersStore } from './infrastructure/peers.store';
import { Staging } from './infrastructure/staging';
import { SyncEvents } from './sync.events';

/**
 * Domain "sync": pairs with other outposts and shares board, supplies,
 * files, maps and books with them (or through bundles). Combines the
 * domains it syncs; see docs/03-modules/15-sync.md.
 */
@Module({
  imports: [BoardModule, SuppliesModule, FilesModule, MapsModule, LibraryModule, NotesModule, MissionsModule],
  controllers: [SyncController, PeerController],
  providers: [PeersStore, PeerClient, PeerGuard, PairingService, FilesIndex, Staging, SenderService, RunService, AutoSyncService, DiscoveryService, SyncService, SyncEvents],
})
export class SyncModule {}
