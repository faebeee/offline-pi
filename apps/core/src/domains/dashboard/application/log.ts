// The dashboard's log, without Nest (tested in log.spec.ts): what happened
// on this outpost, newest first: the journal (every change as it happened,
// deletions and syncs included), and from before the journal began what the
// records themselves tell (each one's creation and its latest change); the
// Pi's power events and, for admins, the activity log.
import type { ActivityEntry } from '../../../platform/activity/activity.store';
import type { JournalEntry } from '../../../platform/journal/journal.store';
import type { BoardPost } from '../../board/domain/board.dto';
import type { MissionSummary } from '../../missions/domain/missions.dto';
import type { Poi } from '../../maps/domain/maps.dto';
import type { SupplyItem } from '../../supplies/domain/supplies.dto';
import type { PowerEvent } from '../../system/domain/snapshot.dto';
import { LOG_KINDS, type DashboardLogEntry } from '../domain/dashboard.dto';

/** How many lines the log shows. */
export const LOG_MAX = 40;
/** A change this soon after the creation is part of it (not a line of its own). */
export const SAME_CHANGE_S = 60;
/** Activities that would drown the rest (every login), left to the Users screen. */
const QUIET = new Set(['auth.login', 'auth.logout']);
const LOUD: Record<string, DashboardLogEntry['tone']> = { 'auth.login-failed': 'cau' };

export type Journal = { id: string; title: string; createdAt: number; updatedAt: number; by: string | null };

export type LogInput = {
  board: BoardPost[] | null;
  missions: (Journal & { status: MissionSummary['status'] })[] | null;
  notes: Journal[] | null;
  supplies: SupplyItem[] | null;
  places: Poi[] | null;
  /** power events (ms); null: not shown */
  power: PowerEvent[] | null;
  /** admins only; null otherwise */
  activity: ActivityEntry[] | null;
  /** the journal (newest first) and when it began (seconds); null: none */
  journal?: { since: number; entries: JournalEntry[] } | null;
};

/** Activities the journal tells as well (for everyone): left out of the log once it does. */
const IN_JOURNAL = new Set(['board.delete', 'supplies.delete', 'missions.delete', 'notes.delete', 'maps.delete-place']);
const KINDS = new Set<string>(LOG_KINDS);

const secs = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? Math.floor(t / 1000) : 0;
};

/** Every line, newest first, at most MAX. */
export function buildLog(input: LogInput, max = LOG_MAX): DashboardLogEntry[] {
  const out: DashboardLogEntry[] = [];
  // from the records: only what came before the journal began
  const since = input.journal?.since ?? Infinity;
  const add = (e: Omit<DashboardLogEntry, 'tone' | 'count'> & { tone?: DashboardLogEntry['tone'] }) => {
    if (e.kind === 'power' || e.kind === 'activity' || e.at < since) out.push({ tone: 'info', count: 1, ...e });
  };
  // a creation, and the latest change when it came later
  const both = (
    key: string, r: { createdAt: number; updatedAt: number }, created: Omit<DashboardLogEntry, 'id' | 'at' | 'tone' | 'count'>, updated: Omit<DashboardLogEntry, 'id' | 'at' | 'tone' | 'count'> & { tone?: DashboardLogEntry['tone'] },
  ) => {
    add({ id: `${key}:c`, at: r.createdAt, ...created });
    if (r.updatedAt - r.createdAt > SAME_CHANGE_S) add({ id: `${key}:u`, at: r.updatedAt, ...updated });
  };

  for (const p of input.board ?? []) {
    const by = p.author ?? p.createdBy ?? p.origin?.name ?? null;
    const link = `/board?post=${p.id}`;
    both(`post:${p.id}`, p, { kind: 'board.posted', title: p.title, by, detail: p.kind, link },
      p.done ? { kind: 'board.done', title: p.title, by: null, detail: p.kind, link, tone: 'ok' } : { kind: 'board.updated', title: p.title, by: null, detail: p.kind, link });
  }
  for (const m of input.missions ?? []) {
    const link = `/missions?id=${m.id}`;
    const tone = m.status === 'active' ? 'cau' : m.status === 'done' ? 'ok' : 'info';
    both(`mission:${m.id}`, m, { kind: 'mission.created', title: m.title, by: m.by, detail: null, link },
      { kind: 'mission.status', title: m.title, by: null, detail: m.status, link, tone });
  }
  for (const n of input.notes ?? []) {
    const link = `/notes?id=${n.id}`;
    both(`note:${n.id}`, n, { kind: 'note.created', title: n.title, by: n.by, detail: null, link }, { kind: 'note.updated', title: n.title, by: null, detail: null, link });
  }
  for (const i of input.supplies ?? []) {
    add({ id: `supply:${i.id}`, at: i.updatedAt, kind: 'supply.updated', title: i.name, by: null, detail: null, link: `/supplies?item=${i.id}`, tone: i.expired ? 'crit' : i.expiring || i.low ? 'cau' : 'info' });
  }
  for (const p of input.places ?? []) {
    both(`place:${p.id}`, { createdAt: secs(p.createdAt), updatedAt: secs(p.updatedAt) }, { kind: 'place.added', title: p.name, by: null, detail: null, link: `/maps?place=${p.id}` },
      { kind: 'place.updated', title: p.name, by: null, detail: null, link: `/maps?place=${p.id}` });
  }
  for (const e of input.power ?? []) {
    add({ id: `power:${e.t}:${e.kind}:${e.active}`, at: Math.floor(e.t / 1000), kind: 'power', title: '', by: null, detail: `${e.kind}:${e.active ? 'on' : 'off'}`, link: '/system', tone: e.active ? (e.kind === 'under-voltage' ? 'crit' : 'cau') : 'ok' });
  }
  for (const a of input.activity ?? []) {
    if (QUIET.has(a.action)) continue;
    if (IN_JOURNAL.has(a.action) && a.at / 1000 >= since) continue;
    add({ id: `activity:${a.seq}`, at: Math.floor(a.at / 1000), kind: 'activity', title: a.target, by: a.actor?.name ?? null, detail: a.action, link: null, tone: LOUD[a.action] ?? 'info' });
  }

  // the journal, without what this account doesn't see (places without Maps, the screens that are off)
  const shown = (e: JournalEntry) => {
    const area = e.kind === 'sync.received' ? (e.detail ?? '').split(':')[0] : e.kind.split('.')[0];
    if (area === 'place' || area === 'places') return input.places !== null;
    if (area === 'mission' || area === 'missions') return input.missions !== null;
    if (area === 'note' || area === 'notes') return input.notes !== null;
    if (area === 'supply') return input.supplies !== null;
    if (area === 'board') return input.board !== null;
    return true;
  };
  for (const e of input.journal?.entries ?? []) {
    if (!KINDS.has(e.kind) || !shown(e)) continue;
    out.push({ id: `journal:${e.seq}`, at: e.at, kind: e.kind as DashboardLogEntry['kind'], title: e.title, by: e.by?.name ?? null, detail: e.detail, tone: e.tone, link: e.link, count: e.count });
  }

  // the same second: the journal's later entry first
  const seq = (e: DashboardLogEntry) => (e.id.startsWith('journal:') ? Number(e.id.slice(8)) : 0);
  return out.sort((a, b) => b.at - a.at || seq(b) - seq(a) || a.id.localeCompare(b.id)).slice(0, max);
}
