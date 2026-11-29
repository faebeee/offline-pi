import type { DatasetProfile, LocalItem, LocalItems, PreviewItem, RunState, SyncProfile } from "@outpost/api-client";
import type { StatusState } from "@outpost/ui/outpost.js";
import { bytes } from "@outpost/ui/outpost.js";

export const DATASETS = ["board", "supplies", "notes", "missions", "files", "maps", "library"] as const;
export type Dataset = (typeof DATASETS)[number];

/** Label, one line on what is shared, and where its items come from (useSyncLocal). */
export const DATASET_INFO: Record<Dataset, { label: string; hint: string; items: keyof LocalItems | null; itemsLabel: string }> = {
  board: { label: "Board", hint: "Posts on the notice board.", items: "kinds", itemsLabel: "Kinds" },
  supplies: { label: "Supplies", hint: "The stock list, shown read only on the other device.", items: null, itemsLabel: "" },
  notes: { label: "Notes", hint: "Notes marked \"Share with paired outposts\".", items: null, itemsLabel: "" },
  missions: { label: "Missions", hint: "Missions marked \"Share with paired outposts\".", items: null, itemsLabel: "" },
  files: { label: "Files", hint: "The shared folder. Deleted files are not synced.", items: "folders", itemsLabel: "Folders" },
  maps: { label: "Maps", hint: "Offline map regions, downloaded in the background.", items: "regions", itemsLabel: "Regions" },
  library: { label: "Library", hint: "Books, downloaded in the background.", items: "books", itemsLabel: "Books" },
};

export function datasetLabel(id: string): string {
  return DATASET_INFO[id as Dataset]?.label ?? id;
}

/** "1.4 GB", or "" for unknown sizes. */
export function size(n: number | null | undefined): string {
  return n == null ? "" : bytes(n);
}

/** "1.4 / 2.3 GB": the unit once when both sides share it. */
export function amount(done: number, total: number): string {
  const a = bytes(done);
  const b = bytes(total);
  const unitA = a.split(" ")[1];
  const unitB = b.split(" ")[1];
  return unitA === unitB ? `${a.split(" ")[0]} / ${b}` : `${a} / ${b}`;
}

/** "ABCD-EFGH": easier to read out and type. */
export function formatCode(code: string): string {
  return code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

/** 61000 -> "1:01" */
export function countdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** The first characters of an instance id, enough to tell two apart. */
export function shortId(id: string): string {
  return id.replace(/-/g, "").slice(0, 8).toUpperCase();
}

export const isRunning = (run: RunState | null | undefined) => run?.state === "running";

export const RUN_STATE: Record<RunState["state"], { state: StatusState; label: string }> = {
  running: { state: "info", label: "Running" },
  done: { state: "ok", label: "Done" },
  failed: { state: "crit", label: "Failed" },
  cancelled: { state: "off", label: "Cancelled" },
};

export function runTitle(run: RunState): string {
  const name = run.peer?.name;
  if (run.kind === "export") return name ? `Export for ${name}` : "Export";
  if (run.kind === "import") return name ? `Import from ${name}` : "Import";
  return name ? `Sync with ${name}` : "Sync";
}

export const ACTION: Record<PreviewItem["action"], { state: StatusState; label: string; hint: string }> = {
  new: { state: "info", label: "New", hint: "Not here yet" },
  update: { state: "info", label: "Newer", hint: "Newer than the copy here" },
  conflict: { state: "cau", label: "Conflict", hint: "Changed on both sides: kept as a copy named \"(from <device>)\"" },
  merge: { state: "ok", label: "Merge", hint: "Records merged with the ones here" },
  snapshot: { state: "info", label: "Snapshot", hint: "Replaces the last copy from that device" },
};

export function localItemsFor(local: LocalItems | undefined, dataset: Dataset): LocalItem[] {
  const key = DATASET_INFO[dataset].items;
  return key && local ? local[key] : [];
}

/** A profile with every dataset present (core always sends them, but be safe). */
export function fullProfile(p: SyncProfile): SyncProfile {
  const off: DatasetProfile = { send: false, receive: false, items: null };
  return {
    board: p.board ?? off,
    supplies: p.supplies ?? off,
    notes: p.notes ?? off,
    missions: p.missions ?? off,
    files: p.files ?? off,
    maps: p.maps ?? off,
    library: p.library ?? off,
  };
}

/** "Sends board, files · receives maps" */
export function profileSummary(p: SyncProfile): string {
  const full = fullProfile(p);
  const send = DATASETS.filter((d) => full[d].send).map((d) => {
    const items = full[d].items;
    return DATASET_INFO[d].items !== null && items ? `${DATASET_INFO[d].label.toLowerCase()} (${items.length})` : DATASET_INFO[d].label.toLowerCase();
  });
  const receive = DATASETS.filter((d) => full[d].receive).map((d) => DATASET_INFO[d].label.toLowerCase());
  const parts = [send.length ? `Sends ${send.join(", ")}` : "Sends nothing", receive.length ? `receives ${receive.join(", ")}` : "receives nothing"];
  return parts.join(" · ");
}
