// The dashboard's contract (GET /api/dashboard, every account): a digest of
// what matters now, read from the other domains. Sentences are made in the
// web app (translated) from the codes and numbers here.
import { BoardKinds, BoardPost } from '../../board/domain/board.dto';
import { MissionSummary } from '../../missions/domain/missions.dto';
import { SuppliesStatus, SupplyItem } from '../../supplies/domain/supplies.dto';

export const ATTENTION_KINDS = [
  'system.power',
  'system.disk',
  'system.temp',
  'system.memory',
  'supplies.expired',
  'supplies.water',
  'supplies.expiring',
  'supplies.low',
  'mission.active',
  'mission.soon',
  'board.needs',
] as const;
export type AttentionKind = (typeof ATTENTION_KINDS)[number];

/** Something that needs a look, most urgent first. */
export class AttentionItem {
  /** stable key, e.g. "supplies.expired" or "mission.active:<id>" */
  id!: string;
  kind!:
    | 'system.power'
    | 'system.disk'
    | 'system.temp'
    | 'system.memory'
    | 'supplies.expired'
    | 'supplies.water'
    | 'supplies.expiring'
    | 'supplies.low'
    | 'mission.active'
    | 'mission.soon'
    | 'board.needs';
  /** crit: act now; cau: soon; info: good to know */
  tone!: 'crit' | 'cau' | 'info';
  /** the number the sentence is about: a count, days of water, percent or °C (0 for a mission) */
  value!: number;
  /** a name the sentence mentions (a mission's title), else null */
  name!: string | null;
  /** a mission's start as entered (YYYY-MM-DDTHH:MM, the outpost's local time), else null */
  at!: string | null;
  /** where to look: a path in the web app, e.g. "/supplies" or "/missions?id=<id>" */
  link!: string;
}

export const LOG_KINDS = [
  'board.posted',
  'board.updated',
  'board.done',
  'board.reopened',
  'board.deleted',
  'mission.created',
  'mission.updated',
  'mission.status',
  'mission.deleted',
  'note.created',
  'note.updated',
  'note.deleted',
  'supply.added',
  'supply.updated',
  'supply.used',
  'supply.restocked',
  'supply.deleted',
  'place.added',
  'place.updated',
  'place.deleted',
  'sync.received',
  'power',
  'activity',
] as const;
export type LogKind = (typeof LOG_KINDS)[number];

/** One line of the log: something that happened on this outpost. */
export class DashboardLogEntry {
  /** stable key */
  id!: string;
  /** seconds since epoch */
  at!: number;
  kind!:
    | 'board.posted'
    | 'board.updated'
    | 'board.done'
    | 'board.reopened'
    | 'board.deleted'
    | 'mission.created'
    | 'mission.updated'
    | 'mission.status'
    | 'mission.deleted'
    | 'note.created'
    | 'note.updated'
    | 'note.deleted'
    | 'supply.added'
    | 'supply.updated'
    | 'supply.used'
    | 'supply.restocked'
    | 'supply.deleted'
    | 'place.added'
    | 'place.updated'
    | 'place.deleted'
    | 'sync.received'
    | 'power'
    | 'activity';
  /** what it is about: a post's, mission's, note's, item's or place's name; for "activity" its target */
  title!: string;
  /** who did it (an account or another outpost), when known */
  by!: string | null;
  /**
   * more about it: a post's kind (notice, need, ...), a mission's status,
   * what is left of a supply ("12 l"), how many notes went with a deleted
   * one, what a sync brought ("board:<new>:<changed>:<deleted>"), a power
   * event ("under-voltage:on"), an activity's action ("files.delete")
   */
  detail!: string | null;
  /** how often in a row (a note saved while typing, a supply used tap by tap) */
  count!: number;
  tone!: 'crit' | 'cau' | 'ok' | 'info';
  /** where to look in the web app, else null */
  link!: string | null;
}

/** One reading of the system view, with how it stands. */
export class DashboardCheck {
  id!: 'power' | 'temperature' | 'cpu' | 'memory' | 'disk' | 'internet' | 'modules';
  /** ok, cau, crit; off: no reading (not a Pi, check switched off) */
  tone!: 'ok' | 'cau' | 'crit' | 'off';
  /** volts, °C, percent; modules: how many run; internet: null */
  value!: number | null;
  /** modules: how many should run; else null */
  of!: number | null;
  /** internet: online, offline, checking, disabled; else null */
  state!: string | null;
}

/** A minute of the last hour (from the system history). */
export class DashboardPoint {
  /** ms since epoch */
  t!: number;
  cpu!: number | null;
  temp!: number | null;
  mem!: number | null;
}

/** How healthy the outpost's computer is. */
export class DashboardSystem {
  /** the worst of the checks */
  level!: 'ok' | 'cau' | 'crit';
  checks!: DashboardCheck[];
  uptimeSec!: number | null;
  /** the Pi reported under-voltage or throttling since it booted (null: not a Pi) */
  troubleSinceBoot!: boolean | null;
  /** power events in the last 24 hours */
  powerEvents!: number;
  /** the last hour, one point a minute */
  history!: DashboardPoint[];
}

export class DashboardBoard {
  /** pinned posts that are still open, then the newest open ones */
  posts!: BoardPost[];
  /** open and done posts per kind */
  kinds!: BoardKinds;
}

export class DashboardMissions {
  /** active, ready and planning missions: active first, then by start */
  open!: MissionSummary[];
  /** how many there are in all (open ones beyond the list included) */
  openCount!: number;
  /** how many of them are active */
  activeCount!: number;
}

export class DashboardSupplies {
  status!: SuppliesStatus;
  /** expired, then expiring (soonest first), then low items */
  urgent!: SupplyItem[];
}

/** The home screen's digest. A part is null when its screen isn't there (not installed, or admins only). */
export class Dashboard {
  /** this outpost's name (as other outposts see it) */
  name!: string;
  /** seconds since epoch, like every other time in the API */
  generatedAt!: number;
  attention!: AttentionItem[];
  /** the newest first */
  log!: DashboardLogEntry[];
  system!: DashboardSystem | null;
  board!: DashboardBoard | null;
  missions!: DashboardMissions | null;
  supplies!: DashboardSupplies | null;
}
