import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import type { BoardChanges } from '../../board/infrastructure/board.store';
import type { MissionChanges } from '../../missions/infrastructure/missions.store';
import type { NoteChanges } from '../../notes/infrastructure/notes.store';
import type { BookWire, BundleManifest, FileEntryWire, Offered, PoiChangesWire, RegionWire, SuppliesSnapshot } from '../domain/wire';
import { WIRE_VERSION } from '../domain/wire';
import { blobSignature, safeEqualHex, sign } from '../infrastructure/peer-auth';
import type { PeerClient } from '../infrastructure/peer.client';
import type { PeersStore, StoredPeer } from '../infrastructure/peers.store';
import type { Staging } from '../infrastructure/staging';

/** Blob links for a peer's container are valid this long. */
export const BLOB_LINK_MS = 12 * 3600_000;

/**
 * Entries (records plus tombstones) one page from a peer may hold: the
 * sender pages by 50 to 500, so more is a broken or hostile peer.
 */
export const MAX_PAGE_ITEMS = 1000;
/** A bundle holds everything at once: a store's full size plus its tombstones. */
export const MAX_BUNDLE_ITEMS = 50_000;
/** The largest records file of a bundle read into memory. */
const MAX_RECORD_BYTES = 128 * 1024 ** 2;

/**
 * Checks a page of changes: every list in KEYS an array (a missing one
 * empty) and all together at most MAX entries.
 */
export function checkPage<T extends object>(from: string, what: string, page: T, keys: (keyof T)[], max: number): T {
  if (!page || typeof page !== 'object') throw new BadRequestException(`${from} sent no ${what}.`);
  let n = 0;
  for (const k of keys) {
    const v = page[k];
    if (v === undefined || v === null) (page as Record<keyof T, unknown>)[k] = [];
    else if (!Array.isArray(v)) throw new BadRequestException(`${from} sent damaged ${what}.`);
    else n += v.length;
  }
  if (n > max) throw new BadRequestException(`${from} sent ${n} ${what} at once, more than the ${max} allowed.`);
  return page;
}

/**
 * Where a sync takes data from: a paired instance over the network, or a
 * bundle folder. The run (RunService) only talks to this interface.
 */
export interface Source {
  readonly kind: 'peer' | 'bundle';
  readonly origin: { id: string; name: string };
  readonly offered: Offered;
  boardChanges(since: number): Promise<BoardChanges>;
  /** shared notes changed after SINCE (a bundle: all of them) */
  notesChanges(since: number): Promise<NoteChanges>;
  /** shared missions changed after SINCE (a bundle: all of them) */
  missionsChanges(since: number): Promise<MissionChanges>;
  supplies(): Promise<SuppliesSnapshot>;
  files(): Promise<FileEntryWire[]>;
  openFile(path: string): Promise<Readable>;
  regions(): Promise<RegionWire[]>;
  /** places added on the map, changed after SINCE (a bundle: all of them) */
  poiChanges(since: number): Promise<PoiChangesWire>;
  books(): Promise<BookWire[]>;
  /** A URL this instance's maps or knowledge container downloads the file from. */
  blobUrl(kind: 'maps' | 'library', name: string): string;
}

const q = (s: string) => encodeURIComponent(s);

export class PeerSource implements Source {
  readonly kind = 'peer';

  private constructor(
    readonly peer: StoredPeer,
    readonly offered: Offered,
    private readonly selfId: string,
    private readonly client: PeerClient,
    private readonly peers: PeersStore,
  ) {}

  get origin() {
    return { id: this.peer.id, name: this.peer.name };
  }

  static async open(peer: StoredPeer, selfId: string, client: PeerClient, peers: PeersStore): Promise<PeerSource> {
    // the port tells the peer where to reach this device (its address changes on a hotspot)
    const offered = await client.json<Offered>(peer, `/api/sync/peer/hello?port=${Number(process.env.PORT) || 8080}`);
    if (offered.version !== WIRE_VERSION) throw new BadRequestException(`${peer.name} runs another version of sync: update both devices.`);
    if (offered.instance?.name && offered.instance.name !== peer.name) {
      await peers.update(peer.id, { name: String(offered.instance.name).slice(0, 40) });
    }
    return new PeerSource(peer, offered, selfId, client, peers);
  }

