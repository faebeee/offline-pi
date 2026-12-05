import { Injectable } from '@nestjs/common';
import { ActivityStore } from '../../../platform/activity/activity.store';
import { JournalStore } from '../../../platform/journal/journal.store';
import type { SessionUser } from '../../../platform/auth/auth.service';
import { InstanceService } from '../../../platform/instance/instance.service';
import { ModulesService } from '../../../platform/modules/modules.service';
import { BoardStore } from '../../board/infrastructure/board.store';
import { PlacesStore } from '../../maps/infrastructure/places.store';
import { MissionsStore } from '../../missions/infrastructure/missions.store';
import { NotesStore } from '../../notes/infrastructure/notes.store';
import { SuppliesStore } from '../../supplies/infrastructure/supplies.store';
import { CollectorService } from '../../system/application/collector.service';
import { HistoryService } from '../../system/application/history.service';
import type { SupplyItem } from '../../supplies/domain/supplies.dto';
import type { MissionSummary } from '../../missions/domain/missions.dto';
import type { Dashboard, DashboardBoard, DashboardMissions, DashboardSupplies } from '../domain/dashboard.dto';
import { attention, type SystemFacts } from './attention';
import { systemHealth } from './health';
import { buildLog, LOG_MAX } from './log';

/** Posts, missions and supplies listed per part: a short view. */
export const POSTS_MAX = 4;
export const MISSIONS_MAX = 3;
export const URGENT_MAX = 4;

/** Expired first, then expiring (fewest days left first), then low; by name within. */
export function urgentItems(items: SupplyItem[], max = URGENT_MAX): SupplyItem[] {
  const rank = (i: SupplyItem) => (i.expired ? 0 : i.expiring ? 1 : i.low ? 2 : 3);
  return items
    .filter((i) => rank(i) < 3)
    .sort((a, b) => rank(a) - rank(b) || (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity) || a.name.localeCompare(b.name))
    .slice(0, max);
}

/**
 * The home screen's digest: reads the other domains' stores (never writes),
 * the latest system sample and its history. A part whose screen is not
 * there for this account is null. The Pi's state is shown to every account
 * (like the status strip), but called out under "needs a look" only to
 * admins, who can do something about it; the activity log (logins, admin
 * actions) joins the log for admins only.
 */
@Injectable()
export class DashboardService {
  constructor(
    private readonly instance: InstanceService,
    private readonly modules: ModulesService,
    private readonly activity: ActivityStore,
    private readonly journal: JournalStore,
    private readonly board: BoardStore,
    private readonly missions: MissionsStore,
    private readonly notes: NotesStore,
    private readonly supplies: SuppliesStore,
    private readonly places: PlacesStore,
    private readonly collector: CollectorService,
    private readonly history: HistoryService,
  ) {}

  get(user: SessionUser | undefined, now = Date.now()): Dashboard {
    const admin = user?.role === 'admin';
    const on = (id: string) => {
      const m = this.modules.get(id);
      return !!m && this.modules.isInstalled(id) && (!m.adminOnly || admin);
    };
    const posts = on('board') ? this.board.list(undefined, true, user) : null;
    const missionList = on('missions') ? this.missions.list() : null;
    const items = on('supplies') ? this.supplies.items() : null;
    const supplies = items ? this.suppliesPart(items) : null;
    const board = posts ? this.boardPart(posts) : null;
    const modules = this.modules.list().filter((m) => admin || !m.adminOnly);
    return {
      name: this.instance.name,
      generatedAt: Math.floor(now / 1000),
      attention: attention({
        now,
        system: admin ? this.systemFacts() : null,
        supplies: supplies?.status ?? null,
        needs: board?.kinds.need.open ?? null,
        missions: missionList,
      }),
      log: buildLog({
        board: posts,
        missions: missionList ? this.missions.journal() : null,
        notes: on('notes') ? this.notes.journal() : null,
        supplies: items,
        places: on('maps') ? this.places.list() : null,
        power: this.history.events,
        activity: admin ? this.activity.list({ limit: LOG_MAX * 2 }).entries : null,
        journal: { since: this.journal.since, entries: this.journal.list(LOG_MAX * 3) },
      }),
      system: systemHealth(this.collector.latest, modules, { minutes: this.history.minutes, events: this.history.events }, now),
      board,
      missions: missionList ? this.missionsPart(missionList) : null,
      supplies,
    };
  }

  private boardPart(all: ReturnType<BoardStore['list']>): DashboardBoard {
    // BoardStore's order: pinned first, open before done, newest change first
    return { posts: all.filter((p) => !p.done).slice(0, POSTS_MAX), kinds: this.board.status().kinds };
  }

  private missionsPart(all: MissionSummary[]): DashboardMissions {
    // MissionsStore's order: active, ready, planning, then by start
    const open = all.filter((m) => m.status === 'active' || m.status === 'ready' || m.status === 'planning');
    return { open: open.slice(0, MISSIONS_MAX), openCount: open.length, activeCount: open.filter((m) => m.status === 'active').length };
  }

  private suppliesPart(items: SupplyItem[]): DashboardSupplies {
    return { status: this.supplies.status(), urgent: urgentItems(items) };
  }

  private systemFacts(): SystemFacts | null {
    const s = this.collector.latest;
    if (!s) return null;
    const root = s.disks.find((d) => d.mount === '/') ?? s.disks[0];
    const m = s.memory;
    return {
      underVoltage: !!(s.power.underVoltageNow ?? s.throttle?.now.underVoltage ?? false),
      diskPercent: root && root.total > 0 ? (root.used / root.total) * 100 : null,
      cpuTemp: s.temps.cpu,
      memoryPercent: m && m.total > 0 ? ((m.total - m.available) / m.total) * 100 : null,
    };
  }
}
