import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { HISTORY_DAYS, MAX_BLOCKED, NetworkStore, pythonJson } from './network.store';

const fresh = () => mkdtempSync(join(tmpdir(), 'netstore-'));
const read = (dir: string, name: string) => readFileSync(join(dir, name), 'utf8');
const mode = (dir: string, name: string) => statSync(join(dir, name)).mode & 0o777;

test("pythonJson: Python's json.dumps(indent=1, sort_keys=True)", () => {
  assert.equal(pythonJson({}), '{}');
  assert.equal(
    pythonJson({ 'b8:27:eb:11:22:33': { note: 'Grüße', blocked_at: 5 }, '02:00:00:00:00:01': { note: null, blocked_at: 1 } }),
    '{\n "02:00:00:00:00:01": {\n  "blocked_at": 1,\n  "note": null\n },\n "b8:27:eb:11:22:33": {\n  "blocked_at": 5,\n  "note": "Gr\\u00fc\\u00dfe"\n }\n}',
  );
});

test('blocking: blocked.json and blocked.macs (sorted, one per line, 644), notes kept, temp files gone', () => {
  const dir = fresh();
  const s = new NetworkStore(dir);
  assert.equal(read(dir, 'blocked.macs'), ''); // written at start, like the container
  s.block('b8:27:eb:11:22:33', 'unknown');
  s.block('02:00:00:00:00:01', null);
  assert.equal(read(dir, 'blocked.macs'), '02:00:00:00:00:01\nb8:27:eb:11:22:33\n');
  assert.equal(mode(dir, 'blocked.macs'), 0o644);
  assert.equal(mode(dir, 'blocked.json'), 0o644);
  // blocking again without a note keeps the note
  s.block('b8:27:eb:11:22:33', null);
  const json = JSON.parse(read(dir, 'blocked.json'));
  assert.equal(json['b8:27:eb:11:22:33'].note, 'unknown');
  assert.equal(typeof json['b8:27:eb:11:22:33'].blocked_at, 'number');
  assert.equal(s.unblock('02:00:00:00:00:01'), true);
  assert.equal(s.unblock('02:00:00:00:00:01'), false);
  assert.equal(read(dir, 'blocked.macs'), 'b8:27:eb:11:22:33\n');
  assert.deepEqual(readdirSync(dir).filter((f) => f.startsWith('.')), []);

  // after a restart the list comes back, invalid keys left out
  const raw = JSON.parse(read(dir, 'blocked.json'));
  raw['../../etc'] = { note: 'x', blocked_at: 1 };
  writeFileSync(join(dir, 'blocked.json'), JSON.stringify(raw));
  writeFileSync(join(dir, 'blocked.macs'), 'stale\n');
  const again = new NetworkStore(dir);
  assert.deepEqual([...again.blocked.keys()], ['b8:27:eb:11:22:33']);
  assert.equal(read(dir, 'blocked.macs'), 'b8:27:eb:11:22:33\n'); // synced with the list
});

test('blocking: at most MAX_BLOCKED devices', () => {
  const s = new NetworkStore(fresh());
  for (let i = 0; i < MAX_BLOCKED; i++) s.blocked.set(`02:00:00:00:${((i >> 8) & 0xff).toString(16).padStart(2, '0')}:${(i & 0xff).toString(16).padStart(2, '0')}`, { note: null, blocked_at: 0 });
  assert.throws(() => s.block('b8:27:eb:11:22:33', null), RangeError);
  s.block('02:00:00:00:00:00', 'again'); // one on the list may be blocked again
});