  async boardChanges(since: number) {
    const c = await this.client.json<BoardChanges>(this.peer, `/api/sync/peer/board?since=${Math.max(0, Math.floor(since))}`);
    return checkPage(this.peer.name, 'board posts', c, ['posts', 'tombstones'], MAX_PAGE_ITEMS);
  }
  supplies() {
    return this.client.json<SuppliesSnapshot>(this.peer, '/api/sync/peer/supplies');
  }
  async notesChanges(since: number) {
    const c = await this.client.json<NoteChanges>(this.peer, `/api/sync/peer/notes?since=${Math.max(0, Math.floor(since))}`);
    return checkPage(this.peer.name, 'notes', c, ['notes', 'tombstones'], MAX_PAGE_ITEMS);
  }
  async missionsChanges(since: number) {
    const c = await this.client.json<MissionChanges>(this.peer, `/api/sync/peer/missions?since=${Math.max(0, Math.floor(since))}`);
    return checkPage(this.peer.name, 'missions', c, ['missions', 'tombstones'], MAX_PAGE_ITEMS);
  }
  files() {
    return this.client.json<FileEntryWire[]>(this.peer, '/api/sync/peer/files', 'GET', 300_000);
  }
  openFile(path: string) {
    return this.client.stream(this.peer, `/api/sync/peer/file?path=${q(path)}`);
  }
  regions() {
    return this.client.json<RegionWire[]>(this.peer, '/api/sync/peer/regions');
  }
  async poiChanges(since: number) {
    const c = await this.client.json<PoiChangesWire>(this.peer, `/api/sync/peer/pois?since=${Math.max(0, Math.floor(since))}`);
    return checkPage(this.peer.name, 'places', c, ['pois', 'tombstones'], MAX_PAGE_ITEMS);
  }
  books() {
    return this.client.json<BookWire[]>(this.peer, '/api/sync/peer/books');
  }
  blobUrl(kind: 'maps' | 'library', name: string): string {
    // the expiry in the peer's clock
    const exp = Math.floor(Date.now() + this.peer.offsetMs + BLOB_LINK_MS);
    const sig = blobSignature(this.peers.secret(this.peer), kind, name, this.selfId, exp);
    return `${this.peer.url}/api/sync/peer/blob/${kind}/${q(name)}?peer=${q(this.selfId)}&exp=${exp}&sig=${sig}`;
  }
}

/** A path inside a bundle: "/"-separated, no "..", no absolute paths. */
function inside(dir: string, ...parts: string[]): string {
  const rel = parts.join('/');
  if (rel.split('/').some((p) => p === '..' || p === '') || rel.startsWith('/') || rel.includes('\0') || rel.includes('\\')) {
    throw new BadRequestException(`Invalid path in the bundle: ${rel}`);
  }
  return join(dir, ...rel.split('/'));
}

const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

export class BundleSource implements Source {
  readonly kind = 'bundle';

  private constructor(
    readonly dir: string,
    readonly manifest: BundleManifest,
    /** signed for this instance by a paired one */
    readonly verified: boolean,
    readonly warnings: string[],
    private readonly staging: Staging,
  ) {}

  get origin() {
    return this.manifest.instance;
  }
  get offered() {
    return this.manifest.offered;
  }

  /**
   * Reads and checks a bundle: its manifest, and the signature when it comes
   * from a paired instance. A wrong signature refuses it; an unsigned one or
   * one from an unknown instance is allowed with a warning.
   */
  static async open(dir: string, selfId: string, peers: PeersStore, staging: Staging): Promise<BundleSource> {
    let raw: Buffer;
    try {
      raw = await readFile(join(dir, 'manifest.json'));
    } catch {
      throw new BadRequestException('No outpost bundle there (manifest.json is missing).');
    }
    let m: BundleManifest;
    try {
      m = JSON.parse(raw.toString('utf8')) as BundleManifest;
    } catch {
      throw new BadRequestException("The bundle's manifest.json is damaged.");
    }
    if (m.format !== 'outpost-sync' || typeof m.instance?.id !== 'string' || !m.offered?.datasets) throw new BadRequestException('Not an outpost bundle.');
    if (m.version !== WIRE_VERSION) throw new BadRequestException('The bundle was made by another version of sync: update outpost.');
    m.files = Array.isArray(m.files) ? m.files : [];
    m.regions = Array.isArray(m.regions) ? m.regions : [];
    m.books = Array.isArray(m.books) ? m.books : [];
    m.records = m.records ?? {};

    const warnings: string[] = [];
    let verified = false;
    const peer = peers.find(m.instance.id);
    const sig = (await readFile(join(dir, 'signature'), 'utf8').catch(() => '')).trim();
    if (peer && sig) {
      if (m.forPeer !== selfId) {
        warnings.push(`Made by ${peer.name} for another device: not verified.`);
      } else if (safeEqualHex(sig, sign(peers.secret(peer), sha256(raw)))) {
        verified = true;
      } else {
        throw new BadRequestException(`The bundle claims to come from ${peer.name}, but its signature is wrong. It may have been changed.`);
      }
    } else if (peer) {
      warnings.push(`Not signed: it can't be checked that it really comes from ${peer.name}.`);
    } else {
      warnings.push(`From "${String(m.instance.name ?? 'unknown').slice(0, 40)}", a device not paired with this one: its origin can't be checked.`);
    }
    return new BundleSource(dir, m, verified, warnings, staging);
  }

