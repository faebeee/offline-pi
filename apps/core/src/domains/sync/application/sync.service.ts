import { Injectable } from '@nestjs/common';
import { readdir } from 'node:fs/promises';
import { InstanceService } from '../../../platform/instance/instance.service';
import { POST_KINDS } from '../../board/domain/board.dto';
import { SharedFolder } from '../../files/infrastructure/shared-folder';
import { ContentDir } from '../../library/infrastructure/content-dir';
import { RegistryService } from '../../maps/infrastructure/registry.service';
import { ModulesService } from '../../../platform/modules/modules.service';
import { PeerStockStore } from '../../supplies/infrastructure/peer-stock.store';
import type { LocalItems, PeerView, SyncInstance, SyncStatus } from '../domain/sync.dto';
import { BUNDLE_DIR } from '../infrastructure/files-index';
import { cleanProfile, PeersStore, type StoredPeer } from '../infrastructure/peers.store';
import { AutoSyncService } from './auto-sync.service';
import { DiscoveryService } from './discovery.service';
import { PairingService } from './pairing.service';
import { RunService } from './run.service';

const KIND_LABEL: Record<string, string> = { notice: 'Notices', need: 'Needs', offer: 'Offers', checkin: 'Check-ins' };

/** The Sync screen's reads and settings. */
@Injectable()
export class SyncService {
  constructor(
    private readonly instance: InstanceService,
    private readonly peers: PeersStore,
    private readonly pairing: PairingService,
    private readonly runs: RunService,
    private readonly folder: SharedFolder,
    private readonly regionRegistry: RegistryService,
    private readonly modules: ModulesService,
    private readonly content: ContentDir,
    private readonly peerStock: PeerStockStore,
    private readonly autoSync: AutoSyncService,
    private readonly discovery: DiscoveryService,
  ) {}

  view(p: StoredPeer): PeerView {
    return this.peers.view(p, this.autoSync.lastSeen(p.id), this.discovery.isNearby(p.id));
  }

  self(): SyncInstance {
    return { id: this.instance.id, name: this.instance.name };
  }

  status(): SyncStatus {
    return {
      instance: this.self(),
      peers: this.peers.list().sort((a, b) => a.name.localeCompare(b.name)).map((p) => this.view(p)),
      run: this.runs.status(),
      pairCode: this.pairing.code(),
    };
  }

  async rename(name: string): Promise<SyncInstance> {
    await this.instance.rename(name);
    return this.self();
  }

  async updateProfile(id: string, profile: unknown): Promise<PeerView> {
    this.peers.get(id);
    return this.view(await this.peers.update(id, { profile: cleanProfile(profile) }));
  }

  /** Unpairs a device; its name (for the activity log). */
  async removePeer(id: string): Promise<string> {
    const { name } = this.peers.get(id);
    await this.peers.remove(id);
    await this.peerStock.remove(id);
    return name;
  }

  /** What this instance could send: board kinds, Files folders (two levels), regions, books. */
  async local(): Promise<LocalItems> {
    const folders: LocalItems['folders'] = [];
    const visit = async (rel: string, depth: number) => {
      const [full] = await this.folder.resolve(rel);
      for (const d of await readdir(full, { withFileTypes: true }).catch(() => [])) {
        if (!d.isDirectory() || d.name.startsWith('.') || BUNDLE_DIR.test(d.name)) continue;
        const path = rel ? `${rel}/${d.name}` : d.name;
        folders.push({ id: path, label: path, bytes: null });
        if (depth < 2) await visit(path, depth + 1);
      }
    };
    await visit('', 1).catch(() => undefined);
    const regions = this.modules.isInstalled('maps')
      ? await this.regionRegistry
          .readAvailable()
          .then((list) => list.map((x) => ({ id: x.name, label: x.label, bytes: x.bytes })))
          .catch(() => [])
      : [];
    const books = [...(await this.content.installed())].map(([key, b]) => ({ id: key, label: b.file.replace(/\.zim$/, ''), bytes: b.size }));
    return {
      kinds: POST_KINDS.map((k) => ({ id: k, label: KIND_LABEL[k] ?? k, bytes: null })),
      folders: folders.sort((a, b) => a.id.localeCompare(b.id)),
      regions,
      books,
    };
  }
}
