import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ModuleStatus } from '../../../platform/modules/module-status.dto';
import type { Snapshot } from '../../system/domain/snapshot.dto';
import { moduleHealth, systemHealth } from './health';

const NOW = 10_000_000;

const snap = (over: { temp?: number | null; cpu?: number | null; under?: boolean; volts?: number | null; usedPct?: number; memPct?: number; net?: string; pi?: boolean } = {}): Snapshot =>
  ({
    ts: NOW,
    system: { uptimeSec: 3600 },
    cpu: { usage: over.cpu === undefined ? 20 : over.cpu },
    temps: { cpu: over.temp === undefined ? 50 : over.temp, sensors: [] },
    power: { inputVolts: over.volts === undefined ? 5.1 : over.volts, underVoltageNow: over.under ?? false },
    throttle: over.pi === false ? null : { raw: '0x0', now: { underVoltage: !!over.under, freqCapped: false, throttled: false, softTempLimit: false }, sinceBoot: { underVoltage: false, freqCapped: false, throttled: false, softTempLimit: false } },
    vcgencmd: over.pi !== false,
    memory: { total: 100, available: 100 - (over.memPct ?? 30), used: 0, swapTotal: 0, swapUsed: 0 },
    disks: [{ mount: '/', device: 'x', fstype: 'ext4', total: 100, used: over.usedPct ?? 40, free: 0 }],
    internet: { state: over.net ?? 'offline' },
  }) as unknown as Snapshot;

const mod = (id: string, f: Partial<ModuleStatus>): ModuleStatus =>
  ({ id, optional: true, installed: true, enabled: true, missing: [], inCore: true, controllable: true, state: 'running', health: null, busy: null, ...f }) as ModuleStatus;

const tones = (s: ReturnType<typeof systemHealth>) => Object.fromEntries(s.checks.map((c) => [c.id, c.tone]));

test('health: all well is ok, and being offline is not a fault', () => {
  const h = systemHealth(snap(), [mod('maps', {})], { minutes: [], events: [] }, NOW);
  assert.equal(h.level, 'ok');
  assert.deepEqual(tones(h), { power: 'ok', temperature: 'ok', cpu: 'ok', memory: 'ok', disk: 'ok', internet: 'off', modules: 'ok' });
  assert.equal(h.uptimeSec, 3600);
  assert.equal(h.troubleSinceBoot, false);
});

test('health: the worst reading sets the level', () => {
  assert.equal(systemHealth(snap({ temp: 72 }), [], { minutes: [], events: [] }, NOW).level, 'cau');
  assert.equal(systemHealth(snap({ under: true }), [], { minutes: [], events: [] }, NOW).level, 'crit');
  assert.equal(systemHealth(snap({ usedPct: 96 }), [], { minutes: [], events: [] }, NOW).level, 'crit');
  assert.equal(systemHealth(snap({ volts: 4.7 }), [], { minutes: [], events: [] }, NOW).checks[0]?.tone, 'cau');
  assert.equal(systemHealth(snap(), [mod('maps', { state: 'exited' })], { minutes: [], events: [] }, NOW).level, 'crit');
});

test('health: without a Pi the power reading is off; without a sample only modules', () => {
  assert.equal(systemHealth(snap({ pi: false, volts: null }), [], { minutes: [], events: [] }, NOW).checks[0]?.tone, 'off');
  const h = systemHealth(null, [], { minutes: [], events: [] }, NOW);
  assert.deepEqual(h.checks.map((c) => c.id), ['modules']);
  assert.equal(h.level, 'ok');
});

test('health: the last hour of history and the power events of a day', () => {
  const minutes = [{ t: NOW - 2 * 3600_000, cpu: 1, temp: 1, volt: null, mem: 1, rx: null, tx: null }, { t: NOW - 60_000, cpu: 2, temp: 2, volt: null, mem: 2, rx: null, tx: null }];
  const events = [{ t: NOW - 3600_000, kind: 'under-voltage' as const, active: true }, { t: NOW - 3500_000, kind: 'under-voltage' as const, active: false }, { t: NOW - 30 * 3600_000, kind: 'throttled' as const, active: true }];
  const h = systemHealth(snap(), [], { minutes, events }, NOW);
  assert.deepEqual(h.history, [{ t: NOW - 60_000, cpu: 2, temp: 2, mem: 2 }]);
  assert.equal(h.powerEvents, 1);
});

test('health: modules that should run: switched on, configured; busy and part-of-core ones are not down', () => {
  const m = moduleHealth([
    mod('a', {}),
    mod('b', { state: 'exited' }),
    mod('c', { enabled: false, state: 'exited' }),
    mod('d', { state: 'exited', busy: 'start' }),
    mod('e', { controllable: false, state: 'none' }),
    mod('f', { missing: ['X'] }),
    mod('g', { health: 'unhealthy' }),
  ]);
  assert.deepEqual([m.running, m.shouldRun, m.down.map((x) => x.id)], [2, 5, ['b', 'g']]);
});
