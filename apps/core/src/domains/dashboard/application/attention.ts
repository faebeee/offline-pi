// What the home screen calls out, without Nest (tested in attention.spec.ts):
// the rules and thresholds in one place.
import type { MissionSummary } from '../../missions/domain/missions.dto';
import type { SuppliesStatus } from '../../supplies/domain/supplies.dto';
import { ATTENTION_KINDS, type AttentionItem, type AttentionKind } from '../domain/dashboard.dto';

/** Disk use (percent of the system disk) from which it is called out: caution, critical. */
export const DISK_CAU = 85;
export const DISK_CRIT = 95;
/** CPU temperature (°C): caution (the Pi throttles from 80 °C), critical. */
export const TEMP_CAU = 70;
export const TEMP_CRIT = 80;
/** Memory in use (percent). */
export const MEMORY_CAU = 90;
/** Water for fewer days than this is critical (below the target days it is a caution). */
export const WATER_CRIT_DAYS = 3;
/** A planned mission starting within this window around now is "soon". */
export const SOON_BEFORE_MS = 48 * 3600_000;
export const SOON_AFTER_MS = 24 * 3600_000;
/** At most this many missions are called out one by one. */
export const MAX_MISSIONS = 3;

/** The Pi's state as far as the dashboard cares (admins only). */
export type SystemFacts = { underVoltage: boolean; diskPercent: number | null; cpuTemp: number | null; memoryPercent: number | null };

export type AttentionInput = {
  /** ms since epoch */
  now: number;
  /** null: not shown to this account (admins only) or no sample yet */
  system: SystemFacts | null;
  /** null: Supplies not there */
  supplies: SuppliesStatus | null;
  /** open "need" posts; null: Board not there */
  needs: number | null;
  /** every mission (MissionsStore.list); null: Missions not there */
  missions: MissionSummary[] | null;
};

const TONE_RANK = { crit: 0, cau: 1, info: 2 } as const;

/** A mission's start ("2026-12-05T08:00", local time) as ms, or null. */
export function startMs(start: string | null): number | null {
  if (!start) return null;
  const t = Date.parse(start);
  return Number.isFinite(t) ? t : null;
}

/** Everything that needs a look, most urgent first (tone, then the order of ATTENTION_KINDS). */
export function attention(input: AttentionInput): AttentionItem[] {
  const out: AttentionItem[] = [];
  const add = (kind: AttentionKind, tone: AttentionItem['tone'], value: number, link: string, extra: { name?: string; at?: string | null; key?: string } = {}) =>
    out.push({ id: extra.key ?? kind, kind, tone, value, name: extra.name ?? null, at: extra.at ?? null, link });

  const sys = input.system;
  if (sys) {
    if (sys.underVoltage) add('system.power', 'crit', 1, '/system');
    if (sys.diskPercent !== null && sys.diskPercent >= DISK_CAU) add('system.disk', sys.diskPercent >= DISK_CRIT ? 'crit' : 'cau', Math.round(sys.diskPercent), '/system');
    if (sys.cpuTemp !== null && sys.cpuTemp >= TEMP_CAU) add('system.temp', sys.cpuTemp >= TEMP_CRIT ? 'crit' : 'cau', Math.round(sys.cpuTemp), '/system');
    if (sys.memoryPercent !== null && sys.memoryPercent >= MEMORY_CAU) add('system.memory', 'cau', Math.round(sys.memoryPercent), '/system');
  }

  const s = input.supplies;
  if (s) {
    if (s.expired > 0) add('supplies.expired', 'crit', s.expired, '/supplies');
    // only once there is water on the list: an empty list is not an emergency the dashboard should shout about
    if (s.categories.water > 0 && s.waterDays !== null && s.waterDays < s.settings.targetDays) {
      add('supplies.water', s.waterDays < Math.min(WATER_CRIT_DAYS, s.settings.targetDays) ? 'crit' : 'cau', s.waterDays, '/supplies');
    }
    if (s.expiring > 0) add('supplies.expiring', 'cau', s.expiring, '/supplies');
    if (s.low > 0) add('supplies.low', 'cau', s.low, '/supplies');
  }

  if (input.missions) {
    let shown = 0;
    for (const m of input.missions) {
      if (shown >= MAX_MISSIONS) break;
      if (m.status === 'active') {
        add('mission.active', 'info', 0, `/missions?id=${m.id}`, { name: m.title, at: m.start, key: `mission.active:${m.id}` });
        shown++;
        continue;
      }
      if (m.status !== 'planning' && m.status !== 'ready') continue;
      const t = startMs(m.start);
      if (t !== null && t >= input.now - SOON_AFTER_MS && t <= input.now + SOON_BEFORE_MS) {
        add('mission.soon', 'info', 0, `/missions?id=${m.id}`, { name: m.title, at: m.start, key: `mission.soon:${m.id}` });
        shown++;
      }
    }
  }

  if (input.needs) add('board.needs', 'info', input.needs, '/board');

  const kindRank = (k: AttentionKind) => ATTENTION_KINDS.indexOf(k);
  return out
    .map((item, i) => ({ item, i }))
    .sort((a, b) => TONE_RANK[a.item.tone] - TONE_RANK[b.item.tone] || kindRank(a.item.kind) - kindRank(b.item.kind) || a.i - b.i)
    .map(({ item }) => item);
}
