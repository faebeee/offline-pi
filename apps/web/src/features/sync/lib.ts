import type { DatasetProfile, LocalItem, LocalItems, PreviewItem, RunState, SyncProfile } from "@outpost/api-client";
import type { StatusState } from "@outpost/ui/outpost.js";
import { bytes } from "../../app/format";
import { getLocale, translate } from "../../app/i18n";
import { syncMessages } from "./messages";

export const DATASETS = ["board", "supplies", "notes", "missions", "files", "maps", "library"] as const;
export type Dataset = (typeof DATASETS)[number];

/** Where each dataset's items come from (useSyncLocal), if it has a chooser. */
const ITEMS: Record<Dataset, keyof LocalItems | null> = {
  board: "kinds",
  supplies: null,
  notes: null,
  missions: null,
  files: "folders",
  maps: "regions",
  library: "books",
};

/** Label, one line on what is shared, and where its items come from (useSyncLocal). */
export function datasetInfo(d: Dataset): { label: string; hint: string; items: keyof LocalItems | null; itemsLabel: string } {
  const t = translate(syncMessages);
  const items = ITEMS[d];
  return {
    label: t(`ds.${d}`),
    hint: t(`hint.${d}`),
    items,
    itemsLabel: items ? t(`items.${d}` as "items.board") : "",
  };
}

export function datasetLabel(id: string): string {
  return (DATASETS as readonly string[]).includes(id) ? datasetInfo(id as Dataset).label : id;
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

const RUN_STATE: Record<RunState["state"], StatusState> = { running: "info", done: "ok", failed: "crit", cancelled: "off" };

export function runState(state: RunState["state"]): { state: StatusState; label: string } {
  return { state: RUN_STATE[state], label: translate(syncMessages)(`run.${state}`) };
}

export function runTitle(run: RunState): string {
  const t = translate(syncMessages);
  const name = run.peer?.name;
  if (run.kind === "export") return name ? t("exportFor", { name }) : t("export");
  if (run.kind === "import") return name ? t("importFrom", { name }) : t("import");
  return name ? t("syncWith", { name }) : t("sync");
}

const ACTION_STATE: Record<PreviewItem["action"], StatusState> = { new: "info", update: "info", conflict: "cau", merge: "ok", snapshot: "info" };

export function action(a: PreviewItem["action"]): { state: StatusState; label: string; hint: string } {
  const t = translate(syncMessages);
  return { state: ACTION_STATE[a], label: t(`act.${a}`), hint: t(`actHint.${a}`) };
}

export function localItemsFor(local: LocalItems | undefined, dataset: Dataset): LocalItem[] {
  const key = ITEMS[dataset];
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
  const t = translate(syncMessages);
  const full = fullProfile(p);
  const lower = (d: Dataset) => datasetInfo(d).label.toLocaleLowerCase(getLocale());
  const send = DATASETS.filter((d) => full[d].send).map((d) => {
    const items = full[d].items;
    return ITEMS[d] !== null && items ? `${lower(d)} (${items.length})` : lower(d);
  });
  const receive = DATASETS.filter((d) => full[d].receive).map(lower);
  return [
    send.length ? t("sends", { list: send.join(", ") }) : t("sendsNothing"),
    receive.length ? t("receives", { list: receive.join(", ") }) : t("receivesNothing"),
  ].join(" · ");
}
