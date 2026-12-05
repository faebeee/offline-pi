import { BadRequestException, ConflictException, HttpException, Injectable, Logger } from '@nestjs/common';
import { JournalStore } from '../../../platform/journal/journal.store';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, statfs, unlink, utimes, writeFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import type { Readable } from 'node:stream';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Subject } from 'rxjs';
import { InstanceService } from '../../../platform/instance/instance.service';
import { BoardStore } from '../../board/infrastructure/board.store';
import { MissionsStore } from '../../missions/infrastructure/missions.store';
import { NotesStore } from '../../notes/infrastructure/notes.store';
import { SharedFolder } from '../../files/infrastructure/shared-folder';
import { ContentDir } from '../../library/infrastructure/content-dir';
import { LibraryFilesService } from '../../library/application/library-files.service';
import { JobsService as MapsJobs } from '../../maps/application/jobs.service';
import { ImportService as MapsImports } from '../../maps/application/import.service';
import { assertMapsInstalled } from '../../maps/api/maps-installed.guard';
import type { ImportRegionRequest } from '../../maps/domain/maps.model';
import { MAPS_PATHS } from '../../maps/infrastructure/paths';
import { PlacesStore } from '../../maps/infrastructure/places.store';
import { RegistryService } from '../../maps/infrastructure/registry.service';
import { ModulesService } from '../../../platform/modules/modules.service';
import { PeerStockStore } from '../../supplies/infrastructure/peer-stock.store';
import { DATASETS, type Dataset, type ExportRequest, type PreviewDataset, type PreviewItem, type RunState, type SyncPreview } from '../domain/sync.dto';
import { WIRE_VERSION, type BookWire, type BundleManifest, type FileEntryWire, type RegionWire } from '../domain/wire';
import { FilesIndex } from '../infrastructure/files-index';
import { hostImportPath } from '../infrastructure/host-dirs';
import { sign } from '../infrastructure/peer-auth';
import { PeerClient } from '../infrastructure/peer.client';
import { PeersStore, type PeerState, type StoredPeer } from '../infrastructure/peers.store';
import { Staging } from '../infrastructure/staging';
import { SenderService } from './sender.service';
import { BundleSource, PeerSource, type Source } from './sources';

type FilePlan = { entry: FileEntryWire; target: string; action: 'new' | 'update' | 'conflict' };
type RegionPlan = { region: RegionWire; action: 'new' | 'update' };
type BookPlan = { book: BookWire; action: 'new' | 'update' };
type Plan = {
  preview: SyncPreview;
  take: Set<Dataset>;
  files: FilePlan[];
  regions: RegionPlan[];
  books: BookPlan[];
};

