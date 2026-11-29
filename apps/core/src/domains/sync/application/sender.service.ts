import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { InstanceService } from '../../../platform/instance/instance.service';
import { BoardStore, type BoardChanges } from '../../board/infrastructure/board.store';
import { MissionsStore, type MissionChanges } from '../../missions/infrastructure/missions.store';
import { NotesStore, type NoteChanges } from '../../notes/infrastructure/notes.store';
import { POST_KINDS, type PostKind } from '../../board/domain/board.dto';
import { SharedFolder } from '../../files/infrastructure/shared-folder';
import { ContentDir, ZIM_FILE_PATTERN } from '../../library/infrastructure/content-dir';
import { MapsClient } from '../../maps/infrastructure/maps.client';
import { SuppliesStore } from '../../supplies/infrastructure/supplies.store';
import { DATASETS, type Dataset, type SyncProfile } from '../domain/sync.dto';
import { WIRE_VERSION, type BookWire, type FileEntryWire, type Offered, type PoiChangesWire, type RegionWire, type SuppliesSnapshot } from '../domain/wire';
import { FilesIndex, inFolders } from '../infrastructure/files-index';
import { mapsRegionsDir } from '../infrastructure/host-dirs';

const REGION_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

/**
 * What this instance gives away: to a paired peer (only what its profile
 * marks "send", with its items), or into a bundle. Every getter takes the
 * Offered it serves and refuses anything outside it, so a peer can never
 * get more than it was given.
 */
@Injectable()
export class SenderService {
  constructor(
    private readonly instance: InstanceService,
    private readonly board: BoardStore,
    private readonly supplies: SuppliesStore,
    private readonly folder: SharedFolder,
    private readonly filesIndex: FilesIndex,
    private readonly maps: MapsClient,
    private readonly content: ContentDir,
    private readonly notes: NotesStore,
    private readonly missions: MissionsStore,
  ) {}

  /** From a peer's profile (send side), or every dataset in DATASETS (a bundle without peer). */
  offered(profile: SyncProfile | null, datasets: readonly Dataset[] = DATASETS): Offered {
    const out: Offered = { instance: { id: this.instance.id, name: this.instance.name }, version: WIRE_VERSION, datasets: {} };
    for (const d of DATASETS) {
      if (profile) {
        if (profile[d].send) out.datasets[d] = { items: d === 'supplies' ? null : profile[d].items };
      } else if (datasets.includes(d)) {
        out.datasets[d] = { items: null };
      }
    }
    return out;
  }

  private need(o: Offered, d: Dataset): { items: string[] | null } {
    const x = o.datasets[d];
    if (!x) throw new ForbiddenException(`This device doesn't share ${d} with you.`);
    return x;
  }

  boardChanges(o: Offered, since: number, limit = 200): BoardChanges {
    const { items } = this.need(o, 'board');
    const kinds = items ? (items.filter((k) => POST_KINDS.includes(k as PostKind)) as PostKind[]) : null;
    return this.board.changes(Math.max(0, since), kinds, limit);
  }

  /** The notes marked "share" (and deletions of shared ones) changed after SINCE. */
  notesChanges(o: Offered, since: number, limit = 100): NoteChanges {
    this.need(o, 'notes');
    return this.notes.changes(Math.max(0, since), limit);
  }

  /** The missions marked "share" (and deletions of shared ones) changed after SINCE. */
  missionsChanges(o: Offered, since: number, limit = 50): MissionChanges {
    this.need(o, 'missions');
    return this.missions.changes(Math.max(0, since), limit);
  }

  supplySnapshot(o: Offered): SuppliesSnapshot {
    this.need(o, 'supplies');
    return { items: this.supplies.items(), settings: this.supplies.settings(), status: this.supplies.status() };
  }

  files(o: Offered): Promise<FileEntryWire[]> {
    return this.filesIndex.list(this.need(o, 'files').items);
  }

  /** A shared file's bytes, if it is in what is offered. */
  async openFile(o: Offered, path: string): Promise<{ stream: Readable; size: number }> {
    const { items } = this.need(o, 'files');
    const [full, rel] = await this.folder.resolve(path);
    if (!rel || !inFolders(rel, items)) throw new ForbiddenException("That file isn't shared with you.");
    const st = await stat(full).catch(() => null);
    if (!st?.isFile()) throw new NotFoundException(`'${rel}' is not there (any more).`);
    return { stream: createReadStream(full), size: st.size };
  }

  /** The regions offered whose file is on disk. */
  async regions(o: Offered): Promise<RegionWire[]> {
    const { items } = this.need(o, 'maps');
    const dir = mapsRegionsDir();
    const { regions } = await this.maps.regions();
    const out: RegionWire[] = [];
    for (const r of regions) {
      if (items && !items.includes(r.name)) continue;
      if (!dir || !(await stat(join(dir, `${r.name}.pmtiles`)).then((s) => s.isFile(), () => false))) continue;
      out.push(r);
    }
    return out;
  }

  /**
   * The places added on the map (POIs) changed after SINCE: all of them when
   * every region is shared, else those inside a shared region. Older POIs
   * get their sync fields first (they predate sync).
   */
  async poiChanges(o: Offered, since: number): Promise<PoiChangesWire> {
    const { items } = this.need(o, 'maps');
    await this.maps.stampPois({ origin: this.instance.id, originName: this.instance.name });
    const boxes = items ? (await this.regions(o)).map((r) => r.bbox) : null;
    if (boxes && !boxes.length) return { pois: [], tombstones: [], next: since, more: false };
    return this.maps.poiChanges(Math.max(0, since), boxes);
  }

  /** A region's .pmtiles file (read through the host mount). */
  async regionPath(o: Offered, name: string): Promise<string> {
    const { items } = this.need(o, 'maps');
    const dir = mapsRegionsDir();
    if (!REGION_NAME.test(name) || (items && !items.includes(name)) || !dir) throw new ForbiddenException("That region isn't shared with you.");
    const path = join(dir, `${name}.pmtiles`);
    if (!(await stat(path).then((s) => s.isFile(), () => false))) throw new NotFoundException(`Region ${name} is not there (any more).`);
    return path;
  }

  async books(o: Offered): Promise<BookWire[]> {
    const { items } = this.need(o, 'library');
    const out: BookWire[] = [];
    for (const [key, { file, size }] of await this.content.installed()) {
      if (!items || items.includes(key)) out.push({ key, file, bytes: size });
    }
    return out;
  }

  async bookPath(o: Offered, file: string): Promise<string> {
    const books = await this.books(o);
    const dir = this.content.path();
    if (!ZIM_FILE_PATTERN.test(file) || !dir || !books.some((b) => b.file === file)) throw new ForbiddenException("That book isn't shared with you.");
    return join(dir, 'zim', file);
  }
}
