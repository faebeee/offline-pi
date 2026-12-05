import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Subject } from 'rxjs';
import type { SessionUser } from '../../../platform/auth/auth.service';
import { hlcFromSeconds, plausibleHlc } from '../../../platform/instance/hlc';
import { InstanceService } from '../../../platform/instance/instance.service';
import { ByteBudget } from '../../../platform/storage/byte-budget';
import { JsonFile } from '../../../platform/storage/json-file';
import { jsonSize, pruneTombstones, remoteDeletedAt, remoteWins, type SyncMeta, type Tombstone } from '../../../platform/sync/record-merge';
import type { CreateMissionRequest, Mission, MissionsChanged, MissionSummary, MissionWaypoint, UpdateMissionRequest } from '../domain/missions.dto';
import { cleanContent, emptyContent, type MissionContent } from './missions.model';

export const MAX_MISSIONS = 500;
const MAX_BYTES = 500_000;
/** all missions together (MISSIONS_MAX_MB): 500 at their own limit would not fit in one JSON file */
const DEFAULT_MAX_MB = 32;
const FULL = 'The missions are full (MISSIONS_MAX_MB). Delete or shorten old ones first.';
/** a mission's share of missions.json besides its content */
const OVERHEAD = 400;

type StoredMission = MissionContent & {
  id: string;
  sync: boolean;
  createdBy: { id: string; name: string } | null;
  createdAt: number;
  updatedAt: number;
} & Omit<SyncMeta, 'uid'>;

type Stored = { seq: number; missions: StoredMission[]; tombstones: Tombstone[] };

/** A mission as another outpost gets it. */
export type SyncMission = MissionContent & Pick<StoredMission, 'id' | 'createdAt' | 'updatedAt' | 'origin' | 'originName' | 'hlc'>;
export type MissionChanges = { missions: SyncMission[]; tombstones: Omit<Tombstone, 'seq'>[]; next: number; more: boolean };
export type ApplyResult = { added: number; updated: number; deleted: number; skipped: number };

const now = () => Math.floor(Date.now() / 1000);
const ID = /^[0-9a-f-]{36}$/;
const STATUS_ORDER = { active: 0, ready: 1, planning: 2, done: 3, cancelled: 4 } as const;

const content = (m: StoredMission): MissionContent => ({
  title: m.title, status: m.status, objective: m.objective, start: m.start, end: m.end, area: m.area,
  briefing: m.briefing, noteIds: m.noteIds, route: m.route, waypointList: m.waypointList,
  timetable: m.timetable, team: m.team, checklist: m.checklist, comms: m.comms, risks: m.risks,
});

/**
 * The missions, kept by core in CORE_DATA_DIR/missions.json. Held in
 * memory, every change saved at once; changes$ tells Socket.IO /missions.
 * Every write goes through cleanContent (missions.model.ts).
 *
 * Syncable per mission like notes: only missions with `sync` on are offered
 * and take changes from another outpost; the later HLC wins for the whole
 * mission; deleting a shared one leaves a tombstone.
 */
@Injectable()
export class MissionsStore implements OnModuleInit {
  private readonly logger = new Logger('MissionsStore');
  private readonly file = JsonFile.inDataDir<Partial<Stored>>('missions.json', () => ({}));
  private data: Stored = { seq: 0, missions: [], tombstones: [] };
  readonly changes$ = new Subject<MissionsChanged>();
  private readonly budget = ByteBudget.fromEnv('MISSIONS_MAX_MB', DEFAULT_MAX_MB);

  constructor(private readonly instance: InstanceService) {}