const LOG_LINES = 30;
/** Pages of changes one dataset may take from a source (a few hundred records each). */
const MAX_PAGES = 1000;
const POLL_MS = 2000;
const GB = 1024 ** 3;

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const u = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${u[i]}`;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** "Plans/map.pdf" from "Base camp" -> "Plans/map (from Base camp).pdf" */
export function conflictName(path: string, from: string, n = 0): string {
  const clean = from.replace(/[/\\\0]/g, '').replace(/^\.+/, '').trim().slice(0, 40) || 'other device';
  const dot = extname(path);
  const base = dot ? path.slice(0, -dot.length) : path;
  return `${base} (from ${clean}${n ? ` ${n + 1}` : ''})${dot}`;
}

async function freeAt(dir: string | null): Promise<number | null> {
  if (!dir) return null;
  try {
    const s = await statfs(dir);
    return s.bavail * s.bsize;
  } catch {
    return null;
  }
}

/** "Base camp" -> "base-camp" (bundle folder names) */
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'outpost';

class Cancelled extends Error {
  constructor() {
    super('Cancelled.');
  }
}

/**
 * Runs syncs: always as a pull, the receiving instance fetching what the
 * other side offers and its own profile takes (or what an imported bundle
 * contains). A sync with a peer then asks the peer to pull back, so one
 * "Sync now" goes both ways. One run at a time; progress on Socket.IO /sync.
 *
 *  - board: changes since the last sync, merged per post (BoardStore);
 *  - supplies: a read-only copy of the peer's stock (PeerStockStore);
 *  - files: new and changed files; a file changed on both sides is kept as
 *    a copy "name (from <peer>).ext"; deletions are not synced;
 *  - maps / library: the maps domain and the library domain download each file
 *    themselves (core can only read their folders), from the peer or, for a
 *    bundle, from this core on loopback.
 */
@Injectable()
export class RunService {
  private readonly log = new Logger('Sync');
  private current: RunState | null = null;
  private cancelled = false;
  private lastEmit = 0;
  /** every change of the run (Socket.IO /sync "run") */
  readonly runs$ = new Subject<RunState>();

  constructor(
    private readonly journal: JournalStore,
    private readonly instance: InstanceService,
    private readonly peers: PeersStore,
    private readonly client: PeerClient,
    private readonly staging: Staging,
    private readonly board: BoardStore,
    private readonly peerStock: PeerStockStore,
    private readonly folder: SharedFolder,
    private readonly filesIndex: FilesIndex,
    private readonly regionRegistry: RegistryService,
    private readonly places: PlacesStore,
    private readonly mapsImports: MapsImports,
    private readonly mapsJobs: MapsJobs,
    private readonly modules: ModulesService,
    private readonly content: ContentDir,
    private readonly library: LibraryFilesService,
    private readonly sender: SenderService,
    private readonly notes: NotesStore,
    private readonly missions: MissionsStore,
  ) {}

  status(): RunState | null {
    return this.current;
  }

  busy(): boolean {
    return this.current?.state === 'running';
  }

  cancel(): void {
    if (this.busy()) {
      this.cancelled = true;
      this.note('Cancelling after the current step...');
    }
  }

  // ------------------------------------------------------- sources ----

  private openPeer(peer: StoredPeer): Promise<PeerSource> {
    return PeerSource.open(peer, this.instance.id, this.client, this.peers);
  }

  /** A bundle path: in Files ("Sync/outpost-sync-...") or absolute on the host. */
  private async openBundle(path: string): Promise<BundleSource> {
    let dir: string | null;
    if (path.startsWith('/')) {
      dir = hostImportPath(path);
      if (!dir) throw new BadRequestException("Bundles can't be read from that folder.");
    } else {
      const [full, rel] = await this.folder.resolve(path);
      if (!rel) throw new BadRequestException('Choose the bundle folder.');
      dir = full;
    }
    return BundleSource.open(dir, this.instance.id, this.peers, this.staging);
  }

  async previewPeer(peerId: string): Promise<SyncPreview> {
    const peer = this.peers.get(peerId);
    const source = await this.openPeer(peer);
    const take = new Set(DATASETS.filter((d) => peer.profile[d].receive));
    return (await this.plan(source, take, await this.peers.state(peer.id))).preview;
  }

  async previewBundle(path: string): Promise<SyncPreview> {
    const source = await this.openBundle(path);
    const plan = await this.plan(source, new Set(DATASETS), null);
    plan.preview.verified = source.verified;
    plan.preview.warnings.unshift(...source.warnings);
    return plan.preview;
  }

  // ---------------------------------------------------------- plan ----

  private async plan(source: Source, takeWanted: Set<Dataset>, state: PeerState | null): Promise<Plan> {
    const preview: SyncPreview = { source: source.origin, verified: null, datasets: [], warnings: [] };
    const plan: Plan = { preview, take: new Set(), files: [], regions: [], books: [] };
    for (const d of DATASETS) {
      const offered = !!source.offered.datasets[d];
      const receiving = offered && takeWanted.has(d);
      const ds: PreviewDataset = { dataset: d, offered, receiving, summary: '', items: [], bytes: 0, freeBytes: null, enough: true };
      preview.datasets.push(ds);
      if (!offered) {
        ds.summary = source.kind === 'bundle' ? 'Not in the bundle' : `Not shared by ${source.origin.name}`;
        continue;
      }
      if (!receiving) {
        ds.summary = 'Shared, but not taken here (turn on Receive)';
        continue;
      }
      try {
        await this.planDataset(d, ds, plan, source, state);
        plan.take.add(d);
      } catch (err) {
        ds.summary = `Can't sync: ${(err as Error).message}`;
        ds.receiving = false;
        preview.warnings.push(`${d}: ${(err as Error).message}`);
      }
    }
    return plan;
  }

  private async planDataset(d: Dataset, ds: PreviewDataset, plan: Plan, source: Source, state: PeerState | null): Promise<void> {
    const item = (name: string, label: string, action: PreviewItem['action'], bytes: number | null): PreviewItem => ({ id: `${d}:${name}`, dataset: d, name, label, action, bytes });
    switch (d) {
      case 'board': {
        let since = state?.boardCursor ?? 0;
        let posts = 0;
        let deleted = 0;
        for (let page = 1; ; page++) {
          const c = await source.boardChanges(since);
          posts += c.posts.length;
          deleted += c.tombstones.length;
          if (!c.more || source.kind === 'bundle') break;
          since = this.nextCursor(since, c.next, page);
        }
        ds.summary = posts + deleted ? `${plural(posts, 'post')} new or changed${deleted ? `, ${deleted} deleted` : ''}` : 'Nothing new';
        if (posts + deleted) ds.items.push(item('*', 'Board posts', 'merge', null));
        return;
      }
      case 'missions': {
        let since = state?.missionsCursor ?? 0;
        let n = 0;
        let deleted = 0;
        for (let page = 1; ; page++) {
          const c = await source.missionsChanges(since);
          n += c.missions.length;
          deleted += c.tombstones.length;
          if (!c.more || source.kind === 'bundle') break;
          since = this.nextCursor(since, c.next, page);
        }
        ds.summary = n + deleted ? `${plural(n, 'mission')} new or changed${deleted ? `, ${deleted} deleted` : ''}` : 'Nothing new';
        if (n + deleted) ds.items.push(item('*', 'Shared missions', 'merge', null));
        return;
      }
      case 'notes': {
        let since = state?.notesCursor ?? 0;
        let notes = 0;
        let deleted = 0;
        for (let page = 1; ; page++) {
          const c = await source.notesChanges(since);
          notes += c.notes.length;
          deleted += c.tombstones.length;
          if (!c.more || source.kind === 'bundle') break;
          since = this.nextCursor(since, c.next, page);
        }
        ds.summary = notes + deleted ? `${plural(notes, 'note')} new or changed${deleted ? `, ${deleted} deleted` : ''}` : 'Nothing new';
        if (notes + deleted) ds.items.push(item('*', 'Shared notes', 'merge', null));
        return;
      }
      case 'supplies': {
        const snap = await source.supplies();
        const n = Array.isArray(snap.items) ? snap.items.length : 0;
        ds.summary = `${plural(n, 'item')} (shown read only under Supplies)`;
        ds.items.push(item('*', `${source.origin.name}'s stock`, 'snapshot', null));
        return;
      }
      case 'files': {
        const remote = await source.files();
        const local = new Map((await this.filesIndex.list(null)).map((f) => [f.path, f.sha256]));
        for (const entry of remote) {
          if (typeof entry?.path !== 'string' || typeof entry.sha256 !== 'string' || !(entry.size >= 0)) continue;
          const here = local.get(entry.path);
          if (here === entry.sha256) continue;
          let action: FilePlan['action'] = 'new';
          let target = entry.path;
          if (here) {
            if (state && state.files[entry.path] === here) {
              action = 'update';
            } else {
              action = 'conflict';
              let n = 0;
              target = conflictName(entry.path, source.origin.name);
              // a copy this sync made earlier and nobody changed since: replace it
              const ownCopy = (t: string) => !!state && local.has(t) && state.files[t] === local.get(t);
              while (local.has(target) && local.get(target) !== entry.sha256 && !ownCopy(target) && n < 20) target = conflictName(entry.path, source.origin.name, ++n);
              if (local.get(target) === entry.sha256) continue;
            }
          }
          plan.files.push({ entry, target, action });
          ds.items.push(item(entry.path, action === 'conflict' ? `${entry.path} -> ${target}` : entry.path, action, entry.size));
          ds.bytes += entry.size;
        }
        ds.freeBytes = await this.folder.freeBytes();
        ds.enough = ds.freeBytes === null || ds.freeBytes - ds.bytes >= this.folder.minFreeBytes;
        const conflicts = plan.files.filter((f) => f.action === 'conflict').length;
        ds.summary = plan.files.length
          ? `${plural(plan.files.length, 'file')}, ${fmtBytes(ds.bytes)}${conflicts ? ` (${conflicts} changed on both sides, kept as copies)` : ''}`
          : 'Nothing new';
        return;
      }
      case 'maps': {
        const remote = await source.regions();
        let local: RegionWire[];
        try {
          assertMapsInstalled(this.modules);
          local = (await this.regionRegistry.readAvailable()) as RegionWire[];
        } catch (err) {
          throw new Error(`Maps on this device: ${(err as Error).message}`);
        }
        // the places people added on the map travel with the maps
        let since = state?.poiCursor ?? 0;
        let places = 0;
        let gone = 0;
        for (let page = 1; ; page++) {
          const c = await source.poiChanges(since);
          places += c.pois.length;
          gone += c.tombstones.length;
          if (!c.more || source.kind === 'bundle') break;
          since = this.nextCursor(since, c.next, page);
        }
        if (places + gone) ds.items.push(item('places', `${plural(places, 'place')} on the map new or changed${gone ? `, ${gone} deleted` : ''}`, 'merge', null));
        for (const region of remote) {
          if (typeof region?.name !== 'string' || !(region.bytes > 0)) continue;
          const here = local.find((r) => r.name === region.name);
          if (here && here.build >= region.build) continue;
          if (source instanceof BundleSource && !(await source.hasBlob('maps', region.name, region.bytes))) {
            plan.preview.warnings.push(`Region ${region.label} is missing from the bundle.`);
            continue;
          }
          const action = here ? 'update' : 'new';
          plan.regions.push({ region, action });
          ds.items.push(item(region.name, `${region.label} (map of ${region.build.slice(0, 4)}-${region.build.slice(4, 6)})`, action, region.bytes));
          ds.bytes += region.bytes;
        }
        ds.freeBytes = await freeAt(MAPS_PATHS.data);
        ds.enough = ds.freeBytes === null || ds.freeBytes - ds.bytes >= GB / 2;
        const parts = [
          plan.regions.length && `${plural(plan.regions.length, 'region')}, ${fmtBytes(ds.bytes)}`,
          places + gone && `${plural(places + gone, 'place')} on the map`,
        ].filter(Boolean);
        ds.summary = parts.length ? parts.join('; ') : 'Nothing new';
        return;
      }
      case 'library': {
        const remote = await source.books();
        const local = await this.content.installed();
        if (!this.content.path()) throw new Error("This device's library folder can't be read.");
        for (const book of remote) {
          if (typeof book?.key !== 'string' || typeof book.file !== 'string' || !(book.bytes > 0)) continue;
          const here = local.get(book.key);
          if (here && (here.file === book.file || here.file > book.file)) continue;
          if (source instanceof BundleSource && !(await source.hasBlob('library', book.file, book.bytes))) {
            plan.preview.warnings.push(`Book ${book.file} is missing from the bundle.`);
            continue;
          }
          const action = here ? 'update' : 'new';
          plan.books.push({ book, action });
          ds.items.push(item(book.file, book.file.replace(/\.zim$/, ''), action, book.bytes));
          ds.bytes += book.bytes;
        }
        ds.freeBytes = await this.content.freeBytes();
        ds.enough = ds.freeBytes === null || ds.freeBytes - ds.bytes * 1.05 >= 0;
        ds.summary = plan.books.length ? `${plural(plan.books.length, 'book')}, ${fmtBytes(ds.bytes)}` : 'Nothing new';
        return;
      }
    }
  }

  // ----------------------------------------------------------- runs ----

  private begin(kind: RunState['kind'], peer: { id: string; name: string } | null, stage: string, auto = false): RunState {
    if (this.busy()) throw new ConflictException('A sync is running already: wait for it or cancel it.');
    this.cancelled = false;
    this.current = {
      id: randomUUID(), kind, auto, state: 'running', peer, stage, dataset: null, item: null, bytes: null, total: null,
      startedAt: Date.now(), finishedAt: null, results: [], error: null, log: [], path: null,
    };
    this.emit(true);
    return this.current;
  }

  private emit(force = false): void {
    const now = Date.now();
    if (!force && now - this.lastEmit < 500) return;
    this.lastEmit = now;
    if (this.current) this.runs$.next({ ...this.current, log: [...this.current.log], results: [...this.current.results] });
  }

  private note(line: string): void {
    this.log.log(line);
    if (!this.current) return;
    this.current.log = [...this.current.log, line].slice(-LOG_LINES);
    this.emit(true);
  }

  /**
   * The cursor of the next page of a source's changes. A peer is untrusted:
   * a cursor that does not move on or an endless "more" would keep the run
   * busy for good (and Cancel only works between steps), so this also
   * checks for Cancel and caps the pages.
   */
  private nextCursor(since: number, next: unknown, page: number): number {
    if (this.cancelled) throw new Cancelled();
    if (typeof next !== 'number' || !Number.isSafeInteger(next) || next <= since) {
      throw new Error('the other side sent a page cursor that does not move on');
    }
    if (page >= MAX_PAGES) throw new Error(`more than ${MAX_PAGES} pages of changes`);
    return next;
  }

  private step(stage: string, dataset: string | null = null, item: string | null = null, total: number | null = null): void {
    if (this.cancelled) throw new Cancelled();
    Object.assign(this.current!, { stage, dataset, item, bytes: total === null ? null : 0, total });
    this.emit(true);
  }

  private progress(bytes: number, total?: number | null): void {
    if (!this.current) return;
    this.current.bytes = bytes;
    if (total !== undefined) this.current.total = total;
    this.emit();
  }

  private finish(error: string | null): RunState {
    const run = this.current!;
    run.finishedAt = Date.now();
    run.stage = error ? 'Stopped' : 'Done';
    run.dataset = run.item = null;
    run.bytes = run.total = null;
    run.error = error;
    run.state = error === 'Cancelled.' ? 'cancelled' : error ? 'failed' : 'done';
    // a preview between runs pages too (nextCursor): don't let it see an old Cancel
    this.cancelled = false;
    this.emit(true);
    return run;
  }

  /**
   * Starts a sync with a paired peer: pull, then ask it to pull back (it
   * only does when it has automatic sync on for this device). AUTO: started
   * by AutoSyncService, not by an admin.
   */
  startPeer(peerId: string, skip: string[] = [], askBack = true, auto = false): RunState {
    const peer = this.peers.get(peerId);
    const run = this.begin('peer', { id: peer.id, name: peer.name }, `Asking ${peer.name}`, auto);
    void this.runPeer(peer, new Set(skip), askBack);
    return run;
  }

  private async runPeer(peer: StoredPeer, skip: Set<string>, askBack: boolean): Promise<void> {
    let error: string | null = null;
    try {
      const source = await this.openPeer(peer);
      const state = await this.peers.state(peer.id);
      const plan = await this.plan(source, new Set(DATASETS.filter((d) => peer.profile[d].receive)), state);
      error = await this.execute(source, plan, skip, state);
      await this.peers.saveState(peer.id, state);
    } catch (err) {
      error = (err as Error).message;
    }
    if (askBack && error !== 'Cancelled.') {
      try {
        const r = await this.client.json<{ started: boolean; message: string }>(peer, `/api/sync/peer/pull-request?port=${Number(process.env.PORT) || 8080}`, 'POST');
        this.note(r.message);
      } catch (err) {
        this.note(`${peer.name} could not be asked to fetch from this device: ${(err as Error).message}`);
      }
    }
    const run = this.finish(error);
    await this.recordLastSync(peer.id, run);
  }

  private async recordLastSync(peerId: string, run: RunState): Promise<void> {
    const summary = run.results.map((r) => `${r.dataset}: ${r.summary}`).join('; ') || (run.error ? '' : 'Nothing new');
    if (this.peers.find(peerId)) await this.peers.update(peerId, { lastSync: { at: run.finishedAt ?? Date.now(), ok: run.state === 'done', summary, error: run.error, auto: run.auto } });
  }

  startImport(path: string, skip: string[] = []): RunState {
    const run = this.begin('import', null, 'Reading the bundle');
    void (async () => {
      let error: string | null = null;
      try {
        const source = await this.openBundle(path);
        run.peer = source.origin;
        for (const w of source.warnings) this.note(w);
        const peer = this.peers.find(source.origin.id);
        const state = peer && source.verified ? await this.peers.state(peer.id) : null;
        const plan = await this.plan(source, new Set(DATASETS), state ? { ...state, boardCursor: 0 } : null);
        error = await this.execute(source, plan, new Set(skip), state);
        if (peer && state) await this.peers.saveState(peer.id, state);
      } catch (err) {
        error = (err as Error).message;
      }
      this.finish(error);
    })();
    return run;
  }

  /**
   * Fetches what PLAN lists, dataset by dataset; a failing item or dataset
   * doesn't stop the others. Returns the error summary, or null.
   */
  private async execute(source: Source, plan: Plan, skip: Set<string>, state: PeerState | null): Promise<string | null> {
    const errors: string[] = [];
    const result = (dataset: string, summary: string) => {
      this.current!.results = [...this.current!.results, { dataset, summary }];
      this.emit(true);
    };
    for (const w of plan.preview.warnings) this.note(w);
    for (const d of DATASETS) {
      if (!plan.take.has(d) || skip.has(`${d}:*`)) continue;
      const ds = plan.preview.datasets.find((x) => x.dataset === d)!;
      if (!ds.enough) {
        errors.push(`${d}: not enough free space`);
        result(d, `Skipped: needs ${fmtBytes(ds.bytes)}, ${fmtBytes(ds.freeBytes ?? 0)} free`);
        continue;
      }
      try {
        const summary = await this.executeDataset(d, source, plan, skip, state, errors);
        if (summary) result(d, summary);
      } catch (err) {
        if (err instanceof Cancelled) throw err;
        errors.push(`${d}: ${(err as Error).message}`);
        result(d, `Failed: ${(err as Error).message}`);
      }
    }
    return errors.length ? errors.join('; ') : null;
  }

  private async executeDataset(d: Dataset, source: Source, plan: Plan, skip: Set<string>, state: PeerState | null, errors: string[]): Promise<string | null> {
    switch (d) {
      case 'board': {
        this.step('Board posts', d);
        let since = source.kind === 'peer' ? (state?.boardCursor ?? 0) : 0;
        const total = { added: 0, updated: 0, deleted: 0, skipped: 0 };
        for (let page = 1; ; page++) {
          const c = await source.boardChanges(since);
          const r = await this.board.applyRemote(c.posts, c.tombstones);
          for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += r[k];
          if (source.kind === 'bundle' || !c.more) {
            if (state && source.kind === 'peer') state.boardCursor = c.next;
            break;
          }
          since = this.nextCursor(since, c.next, page);
        }
        this.noteReceived(source, 'board', total);
        const parts = [total.added && `${total.added} new`, total.updated && `${total.updated} changed`, total.deleted && `${total.deleted} deleted`].filter(Boolean);
        return parts.length ? parts.join(', ') : 'Nothing new';
      }
      case 'missions': {
        this.step('Missions', d);
        let since = source.kind === 'peer' ? (state?.missionsCursor ?? 0) : 0;
        const t = { added: 0, updated: 0, deleted: 0, skipped: 0 };
        for (let page = 1; ; page++) {
          const c = await source.missionsChanges(since);
          const r = await this.missions.applyRemote(c.missions, c.tombstones);
          for (const k of Object.keys(t) as (keyof typeof t)[]) t[k] += r[k];
          if (source.kind === 'bundle' || !c.more) {
            if (state && source.kind === 'peer') state.missionsCursor = c.next;
            break;
          }
          since = this.nextCursor(since, c.next, page);
        }
        this.noteReceived(source, 'missions', t);
        const parts = [t.added && `${t.added} new`, t.updated && `${t.updated} changed`, t.deleted && `${t.deleted} deleted`].filter(Boolean);
        return parts.length ? parts.join(', ') : 'Nothing new';
      }
      case 'notes': {
        this.step('Notes', d);
        let since = source.kind === 'peer' ? (state?.notesCursor ?? 0) : 0;
        const t = { added: 0, updated: 0, deleted: 0, skipped: 0 };
        for (let page = 1; ; page++) {
          const c = await source.notesChanges(since);
          const r = await this.notes.applyRemote(c.notes, c.tombstones);
          for (const k of Object.keys(t) as (keyof typeof t)[]) t[k] += r[k];
          if (source.kind === 'bundle' || !c.more) {
            if (state && source.kind === 'peer') state.notesCursor = c.next;
            break;
          }
          since = this.nextCursor(since, c.next, page);
        }
        this.noteReceived(source, 'notes', t);
        const parts = [t.added && `${t.added} new`, t.updated && `${t.updated} changed`, t.deleted && `${t.deleted} deleted`].filter(Boolean);
        return parts.length ? parts.join(', ') : 'Nothing new';
      }
      case 'supplies': {
        this.step('Supplies', d);
        const snap = await source.supplies();
        const n = await this.peerStock.save(source.origin.id, source.origin.name, Array.isArray(snap.items) ? snap.items : [], snap.status);
        return `${plural(n, 'item')} copied`;
      }
      case 'files': {
        let done = 0;
        for (const f of plan.files) {
          if (skip.has(`files:${f.entry.path}`)) continue;
          this.step(`File ${f.target}`, d, f.target, f.entry.size);
          try {
            await this.receiveFile(source, f);
            if (state) state.files[f.target] = f.entry.sha256;
            done += 1;
          } catch (err) {
            if (err instanceof Cancelled) throw err;
            errors.push(`${f.entry.path}: ${(err as Error).message}`);
            this.note(`File ${f.entry.path} failed: ${(err as Error).message}`);
          }
        }
        return plan.files.length ? `${done} of ${plural(plan.files.length, 'file')}` : 'Nothing new';
      }
      case 'maps': {
        let places = '';
        if (!skip.has('maps:places')) places = await this.receivePlaces(source, state);
        let done = 0;
        for (const r of plan.regions) {
          if (skip.has(`maps:${r.region.name}`)) continue;
          this.step(`Map ${r.region.label}`, d, r.region.label, r.region.bytes);
          try {
            await this.receiveRegion(source, r);
            done += 1;
            this.note(`Map ${r.region.label} added`);
          } catch (err) {
            if (err instanceof Cancelled) throw err;
            errors.push(`${r.region.label}: ${(err as Error).message}`);
            this.note(`Map ${r.region.label} failed: ${(err as Error).message}`);
          }
        }
        const regions = plan.regions.length ? `${done} of ${plural(plan.regions.length, 'region')}` : '';
        return [regions, places].filter(Boolean).join('; ') || 'Nothing new';
      }
      case 'library': {
        let done = 0;
        for (const b of plan.books) {
          if (skip.has(`library:${b.book.file}`)) continue;
          this.step(`Book ${b.book.file}`, d, b.book.file, b.book.bytes);
          try {
            await this.receiveBook(source, b);
            done += 1;
            this.note(`Book ${b.book.file} added`);
          } catch (err) {
            if (err instanceof Cancelled) throw err;
            errors.push(`${b.book.file}: ${(err as Error).message}`);
            this.note(`Book ${b.book.file} failed: ${(err as Error).message}`);
          }
        }
        return plan.books.length ? `${done} of ${plural(plan.books.length, 'book')}` : 'Nothing new';
      }
    }
  }

  /** Streams a file into the shared folder (temp file, checked, then renamed). */
  private async receiveFile(source: Source, f: FilePlan): Promise<void> {
    const [full, rel] = await this.folder.resolve(f.target);
    if (!rel) throw new Error('invalid path');
    const free = await this.folder.freeBytes();
    if (free !== null && free - f.entry.size < this.folder.minFreeBytes) throw new Error('not enough free space');
    await mkdir(dirname(full), { recursive: true });
    const tmp = join(dirname(full), `.sync-${randomUUID()}`);
    const hash = createHash('sha256');
    let bytes = 0;
    const check = new Transform({
      transform: (chunk: Buffer, _enc, cb) => {
        bytes += chunk.length;
        if (bytes > f.entry.size) return cb(new Error('more data than announced'));
        hash.update(chunk);
        this.progress(bytes);
        cb(null, chunk);
      },
    });
    try {
      const input: Readable = await source.openFile(f.entry.path);
      await pipeline(input, check, createWriteStream(tmp));
      if (bytes !== f.entry.size || hash.digest('hex') !== f.entry.sha256) throw new Error('the copy does not match (cut off or changed meanwhile)');
      await rename(tmp, full);
      const mtime = new Date(f.entry.mtime * 1000);
      await utimes(full, new Date(), mtime).catch(() => undefined);
    } catch (err) {
      await unlink(tmp).catch(() => undefined);
      throw err;
    }
  }

  /**
   * Merges the places added on the map (POIs, PlacesStore): per place the
   * later change wins, deletions travel too. Returns a summary.
   */
  private async receivePlaces(source: Source, state: PeerState | null): Promise<string> {
    this.step('Places on the map', 'maps');
    let since = source.kind === 'peer' ? (state?.poiCursor ?? 0) : 0;
    const t = { added: 0, updated: 0, deleted: 0, skipped: 0 };
    for (let page = 1; ; page++) {
      const c = await source.poiChanges(since);
      if (c.pois.length || c.tombstones.length) {
        for (const p of c.pois) if (typeof p?.hlc === 'string') this.instance.receive(p.hlc);
        const r = await this.places.applyRemote(c.pois, c.tombstones);
        for (const k of Object.keys(t) as (keyof typeof t)[]) t[k] += r[k] ?? 0;
      }
      if (source.kind === 'bundle' || !c.more) {
        if (state && source.kind === 'peer') state.poiCursor = c.next;
        break;
      }
      since = this.nextCursor(since, c.next, page);
    }
    this.noteReceived(source, 'places', t);
    const parts = [t.added && `${t.added} new`, t.updated && `${t.updated} changed`, t.deleted && `${t.deleted} deleted`].filter(Boolean);
    return parts.length ? `places: ${parts.join(', ')}` : '';
  }

  /** The dashboard's log: what another outpost (or a bundle) brought, one line per kind of record. */
  private noteReceived(source: Source, area: 'board' | 'missions' | 'notes' | 'places', t: { added: number; updated: number; deleted: number }): void {
    if (!t.added && !t.updated && !t.deleted) return;
    this.journal.record(
      null,
      { kind: 'sync.received', title: source.origin.name, detail: `${area}:${t.added}:${t.updated}:${t.deleted}`, link: area === 'places' ? '/maps' : `/${area}` },
      { id: `outpost:${source.origin.id}`, name: source.origin.name },
    );
  }

  /** The maps domain imports the region (a job); this waits for it. */
  private async receiveRegion(source: Source, r: RegionPlan): Promise<void> {
    const { addedAt: _a, ...region } = r.region;
    let job;
    try {
      // the import checks every field again (it is untrusted input)
      const body = { url: source.blobUrl('maps', r.region.name), region, force: r.action === 'update' } as unknown as ImportRegionRequest;
      job = await this.mapsImports.start(body);
    } catch (err) {
      throw new Error(err instanceof HttpException ? String((err.getResponse() as { message?: string }).message ?? err.message) : (err as Error).message);
    }
    for (;;) {
      await sleep(POLL_MS);
      if (this.cancelled) {
        try {
          this.mapsJobs.cancel(job.id);
        } catch {
          // gone already
        }
        throw new Cancelled();
      }
      job = this.mapsJobs.get(job.id);
      if (job.progress) this.progress(job.progress.bytes ?? 0, job.progress.total ?? r.region.bytes);
      if (job.state === 'done') return;
      if (job.state === 'failed' || job.state === 'cancelled') throw new Error(job.error ?? `the map download ${job.state}`);
    }
  }

  /** The library domain downloads the book in the background; this follows its fetch status. */
  private async receiveBook(source: Source, b: BookPlan): Promise<void> {
    this.library.assertAvailable();
    await this.library.fetch(source.blobUrl('library', b.book.file), b.book.file, b.book.bytes);
    for (;;) {
      await sleep(POLL_MS);
      if (this.cancelled) throw new Cancelled();
      const s = this.library.fetchStatus();
      if (s && s.file === b.book.file) {
        if (s.state === 'done') return;
        if (s.state === 'failed') throw new Error(s.error ?? 'the download failed');
        if (s.downloadedBytes) this.progress(Math.min(s.downloadedBytes, b.book.bytes), b.book.bytes);
      }
    }
  }

  // --------------------------------------------------------- export ----

  /** Writes a bundle into Files (Sync/outpost-sync-<name>-<time>). */
  startExport(req: ExportRequest): RunState {
    const peer = req.peerId ? this.peers.get(req.peerId) : null;
    const offered = this.sender.offered(peer?.profile ?? null, req.datasets ?? DATASETS);
    if (!Object.keys(offered.datasets).length) {
      throw new BadRequestException(peer ? `Nothing is set to Send to ${peer.name}.` : 'Choose what to export.');
    }
    const run = this.begin('export', peer ? { id: peer.id, name: peer.name } : null, 'Collecting');
    void (async () => {
      let tmp: string | null = null;
      let error: string | null = null;
      try {
        const d = new Date();
        const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
        const name = `outpost-sync-${slug(this.instance.name)}-${stamp}`;
        const base = join(this.folder.root, 'Sync');
        tmp = join(base, `.${name}.partial`);
        await rm(tmp, { recursive: true, force: true });
        await mkdir(tmp, { recursive: true });

        const warn = (what: string, err: unknown) => this.note(`${what} left out: ${(err as Error).message}`);
        const files = offered.datasets.files ? await this.sender.files(offered) : [];
        const regions = offered.datasets.maps ? await this.sender.regions(offered).catch((e) => (warn('Maps', e), [] as RegionWire[])) : [];
        const books = offered.datasets.library ? await this.sender.books(offered) : [];
        const total = [...files.map((f) => f.size), ...regions.map((r) => r.bytes), ...books.map((b) => b.bytes)].reduce((a, b) => a + b, 0);
        const free = await this.folder.freeBytes();
        if (free !== null && free - total < this.folder.minFreeBytes) throw new Error(`Not enough space in Files: needs ${fmtBytes(total)}, ${fmtBytes(free)} free.`);
        this.note(`Exporting ${fmtBytes(total)}${peer ? ` for ${peer.name}` : ''}`);

        const manifest: BundleManifest = {
          format: 'outpost-sync', version: WIRE_VERSION, instance: offered.instance, created: Date.now(),
          forPeer: peer?.id ?? null, offered, files, regions, books, records: {},
        };
        const writeRecord = async (key: 'board' | 'supplies' | 'pois' | 'notes' | 'missions', value: unknown) => {
          const text = JSON.stringify(value);
          await mkdir(join(tmp!, 'records'), { recursive: true });
          await writeFile(join(tmp!, 'records', `${key}.json`), text);
          manifest.records[key] = createHash('sha256').update(text).digest('hex');
        };
        if (offered.datasets.board) {
          this.step('Board posts', 'board');
          const c = this.sender.boardChanges(offered, 0, Number.MAX_SAFE_INTEGER);
          await writeRecord('board', { posts: c.posts, tombstones: c.tombstones });
        }
        if (offered.datasets.missions) {
          this.step('Missions', 'missions');
          const c = this.sender.missionsChanges(offered, 0, Number.MAX_SAFE_INTEGER);
          await writeRecord('missions', { missions: c.missions, tombstones: c.tombstones });
        }
        if (offered.datasets.notes) {
          this.step('Notes', 'notes');
          const c = this.sender.notesChanges(offered, 0, Number.MAX_SAFE_INTEGER);
          await writeRecord('notes', { notes: c.notes, tombstones: c.tombstones });
        }
        if (offered.datasets.maps) {
          this.step('Places on the map', 'maps');
          try {
            const pois: unknown[] = [];
            const tombstones: unknown[] = [];
            let since = 0;
            for (;;) {
              const c = await this.sender.poiChanges(offered, since);
              pois.push(...c.pois);
              tombstones.push(...c.tombstones);
              if (!c.more) break;
              since = c.next;
            }
            await writeRecord('pois', { pois, tombstones });
          } catch (err) {
            warn('Places on the map', err);
          }
        }
        if (offered.datasets.supplies) {
          this.step('Supplies', 'supplies');
          await writeRecord('supplies', this.sender.supplySnapshot(offered));
        }
        const copy = async (input: Readable, dest: string, size: number) => {
          await mkdir(dirname(dest), { recursive: true });
          let bytes = 0;
          const count = new Transform({
            transform: (chunk: Buffer, _e, cb) => {
              bytes += chunk.length;
              this.progress(bytes);
              cb(null, chunk);
            },
          });
          this.current!.total = size;
          await pipeline(input, count, createWriteStream(dest));
        };
        for (const f of files) {
          this.step(`File ${f.path}`, 'files', f.path, f.size);
          const { stream } = await this.sender.openFile(offered, f.path);
          await copy(stream, join(tmp, 'files', ...f.path.split('/')), f.size);
        }
        for (const r of regions) {
          this.step(`Map ${r.label}`, 'maps', r.label, r.bytes);
          await copy(createReadStream(await this.sender.regionPath(offered, r.name)), join(tmp, 'blobs', 'maps', `${r.name}.pmtiles`), r.bytes);
        }
        for (const b of books) {
          this.step(`Book ${b.file}`, 'library', b.file, b.bytes);
          await copy(createReadStream(await this.sender.bookPath(offered, b.file)), join(tmp, 'blobs', 'library', b.file), b.bytes);
        }
        const text = JSON.stringify(manifest, null, 1);
        await writeFile(join(tmp, 'manifest.json'), text);
        if (peer) await writeFile(join(tmp, 'signature'), `${sign(this.peers.secret(peer), createHash('sha256').update(text).digest('hex'))}\n`);
        await rename(tmp, join(base, name));
        tmp = null;
        run.path = `Sync/${name}`;
        const parts = [
          offered.datasets.board && 'board',
          offered.datasets.supplies && 'supplies',
          offered.datasets.notes && 'notes',
          offered.datasets.missions && 'missions',
          files.length && plural(files.length, 'file'),
          regions.length && plural(regions.length, 'region'),
          books.length && plural(books.length, 'book'),
        ].filter(Boolean);
        this.current!.results = [{ dataset: 'bundle', summary: `${parts.join(', ')} in Files: ${run.path}` }];
      } catch (err) {
        error = (err as Error).message;
      }
      if (tmp) await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
      this.finish(error);
    })();
    return run;
  }
}
