import { randomUUID } from 'node:crypto';
import { cleanDoc, emptyDoc, type DocNode } from '../../notes/infrastructure/note-doc';
import {
  CHECK_GROUPS,
  LOCAL_TIME,
  MISSION_STATUSES,
  RISK_LEVELS,
  WAYPOINT_KINDS,
  type ChecklistItem,
  type CommsChannel,
  type Risk,
  type TeamMember,
  type TimetableEntry,
  type Waypoint,
} from '../domain/missions.dto';

/** What a mission holds besides its id, owner and sync fields. */
export type MissionContent = {
  title: string;
  status: (typeof MISSION_STATUSES)[number];
  objective: string;
  start: string | null;
  end: string | null;
  area: string;
  briefing: DocNode;
  noteIds: string[];
  route: boolean;
  waypointList: Waypoint[];
  timetable: TimetableEntry[];
  team: TeamMember[];
  checklist: ChecklistItem[];
  comms: CommsChannel[];
  risks: Risk[];
};

export const LIMITS = { waypoints: 200, timetable: 300, team: 100, checklist: 500, comms: 50, risks: 100, notes: 50 };
const ID = /^[A-Za-z0-9_-]{1,64}$/;

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);
const id = (v: unknown) => (typeof v === 'string' && ID.test(v) ? v : randomUUID());
const time = (v: unknown) => (typeof v === 'string' && LOCAL_TIME.test(v) ? v : null);
const coord = (v: unknown, limit: number) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= limit ? v : null);
/** Cleaned entries, at most MAX; an id used twice gets a new one (references must be unique). */
const list = <T extends { id: string }>(v: unknown, max: number, clean: (x: Record<string, unknown>) => T | null): T[] => {
  const seen = new Set<string>();
  return (Array.isArray(v) ? v : [])
    .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
    .slice(0, max)
    .map(clean)
    .filter((x): x is T => x !== null)
    .map((x) => {
      if (seen.has(x.id)) x = { ...x, id: randomUUID() };
      seen.add(x.id);
      return x;
    });
};

export const emptyContent = (title: string): MissionContent => ({
  title: title || 'Untitled mission',
  status: 'planning',
  objective: '',
  start: null,
  end: null,
  area: '',
  briefing: emptyDoc(),
  noteIds: [],
  route: false,
  waypointList: [],
  timetable: [],
  team: [],
  checklist: [],
  comms: [],
  risks: [],
});

/**
 * The fields of RAW that are given, checked and cleaned (unknown keys
 * dropped, lengths and counts capped, references to waypoints and team
 * members that don't exist cleared). Used for requests and for missions
 * from another outpost alike. BASE fills what RAW leaves out.
 */
export function cleanContent(raw: Record<string, unknown>, base: MissionContent): MissionContent {
  const has = (k: string) => raw[k] !== undefined;
  const c: MissionContent = { ...base };
  if (has('title')) c.title = str(raw.title, 120) || 'Untitled mission';
  if (has('status')) c.status = oneOf(raw.status, MISSION_STATUSES, base.status);
  if (has('objective')) c.objective = str(raw.objective, 1000);
  if (has('start')) c.start = time(raw.start);
  if (has('end')) c.end = time(raw.end);
  if (has('area')) c.area = str(raw.area, 200);
  if (has('briefing')) c.briefing = cleanDoc(raw.briefing) ?? base.briefing;
  if (has('noteIds')) c.noteIds = [...new Set((Array.isArray(raw.noteIds) ? raw.noteIds : []).filter((n): n is string => typeof n === 'string' && /^[0-9a-f-]{36}$/.test(n)))].slice(0, LIMITS.notes);
  if (has('route')) c.route = raw.route === true;
  if (has('waypointList')) {
    c.waypointList = list(raw.waypointList, LIMITS.waypoints, (w) => {
      const lat = coord(w.lat, 90);
      const lon = coord(w.lon, 180);
      if (lat === null || lon === null) return null;
      return { id: id(w.id), name: str(w.name, 80) || 'Waypoint', kind: oneOf(w.kind, WAYPOINT_KINDS, 'other'), lat, lon, note: str(w.note, 500) };
    });
  }
  if (has('team')) {
    c.team = list(raw.team, LIMITS.team, (m) => {
      const name = str(m.name, 60);
      return name ? { id: id(m.id), name, role: str(m.role, 60), callsign: str(m.callsign, 30), contact: str(m.contact, 100) } : null;
    });
  }
  if (has('timetable')) {
    c.timetable = list(raw.timetable, LIMITS.timetable, (e) => {
      const at = time(e.at);
      const title = str(e.title, 120);
      if (!at || !title) return null;
      return {
        id: id(e.id), at, title,
        waypointId: typeof e.waypointId === 'string' ? e.waypointId : null,
        assigneeId: typeof e.assigneeId === 'string' ? e.assigneeId : null,
        done: e.done === true, note: str(e.note, 500),
      };
    }).sort((a, b) => a.at.localeCompare(b.at));
  }
  if (has('checklist')) {
    c.checklist = list(raw.checklist, LIMITS.checklist, (i) => {
      const text = str(i.text, 200);
      return text ? { id: id(i.id), text, group: oneOf(i.group, CHECK_GROUPS, 'task'), quantity: str(i.quantity, 20), done: i.done === true } : null;
    });
  }
  if (has('comms')) {
    c.comms = list(raw.comms, LIMITS.comms, (x) => {
      const label = str(x.label, 60);
      return label ? { id: id(x.id), label, value: str(x.value, 60), note: str(x.note, 200) } : null;
    });
  }
  if (has('risks')) {
    c.risks = list(raw.risks, LIMITS.risks, (r) => {
      const title = str(r.title, 120);
      return title ? { id: id(r.id), title, level: oneOf(r.level, RISK_LEVELS, 'medium'), mitigation: str(r.mitigation, 1000) } : null;
    });
  }
  // references into the lists must point at entries that exist
  const wps = new Set(c.waypointList.map((w) => w.id));
  const members = new Set(c.team.map((m) => m.id));
  c.timetable = c.timetable.map((e) => ({ ...e, waypointId: e.waypointId && wps.has(e.waypointId) ? e.waypointId : null, assigneeId: e.assigneeId && members.has(e.assigneeId) ? e.assigneeId : null }));
  return c;
}