  async onModuleInit(): Promise<void> {
    const raw = await this.file.load();
    const missions = (Array.isArray(raw.missions) ? raw.missions : []).filter((m) => typeof m?.id === 'string' && ID.test(m.id));
    const tombstones = Array.isArray(raw.tombstones) ? raw.tombstones.filter((t) => typeof t?.uid === 'string') : [];
    for (const m of missions) {
      Object.assign(m, cleanContent(m as unknown as Record<string, unknown>, emptyContent(m.title)));
      m.hlc ||= hlcFromSeconds(m.updatedAt || 0, this.instance.id);
      m.origin ||= this.instance.id;
      m.originName ||= this.instance.name;
      this.instance.receive(m.hlc);
    }
    const seq = Math.max(Number(raw.seq) || 0, ...missions.map((m) => m.seq || 0), ...tombstones.map((t) => t.seq || 0));
    this.data = { seq, missions, tombstones };
    this.budget.clear();
    for (const m of missions) this.budget.set(m.id, jsonSize(content(m)) + OVERHEAD);
    if (missions.length) this.logger.log(`Loaded ${missions.length} missions from ${this.file.path}`);
  }

  private summary(m: StoredMission): MissionSummary {
    return {
      id: m.id, title: m.title, status: m.status, objective: m.objective, start: m.start, end: m.end,
      sync: m.sync, updatedAt: m.updatedAt,
      origin: m.origin === this.instance.id ? null : { id: m.origin, name: m.originName },
      waypoints: m.waypointList.length, steps: m.timetable.length,
      checked: m.checklist.filter((i) => i.done).length, checks: m.checklist.length,
    };
  }

  private view(m: StoredMission, user: SessionUser | undefined): Mission {
    return {
      ...this.summary(m),
      area: m.area, briefing: m.briefing as unknown as Record<string, unknown>, noteIds: m.noteIds, route: m.route,
      waypointList: m.waypointList, timetable: m.timetable, team: m.team, checklist: m.checklist, comms: m.comms, risks: m.risks,
      createdAt: m.createdAt, createdBy: m.createdBy?.name ?? null,
      canDelete: this.owns(m, user),
      canShare: this.owns(m, user),
    };
  }

