import type { Mission, MissionSummary, Risk, Waypoint, ChecklistItem } from "@outpost/api-client";
import type { StatusState } from "@outpost/ui/outpost.js";
import { translate } from "../../app/i18n";
import { missionsMessages } from "./messages";

const t = () => translate(missionsMessages);

export type MissionStatus = MissionSummary["status"];
export type WaypointKind = Waypoint["kind"];
export type CheckGroup = ChecklistItem["group"];
export type RiskLevel = Risk["level"];

/** The order of the list: what is going on first. */
export const STATUSES: readonly MissionStatus[] = ["active", "ready", "planning", "done", "cancelled"];
/** The order of the segmented control: the way a mission goes. */
export const STATUS_FLOW: readonly MissionStatus[] = ["planning", "ready", "active", "done", "cancelled"];

/** Badge per status: neutral ones carry a neutral icon, never colour alone. */
export const STATUS_INFO: Record<MissionStatus, { readonly label: string; cls: string; icon: string }> = {
  planning: { get label() { return t()("status.planning"); }, cls: "", icon: "edit" },
  ready: { get label() { return t()("status.ready"); }, cls: "badge-info", icon: "info" },
  active: { get label() { return t()("status.active"); }, cls: "badge-ok", icon: "ok" },
  done: { get label() { return t()("status.done"); }, cls: "", icon: "ok" },
  cancelled: { get label() { return t()("status.cancelled"); }, cls: "", icon: "close" },
};

export const KINDS: readonly WaypointKind[] = ["meeting", "objective", "camp", "water", "danger", "other"];
/**
 * Label and the letter shown in the marker (shape + letter + word, not colour alone).
 * The letter stays the same in every language (it is the marker's shape); the label is translated when read.
 */
const kind = (k: WaypointKind, letter: string) => ({ get label() { return t()(`kind.${k}`); }, letter });
export const KIND_INFO: Record<WaypointKind, { readonly label: string; letter: string }> = {
  meeting: kind("meeting", "M"),
  objective: kind("objective", "O"),
  camp: kind("camp", "C"),
  water: kind("water", "W"),
  danger: kind("danger", "!"),
  other: kind("other", "·"),
};

export const GROUPS: readonly CheckGroup[] = ["gear", "task", "other"];
export const GROUP_LABEL: Record<CheckGroup, string> = {
  get gear() { return t()("group.gear"); },
  get task() { return t()("group.task"); },
  get other() { return t()("group.other"); },
};

export const LEVELS: readonly RiskLevel[] = ["low", "medium", "high"];
const level = (l: RiskLevel, state: StatusState) => ({ get label() { return t()(`level.${l}`); }, state });
export const LEVEL_INFO: Record<RiskLevel, { readonly label: string; state: StatusState }> = {
  low: level("low", "info"),
  medium: level("medium", "cau"),
  high: level("high", "crit"),
};

/** What core keeps per mission (missions.model.ts LIMITS). */
export const LIMITS = { waypoints: 200, timetable: 300, team: 100, checklist: 500, comms: 50, risks: 100, notes: 50 };

/** core's title for a mission without one (stored in English; compared, never shown) */
export const UNTITLED = "Untitled mission";
/** What a mission without a title is called on screen, in the current language. */
export const untitled = () => t()("untitled");
export const titleOf = (m: { title: string }) => {
  const title = m.title.trim();
  return !title || title === UNTITLED ? untitled() : title;
};

/**
 * A new entry id (letters, digits, - and _). crypto.randomUUID() only exists
 * in secure contexts (HTTPS, localhost); the Pi is usually opened over plain
 * HTTP on the LAN, so fall back to getRandomValues, which works everywhere.
 */
export function newId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Now as local "YYYY-MM-DDTHH:MM", comparable with mission times as strings. */
export function localNow(d = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** "2026-12-01T08:00" as "2026-12-01 08:00" (local time, as entered). */
export function fmtTime(t: string | null | undefined): string {
  return t ? t.replace("T", " ") : "";
}

/** "2026-12-01 08:00–17:00", "2026-12-01 08:00–2026-12-02 12:00", "From …", "Until …", "". */
export function fmtRange(start: string | null, end: string | null): string {
  if (start && end) {
    const sameDay = start.slice(0, 10) === end.slice(0, 10);
    return `${fmtTime(start)}–${sameDay ? end.slice(11) : fmtTime(end)}`;
  }
  if (start) return t()("from", { time: fmtTime(start) });
  if (end) return t()("until", { time: fmtTime(end) });
  return "";
}

/** "3 waypoints · 5 steps · 4/9 checked" (only what the mission has). */
export function countsLine(m: Pick<MissionSummary, "waypoints" | "steps" | "checked" | "checks">): string {
  const parts: string[] = [];
  if (m.waypoints) parts.push(t()("waypoints", { count: m.waypoints }));
  if (m.steps) parts.push(t()("steps", { count: m.steps }));
  if (m.checks) parts.push(t()("checked", { done: m.checked, total: m.checks }));
  return parts.join(" · ");
}

/** Missions grouped by status, in list order. */
export function groupByStatus<T extends { status: MissionStatus }>(list: T[]): { status: MissionStatus; items: T[] }[] {
  return STATUSES.map((status) => ({ status, items: list.filter((m) => m.status === status) }));
}

/** The editable part of a mission: what the editor keeps and sends. */
export const FIELDS = [
  "title",
  "status",
  "objective",
  "start",
  "end",
  "area",
  "briefing",
  "noteIds",
  "route",
  "waypointList",
  "timetable",
  "team",
  "checklist",
  "comms",
  "risks",
  "sync",
] as const;
export type Field = (typeof FIELDS)[number];
export type Draft = Pick<Mission, Field>;

export function pick(m: Mission): Draft {
  const d = {} as Record<Field, unknown>;
  for (const f of FIELDS) d[f] = m[f];
  return d as Draft;
}

/** Per field, its JSON (to find what changed). */
export function snapshot(d: Draft): Record<Field, string> {
  const s = {} as Record<Field, string>;
  for (const f of FIELDS) s[f] = JSON.stringify(d[f]);
  return s;
}

/** Last chosen section, per browser. */
const TAB_KEY = "outpost.missions.tab";
export function loadTab<T extends string>(tabs: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(TAB_KEY);
    return tabs.includes(v as T) ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}
export function saveTab(tab: string) {
  try {
    localStorage.setItem(TAB_KEY, tab);
  } catch {
    // private mode or blocked storage: just not remembered
  }
}

/** Moves the entry at FROM by DELTA places (up -1, down +1). */
export function move<T>(list: T[], from: number, delta: number): T[] {
  const to = from + delta;
  if (from < 0 || to < 0 || to >= list.length) return list;
  const next = [...list];
  const [x] = next.splice(from, 1);
  if (x !== undefined) next.splice(to, 0, x);
  return next;
}

/** Timetable order (core sorts the same way). */
export const byTime = <T extends { at: string }>(list: T[]): T[] => [...list].sort((a, b) => a.at.localeCompare(b.at));