test('hotspot: request "on", "on IFACE", "off"; reports from the helper', () => {
  const dir = fresh();
  const s = new NetworkStore(dir);
  assert.deepEqual(s.hotspotRequest(), { requested: null, at: null });
  s.requestHotspot(false);
  assert.equal(read(dir, 'hotspot.request'), 'off\n');
  assert.equal(mode(dir, 'hotspot.request'), 0o644);
  s.requestHotspot(true, 'wlan1');
  assert.equal(read(dir, 'hotspot.request'), 'on wlan1\n');
  s.requestHotspot(true);
  assert.equal(read(dir, 'hotspot.request'), 'on\n');
  assert.equal(s.hotspotRequest().requested, 'on');

  writeFileSync(join(dir, 'hotspot.request'), 'on wlan1\n');
  assert.equal(s.hotspotRequest().requested, 'on');
  writeFileSync(join(dir, 'hotspot.request'), 'off\n');
  utimesSync(join(dir, 'hotspot.request'), 1000, 1234);
  assert.deepEqual(s.hotspotRequest(), { requested: 'off', at: 1234 });
  writeFileSync(join(dir, 'hotspot.request'), 'maybe wlan1\n');
  assert.equal(s.hotspotRequest().requested, null);

  assert.equal(s.hotspotHelper(), null);
  writeFileSync(join(dir, 'hotspot.json'), '[1]');
  assert.equal(s.hotspotHelper(), null);
  writeFileSync(join(dir, 'hotspot.json'), '{"applied_at": 1, "error": null}');
  assert.deepEqual(s.hotspotHelper(), { applied_at: 1, error: null });
  writeFileSync(join(dir, 'enforcer.json'), 'not json');
  assert.equal(s.enforcer(), null);
});

test('hotspot Wi-Fi: SSID required, cut to 32 and 63 characters', () => {
  const dir = fresh();
  const s = new NetworkStore(dir);
  assert.equal(s.hotspotWifi(), null);
  writeFileSync(join(dir, 'hotspot-wifi.json'), JSON.stringify({ ssid: '', password: 'x' }));
  assert.equal(s.hotspotWifi(), null);
  writeFileSync(join(dir, 'hotspot-wifi.json'), JSON.stringify({ ssid: 'S'.repeat(40), password: 'p'.repeat(70) }));
  assert.deepEqual(s.hotspotWifi(), { ssid: 'S'.repeat(32), password: 'p'.repeat(63) });
  writeFileSync(join(dir, 'hotspot-wifi.json'), JSON.stringify({ ssid: 'Outpost', password: '' }));
  assert.deepEqual(s.hotspotWifi(), { ssid: 'Outpost', password: null });
});

test('history: seen devices saved at most once a minute, older than 30 days dropped unless blocked', () => {
  const dir = fresh();
  const s = new NetworkStore(dir);
  const now = 2_000_000_000;
  s.touch(new Map([['12:34:56:78:9a:bc', { ip: '10.42.0.23', hostname: 'pixel-7' }]]), now);
  assert.deepEqual(JSON.parse(read(dir, 'seen.json')), { '12:34:56:78:9a:bc': { first_seen: now, last_seen: now, ip: '10.42.0.23', hostname: 'pixel-7' } });
  s.touch(new Map([['12:34:56:78:9a:bc', { ip: null, hostname: null }]]), now + 10);
  assert.equal(JSON.parse(read(dir, 'seen.json'))['12:34:56:78:9a:bc'].last_seen, now); // not saved yet
  assert.equal(s.seen.get('12:34:56:78:9a:bc')!.ip, '10.42.0.23'); // kept
  s.touch(new Map(), now + 100); // nobody online: nothing to save
  assert.equal(JSON.parse(read(dir, 'seen.json'))['12:34:56:78:9a:bc'].last_seen, now);

  s.seen.set('b8:27:eb:11:22:33', { first_seen: 1, last_seen: 1 });
  s.seen.set('02:00:00:00:00:01', { first_seen: 1, last_seen: 1 });
  s.block('02:00:00:00:00:01', null);
  s.touch(new Map([['12:34:56:78:9a:bc', {}]]), now + HISTORY_DAYS * 86400);
  assert.deepEqual(Object.keys(JSON.parse(read(dir, 'seen.json'))).sort(), ['02:00:00:00:00:01', '12:34:56:78:9a:bc']);

  assert.equal(s.forget('12:34:56:78:9a:bc'), true);
  assert.equal(s.forget('12:34:56:78:9a:bc'), false);
  assert.ok(existsSync(join(dir, 'seen.json')));
  assert.deepEqual([...new NetworkStore(dir).seen.keys()], ['02:00:00:00:00:01']);
});