  /** Active first, then ready, planning, done, cancelled; by start, then title. */
  list(): MissionSummary[] {
    return [...this.data.missions]
      .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || (a.start ?? '9').localeCompare(b.start ?? '9') || a.title.localeCompare(b.title))
      .map((m) => this.summary(m));
  }

  /** When each mission was made and last changed, and by whom: the dashboard's log. */
  journal(): { id: string; title: string; status: MissionSummary['status']; createdAt: number; updatedAt: number; by: string | null }[] {
    return this.data.missions.map((m) => ({
      id: m.id, title: m.title, status: m.status, createdAt: m.createdAt, updatedAt: m.updatedAt,
      by: m.createdBy?.name ?? (m.origin === this.instance.id ? null : m.originName),
    }));
  }

  /** The waypoints of every open mission (planning, ready, active): the Maps screen's mission layer. */
  waypoints(): MissionWaypoint[] {
    return this.data.missions
      .filter((m) => m.status === 'planning' || m.status === 'ready' || m.status === 'active')
      .flatMap((m) =>
        m.waypointList.map((w, index) => ({ missionId: m.id, missionTitle: m.title, status: m.status, index, route: m.route, ...w })),
      );
  }

  get(id: string, user: SessionUser | undefined): Mission {
    return this.view(this.find(id), user);
  }

  private tooBig(c: MissionContent): boolean {
    return jsonSize(c) > MAX_BYTES;
  }

  private add(c: MissionContent, sync: boolean, user: SessionUser | undefined): StoredMission {
    if (this.data.missions.length >= MAX_MISSIONS) throw new ConflictException(`There are ${MAX_MISSIONS} missions already. Delete old ones first.`);
    const size = jsonSize(c) + OVERHEAD;
    const id = randomUUID();
    if (!this.budget.fits(id, size)) throw new ConflictException(FULL);
    const t = now();
    const m: StoredMission = {
      ...c, id, sync,
      createdBy: user ? { id: user.id, name: user.username } : null, createdAt: t, updatedAt: t,
      origin: this.instance.id, originName: this.instance.name, hlc: this.instance.now(), seq: ++this.data.seq,
    };
    this.data.missions.push(m);
    this.budget.set(id, size);
    return m;
  }

  async create(body: CreateMissionRequest, user: SessionUser | undefined): Promise<Mission> {
    const m = this.add(emptyContent(body.title), body.sync ?? false, user);
    await this.save([m.id]);
    return this.view(m, user);
  }

  /**
   * A copy to plan a similar mission: everything but the times, done marks
   * and status, which start over; not shared until switched on.
   */
  async duplicate(id: string, user: SessionUser | undefined): Promise<Mission> {
    const src = this.find(id);
    const c = structuredClone(content(src));
    c.title = `${src.title} (copy)`.slice(0, 120);
    c.status = 'planning';
    c.start = c.end = null;
    c.timetable = c.timetable.map((e) => ({ ...e, done: false }));
    c.checklist = c.checklist.map((i) => ({ ...i, done: false }));
    const m = this.add(c, false, user);
    await this.save([m.id]);
    return this.view(m, user);
  }

  /** An admin or whoever created M (a mission from another outpost: an admin's). */
  private owns(m: StoredMission, user: SessionUser | undefined): boolean {
    return !!user && (user.role === 'admin' || (!!m.createdBy && m.createdBy.id === user.id));
  }

  async update(id: string, body: UpdateMissionRequest, user: SessionUser | undefined): Promise<Mission> {
    const m = this.find(id);
    // sharing sends the mission to other outposts: the creator's (or an admin's) call
    if (body.sync !== undefined && body.sync !== m.sync && !this.owns(m, user)) {
      throw new ForbiddenException('Only an admin or whoever created it can change who this mission is shared with.');
    }
    const c = cleanContent(body as unknown as Record<string, unknown>, content(m));
    if (this.tooBig(c)) throw new BadRequestException('The mission is too big. Shorten the briefing or the lists.');
    const size = jsonSize(c) + OVERHEAD;
    if (!this.budget.fits(m.id, size)) throw new ConflictException(FULL);
    Object.assign(m, c);
    this.budget.set(m.id, size);
    if (body.sync !== undefined) m.sync = body.sync;
    m.updatedAt = now();
    m.hlc = this.instance.now();
    m.seq = ++this.data.seq;
    await this.save([m.id]);
    return this.view(m, user);
  }

  async remove(id: string, user: SessionUser | undefined): Promise<void> {
    const m = this.find(id);
    if (!this.owns(m, user)) throw new ForbiddenException('Only an admin or whoever created it can delete this mission.');
    this.data.missions = this.data.missions.filter((x) => x !== m);
    this.budget.delete(m.id);
    if (m.sync) this.data.tombstones.push({ uid: m.id, origin: m.origin, hlc: this.instance.now(), seq: ++this.data.seq, deletedAt: now() });
    await this.save([], [id]);
  }

  // ------------------------------------------------------------- sync ----

  changes(since: number, limit = 50): MissionChanges {
    type Item = { seq: number; m?: StoredMission; t?: Tombstone };
    const items: Item[] = [
      ...this.data.missions.filter((m) => m.sync && m.seq > since).map((m) => ({ seq: m.seq, m })),
      ...this.data.tombstones.filter((t) => t.seq > since).map((t) => ({ seq: t.seq, t })),
    ].sort((a, b) => a.seq - b.seq);
    const page = items.slice(0, limit);
    const more = items.length > page.length;
    return {
      missions: page.filter((i) => i.m).map(({ m }) => ({ ...content(m!), id: m!.id, createdAt: m!.createdAt, updatedAt: m!.updatedAt, origin: m!.origin, originName: m!.originName, hlc: m!.hlc })),
      tombstones: page.filter((i) => i.t).map(({ t }) => ({ uid: t!.uid, origin: t!.origin, hlc: t!.hlc, deletedAt: t!.deletedAt })),
      next: more ? page[page.length - 1].seq : Math.max(since, this.data.seq),
      more,
    };
  }

  /** Merges missions from another outpost; a mission here with sync off takes nothing. */
  async applyRemote(raws: unknown[], rawTombs: unknown[]): Promise<ApplyResult> {
    const result: ApplyResult = { added: 0, updated: 0, deleted: 0, skipped: 0 };
    const changed: string[] = [];
    const deleted: string[] = [];
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : now());
    // looked up by id (a page or bundle may hold thousands), written back at the end
    const missions = new Map(this.data.missions.map((m) => [m.id, m]));
    const tombs = new Map(this.data.tombstones.map((t) => [t.uid, t]));
    for (const raw of raws) {
      const r = raw as Partial<SyncMission> | null;
      if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !ID.test(r.id) || typeof r.origin !== 'string' || !ID.test(r.origin) || !plausibleHlc(r.hlc)) {
        result.skipped += 1;
        continue;
      }
      const c = cleanContent(r as unknown as Record<string, unknown>, emptyContent(''));
      if (this.tooBig(c)) {
        result.skipped += 1;
        continue;
      }
      this.instance.receive(r.hlc);
      const local = missions.get(r.id);
      if (local && !local.sync) continue;
      const tomb = tombs.get(r.id);
      if (!remoteWins(local ?? tomb, { hlc: r.hlc })) continue;
      const size = jsonSize(c) + OVERHEAD;
      if (!this.budget.fits(r.id, size) || (!local && missions.size >= MAX_MISSIONS)) {
        result.skipped += 1;
        continue;
      }
      this.budget.set(r.id, size);
      const meta = { updatedAt: num(r.updatedAt), originName: typeof r.originName === 'string' ? r.originName.slice(0, 40) : 'another outpost', hlc: r.hlc, seq: ++this.data.seq };
      if (local) {
        Object.assign(local, c, meta);
        result.updated += 1;
      } else {
        tombs.delete(r.id);
        missions.set(r.id, { ...c, ...meta, id: r.id, sync: true, createdBy: null, createdAt: num(r.createdAt), origin: r.origin });
        result.added += 1;
      }
      changed.push(r.id);
    }
    for (const raw of rawTombs) {
      const t = raw as Partial<Tombstone> | null;
      if (!t || typeof t.uid !== 'string' || !ID.test(t.uid) || !plausibleHlc(t.hlc)) {
        result.skipped += 1;
        continue;
      }
      this.instance.receive(t.hlc);
      const local = missions.get(t.uid);
      if (local && !local.sync) continue;
      const tomb = tombs.get(t.uid);
      if (!remoteWins(local ?? tomb, { hlc: t.hlc })) continue;
      if (local) {
        missions.delete(t.uid);
        this.budget.delete(local.id);
        result.deleted += 1;
        deleted.push(local.id);
      }
      const deletedAt = remoteDeletedAt(t.deletedAt, now());
      const origin = typeof t.origin === 'string' && ID.test(t.origin) ? t.origin : '';
      if (tomb) Object.assign(tomb, { hlc: t.hlc, deletedAt, seq: ++this.data.seq });
      else tombs.set(t.uid, { uid: t.uid, origin, hlc: t.hlc, deletedAt, seq: ++this.data.seq });
    }
    this.data.missions = [...missions.values()];
    this.data.tombstones = [...tombs.values()];
    this.data.tombstones = pruneTombstones(this.data.tombstones, now());
    await this.save(changed, deleted);
    return result;
  }

  private find(id: string): StoredMission {
    const m = this.data.missions.find((x) => x.id === id);
    if (!m) throw new NotFoundException('That mission does not exist (any more).');
    return m;
  }

  private async save(changed: string[], deleted: string[] = []): Promise<void> {
    await this.file.save(this.data);
    if (changed.length || deleted.length) this.changes$.next({ changed, deleted });
  }
}
