// The system view of the dashboard, without Nest (tested in health.spec.ts):
// readings from the latest system sample, each with how it stands.
import type { ModuleStatus } from '../../../platform/modules/module-status.dto';
import type { HistoryPoint, PowerEvent, Snapshot } from '../../system/domain/snapshot.dto';
import type { DashboardSystem, DashboardCheck } from '../domain/dashboard.dto';
import { DISK_CAU, DISK_CRIT, MEMORY_CAU, TEMP_CAU, TEMP_CRIT } from './attention';

/** CPU use (percent) from which it counts as busy. */
export const CPU_CAU = 90;
/** The 5 V rail (Pi 5 PMIC) below this is a caution even without the under-voltage flag. */
export const VOLTS_CAU = 4.8;
/** How much history the dashboard shows. */
export const HISTORY_MS = 60 * 60_000;
const DAY_MS = 24 * 3600_000;

const RANK = { ok: 0, off: 0, cau: 1, crit: 2 } as const;

/** Installed optional modules that should run, and how many of them do. */
export function moduleHealth(modules: ModuleStatus[]): { running: number; shouldRun: number; down: ModuleStatus[] } {
  const should = modules.filter((m) => m.optional && m.installed && m.enabled && !m.missing.length);
  const ok = (m: ModuleStatus) => (m.inCore && !m.controllable) || (m.state === 'running' && m.health !== 'unhealthy');
  const down = should.filter((m) => !ok(m) && !m.busy);
  return { running: should.filter(ok).length, shouldRun: should.length, down };
}

/** The system view: every reading with its tone, the worst of them, the last hour. */
export function systemHealth(
  s: Snapshot | null,
  modules: ModuleStatus[],
  history: { minutes: HistoryPoint[]; events: PowerEvent[] },
  now: number,
): DashboardSystem {
  const check = (id: DashboardCheck['id'], tone: DashboardCheck['tone'], value: number | null, extra: Partial<DashboardCheck> = {}): DashboardCheck => ({
    id, tone, value: value === null ? null : Math.round(value * 10) / 10, of: null, state: null, ...extra,
  });
  const level = (v: number | null, cau: number, crit: number | null): DashboardCheck['tone'] =>
    v === null ? 'off' : crit !== null && v >= crit ? 'crit' : v >= cau ? 'cau' : 'ok';
  const mods = moduleHealth(modules);
  const checks: DashboardCheck[] = [];

  if (s) {
    const pi = s.vcgencmd || s.power.inputVolts !== null || s.throttle !== null;
    const under = !!(s.power.underVoltageNow ?? s.throttle?.now.underVoltage ?? false);
    const throttled = !!(s.throttle?.now.throttled || s.throttle?.now.softTempLimit || s.throttle?.now.freqCapped);
    const volts = s.power.inputVolts;
    checks.push(
      check('power', !pi ? 'off' : under ? 'crit' : throttled || (volts !== null && volts < VOLTS_CAU) ? 'cau' : 'ok', volts),
    );
    checks.push(check('temperature', level(s.temps.cpu, TEMP_CAU, TEMP_CRIT), s.temps.cpu));
    checks.push(check('cpu', level(s.cpu.usage, CPU_CAU, null), s.cpu.usage));
    const m = s.memory;
    const mem = m && m.total > 0 ? ((m.total - m.available) / m.total) * 100 : null;
    checks.push(check('memory', level(mem, MEMORY_CAU, null), mem));
    const root = s.disks.find((d) => d.mount === '/') ?? s.disks[0];
    const disk = root && root.total > 0 ? (root.used / root.total) * 100 : null;
    checks.push(check('disk', level(disk, DISK_CAU, DISK_CRIT), disk));
    // an outpost works without the internet: being offline is not a fault
    const net = s.internet?.state ?? 'disabled';
    checks.push(check('internet', net === 'online' ? 'ok' : 'off', null, { state: net }));
  }
  checks.push(
    check('modules', mods.shouldRun === 0 ? 'off' : mods.down.length ? 'crit' : 'ok', mods.running, { of: mods.shouldRun }),
  );

  const worst = checks.reduce<'ok' | 'cau' | 'crit'>((w, c) => (RANK[c.tone] > RANK[w] ? (c.tone as 'cau' | 'crit') : w), 'ok');
  const since = s?.throttle?.sinceBoot;
  return {
    level: worst,
    checks,
    uptimeSec: s?.system.uptimeSec ?? null,
    troubleSinceBoot: since ? since.underVoltage || since.throttled || since.softTempLimit || since.freqCapped : null,
    powerEvents: history.events.filter((e) => e.active && e.t >= now - DAY_MS).length,
    history: history.minutes.filter((p) => p.t >= now - HISTORY_MS).map((p) => ({ t: p.t, cpu: p.cpu, temp: p.temp, mem: p.mem })),
  };
}