  private async records<T>(name: 'board' | 'supplies' | 'pois' | 'notes' | 'missions'): Promise<T> {
    const path = inside(this.dir, 'records', `${name}.json`);
    const st = await stat(path).catch(() => null);
    if (st && st.size > MAX_RECORD_BYTES) throw new BadRequestException(`The bundle's ${name} records are too large.`);
    const raw = await readFile(path);
    const want = this.manifest.records[name];
    if (!want || sha256(raw) !== want) throw new BadRequestException(`The bundle's ${name} records are damaged.`);
    return JSON.parse(raw.toString('utf8')) as T;
  }

  async boardChanges(): Promise<BoardChanges> {
    const r = checkPage('The bundle', 'board posts', await this.records<{ posts?: unknown[]; tombstones?: unknown[] }>('board'), ['posts', 'tombstones'], MAX_BUNDLE_ITEMS);
    return { posts: (r.posts ?? []) as BoardChanges['posts'], tombstones: (r.tombstones ?? []) as BoardChanges['tombstones'], next: 0, more: false };
  }
  supplies() {
    return this.records<SuppliesSnapshot>('supplies');
  }
  async missionsChanges(): Promise<MissionChanges> {
    if (!this.manifest.records.missions) return { missions: [], tombstones: [], next: 0, more: false };
    const r = checkPage('The bundle', 'missions', await this.records<{ missions?: unknown[]; tombstones?: unknown[] }>('missions'), ['missions', 'tombstones'], MAX_BUNDLE_ITEMS);
    return { missions: (r.missions ?? []) as MissionChanges['missions'], tombstones: (r.tombstones ?? []) as MissionChanges['tombstones'], next: 0, more: false };
  }
  async notesChanges(): Promise<NoteChanges> {
    if (!this.manifest.records.notes) return { notes: [], tombstones: [], next: 0, more: false };
    const r = checkPage('The bundle', 'notes', await this.records<{ notes?: unknown[]; tombstones?: unknown[] }>('notes'), ['notes', 'tombstones'], MAX_BUNDLE_ITEMS);
    return { notes: (r.notes ?? []) as NoteChanges['notes'], tombstones: (r.tombstones ?? []) as NoteChanges['tombstones'], next: 0, more: false };
  }
  async files() {
    return this.manifest.files;
  }
  async openFile(path: string) {
    return createReadStream(inside(this.dir, 'files', path));
  }
  async regions() {
    return this.manifest.regions;
  }
  async poiChanges(): Promise<PoiChangesWire> {
    // bundles from before places were synced have none
    if (!this.manifest.records.pois) return { pois: [], tombstones: [], next: 0, more: false };
    const r = checkPage('The bundle', 'places', await this.records<{ pois?: unknown[]; tombstones?: unknown[] }>('pois'), ['pois', 'tombstones'], MAX_BUNDLE_ITEMS);
    return { pois: (r.pois ?? []) as PoiChangesWire['pois'], tombstones: (r.tombstones ?? []) as PoiChangesWire['tombstones'], next: 0, more: false };
  }
  async books() {
    return this.manifest.books;
  }
  blobUrl(kind: 'maps' | 'library', name: string): string {
    const file = kind === 'maps' ? `${name}.pmtiles` : name;
    return this.staging.url(this.staging.add(inside(this.dir, 'blobs', kind, file)));
  }

  /** Whether a blob is in the bundle with the size the manifest says. */
  async hasBlob(kind: 'maps' | 'library', name: string, bytes: number): Promise<boolean> {
    const file = kind === 'maps' ? `${name}.pmtiles` : name;
    const st = await stat(inside(this.dir, 'blobs', kind, file)).catch(() => null);
    return !!st?.isFile() && st.size === bytes;
  }
}
