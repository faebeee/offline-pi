// The sync domain's contract: pairing with another outpost, choosing what
// is shared with it, previewing and running a sync, and bundles (export to
// a folder, import from one). See docs/03-modules/15-sync.md.
import { Transform } from 'class-transformer';
import { IsArray, IsBoolean, IsIn, IsObject, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export const DATASETS = ['board', 'supplies', 'files', 'maps', 'library', 'notes', 'missions'] as const;
export type Dataset = (typeof DATASETS)[number];

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class SyncInstance {
  /** the instance id (random, made once per install) */
  id!: string;
  /** its display name */
  name!: string;
}

/** What is shared with a peer, for one dataset. */
export class DatasetProfile {
  /** this instance gives it to the peer */
  send!: boolean;
  /** this instance takes it from the peer */
  receive!: boolean;
  /**
   * What is sent: board kinds, Files folders, region names or book keys;
   * null = all of it. Ignored for supplies.
   */
  items!: string[] | null;
}

export class SyncProfile {
  board!: DatasetProfile;
  supplies!: DatasetProfile;
  files!: DatasetProfile;
  maps!: DatasetProfile;
  library!: DatasetProfile;
  /** the notes marked "share" (per note); items unused */
  notes!: DatasetProfile;
  /** the missions marked "share" (per mission); items unused */
  missions!: DatasetProfile;
}

export class LastSync {
  /** ms since epoch */
  at!: number;
  ok!: boolean;
  /** e.g. "3 posts, 1 region" */
  summary!: string;
  error!: string | null;
  /** started by itself (automatic sync), not by someone pressing Sync now */
  auto!: boolean;
}

export class PeerView {
  id!: string;
  name!: string;
  /** where this instance reaches it, e.g. http://10.42.0.1:8080 */
  url!: string;
  /** ms since epoch */
  pairedAt!: number;
  profile!: SyncProfile;
  /** sync automatically whenever this device sees it (off: only by hand) */
  auto!: boolean;
  /** when it was last reachable or got in touch (ms since epoch, since core started), null: not seen */
  lastSeen!: number | null;
  /** the last sync this instance ran with it, or that it ran with this one */
  lastSync!: LastSync | null;
  /** it announces itself on the network now (discovery; says nothing about who it is) */
  nearby!: boolean;
}

/**
 * An outpost heard on the local network (discovery, multicast DNS). Anyone
 * on the network can announce anything: it is a suggestion of an address
 * to pair with, not proof of who it is.
 */
export class NearbyOutpost {
  /** its instance id, as announced */
  id!: string;
  /** the name it announces */
  name!: string;
  /** its Outpost version, null when it didn't say */
  version!: string | null;
  /** the same version as this device (sync needs that) */
  sameVersion!: boolean;
  /** the address to pair with, e.g. http://10.42.0.1:8080 */
  url!: string;
  /** every address it announced */
  addresses!: string[];
  /** paired with this device already */
  paired!: boolean;
  /** last heard (ms since epoch) */
  lastSeen!: number;
}

export class NearbyList {
  /** on: announcing and listening; off: SYNC_DISCOVERY=false; failed: port 5353 can't be used here */
  discovery!: 'on' | 'off' | 'failed';
  outposts!: NearbyOutpost[];
}

export class PairCode {
  /** 8 characters, to type on the other instance */
  code!: string;
  /** ms since epoch */
  expiresAt!: number;
}

export class RunResult {
  dataset!: string;
  /** e.g. "2 new, 1 changed" */
  summary!: string;
}

export class RunState {
  id!: string;
  /** peer: a sync with a paired instance; import / export: a bundle */
  kind!: 'peer' | 'import' | 'export';
  /** started by itself (automatic sync with a peer), not by an admin */
  auto!: boolean;
  state!: 'running' | 'done' | 'failed' | 'cancelled';
  /** the other side (peer, or the bundle's instance) */
  peer!: SyncInstance | null;
  /** what it does now */
  stage!: string;
  dataset!: string | null;
  item!: string | null;
  /** progress of the current item */
  bytes!: number | null;
  total!: number | null;
  /** ms since epoch */
  startedAt!: number;
  finishedAt!: number | null;
  results!: RunResult[];
  error!: string | null;
  /** the last lines of its log */
  log!: string[];
  /** export: the bundle's folder in Files */
  path!: string | null;
}

export class SyncStatus {
  instance!: SyncInstance;
  peers!: PeerView[];
  /** the running or last run (since core started) */
  run!: RunState | null;
  /** an open pairing code of this instance */
  pairCode!: PairCode | null;
}

export class PreviewItem {
  /** "<dataset>:<name>", for skip */
  id!: string;
  dataset!: string;
  name!: string;
  label!: string;
  /** new: not here yet; update: newer than here; conflict: kept as a copy; merge: records merged; snapshot: replaces the last copy */
  action!: 'new' | 'update' | 'conflict' | 'merge' | 'snapshot';
  bytes!: number | null;
}

export class PreviewDataset {
  dataset!: string;
  /** the other side offers it */
  offered!: boolean;
  /** this side takes it (its profile, or always for a bundle) */
  receiving!: boolean;
  /** e.g. "2 new regions, 1.3 GB" */
  summary!: string;
  items!: PreviewItem[];
  /** bytes to transfer */
  bytes!: number;
  /** free space where it goes, null when unknown */
  freeBytes!: number | null;
  /** false: not enough free space */
  enough!: boolean;
}

export class SyncPreview {
  source!: SyncInstance;
  /** bundle: signed by a paired instance (true), unsigned or from an unknown one (false); null for a peer */
  verified!: boolean | null;
  datasets!: PreviewDataset[];
  warnings!: string[];
}

export class LocalItem {
  id!: string;
  label!: string;
  bytes!: number | null;
}

/** What this instance has to choose from when deciding what it sends. */
export class LocalItems {
  kinds!: LocalItem[];
  folders!: LocalItem[];
  regions!: LocalItem[];
  books!: LocalItem[];
}

// ---------------------------------------------------------- requests ----

export class RenameInstanceRequest {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  name!: string;
}

export class AddPeerRequest {
  /** the other instance's address: "10.42.0.1", "10.42.0.1:8080" or "http://outpost.local:8080" */
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  url!: string;

  /** the pairing code it shows */
  @Transform(({ value }) => (typeof value === 'string' ? value.replace(/[\s-]/g, '').toUpperCase() : value))
  @IsString()
  @Matches(/^[A-Z0-9]{8}$/, { message: 'The code has 8 letters and digits.' })
  code!: string;
}

export class UpdateProfileRequest {
  /** per dataset: send, receive, items (checked by the service) */
  @IsObject()
  profile!: SyncProfile;
}

export class SetAutoRequest {
  /** true: sync whenever the devices see each other; false: only by hand */
  @IsBoolean()
  auto!: boolean;
}

export class RunRequest {
  /** preview item ids to leave out this time */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  skip?: string[];
}

export class ImportRequest {
  /** a bundle folder: in Files ("Sync/outpost-sync-...") or an absolute path on the Pi (a USB drive) */
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(1024)
  path!: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  skip?: string[];
}

export class ExportRequest {
  /** export what this instance sends to that peer (its profile), signed for it */
  @IsOptional()
  @IsString()
  peerId?: string;

  /** without peerId: the datasets to export, all of each */
  @IsOptional()
  @IsArray()
  @IsIn(DATASETS, { each: true })
  datasets?: ('board' | 'supplies' | 'files' | 'maps' | 'library' | 'notes' | 'missions')[];
}
