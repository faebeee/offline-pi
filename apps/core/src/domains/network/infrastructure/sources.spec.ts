import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ARP, IW_DEV, LEASES, STATIONS } from './fixtures.spec';
import { normalizeMac, parseArp, parseIwDev, parseLeases, parseStationDump, pickInterface, readLeases, snapshot } from './sources';
import { isRandomized, parseCsv, Vendors } from './vendors';

test('normalizeMac: dashes, dots and case; nothing else', () => {
  assert.equal(normalizeMac('AA-BB-CC-DD-EE-FF'), 'aa:bb:cc:dd:ee:ff');
  assert.equal(normalizeMac('aabb.ccdd.eeff'), 'aa:bb:cc:dd:ee:ff');
  assert.equal(normalizeMac('aa:bb:cc:dd:ee'), null);
  assert.equal(normalizeMac('aa:bb:cc:dd:ee:fg'), null);
  assert.equal(normalizeMac('aa:bb:cc:dd:ee:ff; rm -rf /'), null);
  assert.equal(normalizeMac(''), null);
});

test('parsers: iw dev, station dump, leases, arp', () => {
  const ifaces = parseIwDev(IW_DEV);
  assert.equal(ifaces.length, 1);
  const [iface] = ifaces;
  assert.deepEqual([iface.name, iface.type, iface.ssid, iface.channel, iface.addr], ['wlan0', 'AP', 'Outpost', 6, 'dc:a6:32:00:00:01']);
  assert.equal(pickInterface(ifaces, '')?.name, 'wlan0');
  assert.equal(pickInterface(ifaces, 'wlan1'), null);

  const st = parseStationDump(STATIONS);
  const a = st.get('12:34:56:78:9a:bc')!;
  assert.deepEqual([a.signalDbm, a.signalAvgDbm, a.connectedSeconds, a.inactiveMs], [-34, -35, 137, 304]);
  assert.deepEqual([a.rxBytes, a.txBytes, a.txBitrate, a.rxBitrate, a.authorized], [18816, 5016, '65 Mbit/s', '54 Mbit/s', true]);
  assert.equal(st.get('b8:27:eb:11:22:33')!.signalDbm, -71);

  const leases = parseLeases(LEASES);
  assert.equal(leases.get('12:34:56:78:9a:bc')!.hostname, 'pixel-7');
  assert.equal(leases.get('b8:27:eb:11:22:33')!.hostname, null);
  assert.equal(leases.get('b8:27:eb:11:22:33')!.expires, null);
  assert.equal(parseLeases('1 12:34:56:78:9a:bc fd00::5 x *\nduid 00:01\n').size, 0);

  assert.deepEqual(
    parseArp(ARP).map((e) => [e.mac, e.device]),
    [
      ['12:34:56:78:9a:bc', 'wlan0'],
      ['aa:aa:aa:aa:aa:aa', 'eth0'],
    ],
  );
});

test('readLeases: every *.leases file, the newest lease per MAC wins', () => {
  const dir = mkdtempSync(join(tmpdir(), 'leases-'));
  writeFileSync(join(dir, 'a.leases'), '100 12:34:56:78:9a:bc 10.0.0.1 old *\n');
  writeFileSync(join(dir, 'b.leases'), '200 12:34:56:78:9a:bc 10.0.0.2 new *\n');
  writeFileSync(join(dir, 'c.txt'), '300 12:34:56:78:9a:bc 10.0.0.3 ignored *\n');
  assert.equal(readLeases(dir).get('12:34:56:78:9a:bc')!.ip, '10.0.0.2');
  assert.equal(readLeases(join(dir, 'missing')).size, 0);
});

test('snapshot: stations only in AP mode, ARP only of the hotspot interface', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'snap-'));
  mkdirSync(join(dir, 'leases'));
  writeFileSync(join(dir, 'leases', 'dnsmasq-wlan0.leases'), LEASES);
  writeFileSync(join(dir, 'arp'), ARP);
  const calls: string[][] = [];
  const iw = async (...args: string[]) => {
    calls.push(args);
    return args.length === 1 ? IW_DEV : STATIONS;
  };
  const snap = await snapshot({ iw, iface: '', leasesDir: join(dir, 'leases'), arpPath: join(dir, 'arp') });
  assert.equal(snap.iwAvailable, true);
  assert.deepEqual(calls, [['dev'], ['dev', 'wlan0', 'station', 'dump']]);
  assert.equal(snap.stations.size, 2);
  assert.deepEqual([...snap.arp], [['12:34:56:78:9a:bc', '10.42.0.23']]);

  const none = await snapshot({ iw: async () => null, iface: '', leasesDir: dir, arpPath: join(dir, 'arp') });
  assert.equal(none.iwAvailable, false);
  assert.equal(none.interface, null);

  const managed = await snapshot({ iw: async () => IW_DEV.replace('type AP', 'type managed'), iface: 'wlan0', leasesDir: dir, arpPath: join(dir, 'arp') });
  assert.equal(managed.interface?.type, 'managed');
  assert.equal(managed.stations.size, 0);
});

test('vendors: MA-S/MA-M before MA-L, randomized addresses have none', () => {
  const dir = mkdtempSync(join(tmpdir(), 'oui-'));
  writeFileSync(
    join(dir, 'oui.csv'),
    'Registry,Assignment,Organization Name,Organization Address\nMA-L,B827EB,Raspberry Pi Foundation,"Mitchell Wood House Caldecote GB"\n',
  );
  writeFileSync(join(dir, 'mam.csv'), 'Registry,Assignment,Organization Name,Organization Address\nMA-M,B827EB1,Tiny Co,x\n');
  const v = new Vendors(dir);
  assert.equal(v.size, 2);
  assert.equal(v.lookup('b8:27:eb:11:22:33'), 'Tiny Co'); // MA-M beats MA-L
  assert.equal(v.lookup('b8:27:eb:22:22:33'), 'Raspberry Pi Foundation');
  assert.ok(isRandomized('12:34:56:78:9a:bc'));
  assert.equal(v.lookup('12:34:56:78:9a:bc'), null);
  assert.ok(!isRandomized('b8:27:eb:11:22:33'));
  assert.equal(new Vendors(join(dir, 'missing')).size, 0);
});

test('parseCsv: quotes, doubled quotes, commas and line breaks inside quotes, CRLF', () => {
  assert.deepEqual(parseCsv('a,"b, ""c""",d\r\ne,"f\ng",h'), [
    ['a', 'b, "c"', 'd'],
    ['e', 'f\ng', 'h'],
  ]);
});
