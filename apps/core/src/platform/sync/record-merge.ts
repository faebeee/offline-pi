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

/** At most this many tombstones per store; beyond it the oldest go first. */
export const MAX_TOMBSTONES = 20_000;

/**
 * A remote tombstone's deletion time (unix seconds), never in the future:
 * one dated years ahead would otherwise never be purged.
 */
export function remoteDeletedAt(v: unknown, nowSeconds = Math.floor(Date.now() / 1000)): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(Math.floor(v), nowSeconds) : nowSeconds;
}

/**
 * The tombstones worth keeping: younger than SYNC_TOMBSTONE_DAYS and at most
 * MAX_TOMBSTONES (the newest), so another outpost can't grow the file
 * without end by sending deletions of records that never existed here.
 */
export function pruneTombstones<T extends { deletedAt: number }>(tombs: T[], nowSeconds = Math.floor(Date.now() / 1000), max = MAX_TOMBSTONES): T[] {
  const cutoff = nowSeconds - tombstoneMaxAgeSeconds();
  const kept = tombs.filter((t) => t.deletedAt >= cutoff);
  if (kept.length <= max) return kept;
  return [...kept].sort((a, b) => b.deletedAt - a.deletedAt).slice(0, max);
}

/** The JSON size of a value in bytes (UTF-16 length; close enough for budgets). */
export function jsonSize(v: unknown): number {
  return JSON.stringify(v)?.length ?? 0;
}
