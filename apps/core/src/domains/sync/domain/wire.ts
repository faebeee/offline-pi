// What two instances (or a bundle) exchange. Not part of core's API for
// the web app: these travel between cores on /api/sync/peer/* and in a
// bundle's manifest.json.
import type { PoiChanges } from '../../maps/domain/maps.model';
import type { Region } from '../../maps/domain/maps.dto';
import type { SuppliesSettings, SuppliesStatus, SupplyItem } from '../../supplies/domain/supplies.dto';
import type { Dataset } from './sync.dto';

export const WIRE_VERSION = 1;

/** What the sender offers to one receiver: per dataset, which items (null = all). */
export type Offered = {
  instance: { id: string; name: string };
  version: number;
  datasets: Partial<Record<Dataset, { items: string[] | null }>>;
};

export type FileEntryWire = { path: string; size: number; mtime: number; sha256: string };
export type BookWire = { key: string; file: string; bytes: number };
export type RegionWire = Region;
/** The places people added on the map (POIs) changed since a seq; they travel with the maps dataset. */
export type PoiChangesWire = PoiChanges;
export type { NoteChanges as NoteChangesWire } from '../../notes/infrastructure/notes.store';
export type SuppliesSnapshot = { items: SupplyItem[]; settings: SuppliesSettings; status: SuppliesStatus };

/** A bundle's manifest.json. */
export type BundleManifest = {
  format: 'outpost-sync';
  version: number;
  instance: { id: string; name: string };
  /** ms since epoch */
  created: number;
  /** the paired instance it was made for (signed with that pairing's secret), or null */
  forPeer: string | null;
  offered: Offered;
  files: FileEntryWire[];
  regions: RegionWire[];
  books: BookWire[];
  /** sha256 of records/board.json, records/supplies.json and records/pois.json */
  records: Partial<Record<'board' | 'supplies' | 'pois' | 'notes' | 'missions', string>>;
};
