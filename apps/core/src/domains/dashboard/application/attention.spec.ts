import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MissionSummary } from '../../missions/domain/missions.dto';
import type { SuppliesStatus, SupplyItem } from '../../supplies/domain/supplies.dto';
import { attention, type AttentionInput } from './attention';
import { urgentItems } from './dashboard.service';

const NOW = new Date(2026, 11, 5, 9, 0).getTime();
/** a start as the Missions screen stores it: local time, minutes */
const local = (ms: number) => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

const supplies = (over: Partial<SuppliesStatus> = {}): SuppliesStatus => ({
  items: 10,
  expired: 0,
  expiring: 0,
  low: 0,
  waterLitres: 60,
  waterDays: 10,
  categories: { water: 2, food: 5, medicine: 1, hygiene: 1, power: 1, tools: 0, other: 0 },
  settings: { people: 2, waterLitresPerDay: 3, targetDays: 7, expiryWarningDays: 30 },
  updatedAt: NOW,
  ...over,
});

const mission = (id: string, status: MissionSummary['status'], start: string | null): MissionSummary => ({
  id,
  title: `Mission ${id}`,
  status,
  objective: '',
  start,
  end: null,
  sync: false,
  updatedAt: NOW,
  origin: null,
  waypoints: 0,
  steps: 0,
  checked: 0,
  checks: 0,
});

const input = (over: Partial<AttentionInput> = {}): AttentionInput => ({ now: NOW, system: null, supplies: null, needs: null, missions: null, ...over });

test('attention: nothing to say when all is well', () => {
  assert.deepEqual(attention(input({ supplies: supplies(), needs: 0, missions: [], system: { underVoltage: false, diskPercent: 40, cpuTemp: 50, memoryPercent: 30 } })), []);
});

test('attention: the most urgent first, then the kinds in order', () => {
  const items = attention(
    input({
      supplies: supplies({ expired: 2, expiring: 3, low: 1, waterDays: 2 }),
      needs: 4,
      missions: [mission('a', 'active', null)],
      system: { underVoltage: true, diskPercent: 90, cpuTemp: 82, memoryPercent: 95 },
    }),
  );
  assert.deepEqual(
    items.map((i) => [i.kind, i.tone]),
    [
      ['system.power', 'crit'],
      ['system.temp', 'crit'],
      ['supplies.expired', 'crit'],
      ['supplies.water', 'crit'],
      ['system.disk', 'cau'],
      ['system.memory', 'cau'],
      ['supplies.expiring', 'cau'],
      ['supplies.low', 'cau'],
      ['mission.active', 'info'],
      ['board.needs', 'info'],
    ],
  );
  assert.equal(items.find((i) => i.kind === 'mission.active')?.link, '/missions?id=a');
  assert.equal(items.find((i) => i.kind === 'supplies.expired')?.value, 2);
});

test('attention: water is called out below the target, critical below 3 days, never without water on the list', () => {
  assert.equal(attention(input({ supplies: supplies({ waterDays: 5 }) }))[0]?.tone, 'cau');
  assert.equal(attention(input({ supplies: supplies({ waterDays: 2.5 }) }))[0]?.tone, 'crit');
  assert.deepEqual(attention(input({ supplies: supplies({ waterDays: 7 }) })), []);
  const none = supplies({ waterDays: 0, waterLitres: 0, categories: { ...supplies().categories, water: 0 } });
  assert.deepEqual(attention(input({ supplies: none })), []);
});

test('attention: planned missions starting soon, at most three missions', () => {
  const soon = local(NOW + 20 * 3600_000);
  const later = local(NOW + 5 * 24 * 3600_000);
  const items = attention(input({ missions: [mission('s', 'ready', soon), mission('l', 'planning', later), mission('d', 'done', soon), mission('t', 'planning', '2026-12-05T07:30')] }));
  assert.deepEqual(
    items.map((i) => i.id),
    ['mission.soon:s', 'mission.soon:t'],
  );
  assert.equal(items[0]?.at, soon);
  const many = attention(input({ missions: ['1', '2', '3', '4'].map((id) => mission(id, 'active', null)) }));
  assert.equal(many.length, 3);
});

test('attention: the system only for admins (null input), disk and temperature thresholds', () => {
  assert.deepEqual(attention(input({ system: null })), []);
  assert.deepEqual(
    attention(input({ system: { underVoltage: false, diskPercent: 96, cpuTemp: 72, memoryPercent: null } })).map((i) => [i.kind, i.tone, i.value]),
    [
      ['system.disk', 'crit', 96],
      ['system.temp', 'cau', 72],
    ],
  );
});

test('dashboard: urgent supplies are expired, then expiring by days left, then low', () => {
  const item = (id: number, name: string, f: Partial<SupplyItem>): SupplyItem =>
    ({ id, name, category: 'food', quantity: 1, unit: '', minimum: null, expires: null, location: null, note: null, daysLeft: null, expired: false, expiring: false, low: false, updatedAt: 0, ...f }) as SupplyItem;
  const list = urgentItems([
    item(1, 'Rice', { low: true }),
    item(2, 'Beans', { expiring: true, daysLeft: 20 }),
    item(3, 'Milk', { expired: true, daysLeft: -2 }),
    item(4, 'Pasta', {}),
    item(5, 'Bread', { expiring: true, daysLeft: 3 }),
  ]);
  assert.deepEqual(
    list.map((i) => i.name),
    ['Milk', 'Bread', 'Beans', 'Rice'],
  );
});
