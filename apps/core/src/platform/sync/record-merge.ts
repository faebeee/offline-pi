import { compareHlc, type Hlc } from '../instance/hlc';

/**
 * The fields every syncable record (a board post, later a supply item)
 * carries besides its content. `uid` is the same on every instance,
 * `origin` the instance that created it, `hlc` the clock of its last
 * change, `seq` this instance's change counter when it last changed here
 * (the cursor of "changes since").
 */
export type SyncMeta = {
  uid: string;
  origin: string;
  originName: string;
  hlc: Hlc;
  seq: number;
};

/** A deleted record, remembered so a sync doesn't bring it back. */
export type Tombstone = {
  uid: string;
  origin: string;
  hlc: Hlc;
  seq: number;
  /** unix seconds, for purging */
  deletedAt: number;
};

/**
 * Whether REMOTE (a record or a tombstone from another instance) replaces
 * what this instance has (LOCAL, a record or tombstone, or nothing): the
 * later HLC wins. Equal HLCs are the same change.
 */
export function remoteWins(local: { hlc: Hlc } | undefined, remote: { hlc: Hlc }): boolean {
  return !local || compareHlc(remote.hlc, local.hlc) > 0;
}

/** Tombstones older than this are dropped (SYNC_TOMBSTONE_DAYS, default 180). */
export function tombstoneMaxAgeSeconds(): number {
  return Math.max(1, Number(process.env.SYNC_TOMBSTONE_DAYS) || 180) * 86_400;
}
