import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { HttpException } from '@nestjs/common';
import { ARP, IW_DEV, LEASES, STATIONS } from '../infrastructure/fixtures.spec';
import { Network } from './network';
import { ago, clientsText, statusText } from './network-cli';

function make(): { net: Network; data: string } {
  const root = mkdtempSync(join(tmpdir(), 'network-'));
  mkdirSync(join(root, 'leases'));
  writeFileSync(join(root, 'leases', 'dnsmasq-wlan0.leases'), LEASES);
  writeFileSync(join(root, 'arp'), ARP);
  const data = join(root, 'data');
  const net = new Network({
    dataDir: data,
    iface: '',
    leasesDir: join(root, 'leases'),
    ouiDir: root,
    arpPath: join(root, 'arp'),
    iw: async (...args) => (args.length === 1 ? IW_DEV : STATIONS),
  });
  return { net, data };
}

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 200;
  } catch (err) {
    if (err instanceof HttpException) return err.getStatus();
    throw err;
  }
}

test('block flow (ported from the container)', async () => {
  const { net, data } = make();
  const s = await net.status();
  assert.equal(s.interface, 'wlan0');
  assert.equal(s.mode, 'ap');
  assert.equal(s.connected, 2);
  assert.equal(s.leasesReadable, true);
  assert.deepEqual(s.enforcer, { installed: false, appliedAt: null, error: null, pending: true });
  assert.ok(s.hotspot.active && !s.hotspot.helper);

  const clients = await net.clients('10.42.0.23');
  assert.deepEqual(
    clients.map((c) => c.mac),
    ['12:34:56:78:9a:bc', 'b8:27:eb:11:22:33'], // by signal
  );
  const first = clients[0];
  assert.equal(first.ip, '10.42.0.23');
  assert.equal(first.hostname, 'pixel-7');
  assert.ok(first.randomized && first.you && first.connected);
  assert.equal(first.station!.signalDbm, -34);
  assert.equal(clients[1].you, false);
  assert.equal(clients[1].ip, '10.42.0.50'); // no ARP entry: its lease (expiry 0 = never ends)
  assert.ok(existsSync(join(data, 'seen.json')));

  assert.equal(await status(net.block('nope', undefined)), 400);
  const b = await net.block('B8-27-EB-11-22-33', ' unknown ');
  assert.ok(b.blocked);
  assert.equal(b.note, 'unknown');
  assert.equal(readFileSync(join(data, 'blocked.macs'), 'utf8'), 'b8:27:eb:11:22:33\n');

  // the host helper reports back
  writeFileSync(join(data, 'enforcer.json'), '{"applied_at": 1, "macs": ["b8:27:eb:11:22:33"], "error": null}');
  assert.equal((await net.status()).enforcer.pending, false);
  assert.ok((await net.clients()).find((c) => c.blocked)!.enforced);

  // a device that was never seen can be blocked and unblocked
  assert.equal((await net.block('02:00:00:00:00:01', undefined)).connected, false);
  assert.equal((await net.unblock('02:00:00:00:00:01')).blocked, false);

  assert.equal(await status(Promise.resolve().then(() => net.forget('b8:27:eb:11:22:33'))), 409);
  assert.equal(await status(net.unblock('b8:27:eb:11:22:33')), 200);
  assert.equal(readFileSync(join(data, 'blocked.macs'), 'utf8'), '');
  assert.equal(await status(net.unblock('b8:27:eb:11:22:33')), 404);
  assert.equal(net.forget('b8:27:eb:11:22:33'), 'b8:27:eb:11:22:33');
  assert.equal(await status(Promise.resolve().then(() => net.forget('b8:27:eb:11:22:33'))), 404);
});

test('hotspot switch: needs the helper, writes hotspot.request, interface only with on', async () => {
  const { net, data } = make();
  // without the host helper the switch is refused
  assert.equal(await status(net.switchHotspot(false)), 409);
  assert.ok(!existsSync(join(data, 'hotspot.request')));

  writeFileSync(join(data, 'hotspot.json'), '{"applied_at": 1, "request": null, "connection": "pi-hotspot", "error": null}');
  const h = await net.switchHotspot(false);
  assert.equal(readFileSync(join(data, 'hotspot.request'), 'utf8'), 'off\n');
  assert.ok(h.requested === 'off' && h.pending && h.helper);

  assert.equal(await status(net.switchHotspot(true, 'wlan1; reboot')), 400);
  assert.equal(await status(net.switchHotspot(false, 'wlan1')), 400);
  await net.switchHotspot(true, 'wlan1');
  assert.equal(readFileSync(join(data, 'hotspot.request'), 'utf8'), 'on wlan1\n');

  // the helper reports back
  writeFileSync(join(data, 'hotspot.json'), '{"applied_at": 9999999999, "request": "on", "error": "nope"}');
  const after = (await net.status()).hotspot;
  assert.ok(!after.pending);
  assert.equal(after.error, 'nope');
});

test('no Wi-Fi (iw missing): an empty status, no devices', async () => {
  const root = mkdtempSync(join(tmpdir(), 'network-'));
  const net = new Network({ dataDir: join(root, 'data'), iface: 'wlan9', leasesDir: join(root, 'x'), ouiDir: root, arpPath: join(root, 'arp'), iw: async () => null });
  const s = await net.status();
  assert.deepEqual([s.iwAvailable, s.interface, s.interfaceFound, s.mode, s.connected, s.leasesReadable], [false, 'wlan9', false, null, 0, false]);
  assert.deepEqual(await net.clients(), []);
  assert.match(statusText(s), /^Wi-Fi: {6}iw not available/);
  assert.equal(clientsText([]), 'No devices seen yet.\n');
});

test('cli text: status and the device table, without control characters', async () => {
  const { net } = make();
  const s = await net.status();
  s.ssid = 'Out\u001b[2Jpost';
  const text = statusText(s, 1000);
  assert.match(text, /^Interface: {2}wlan0 \(ap\) · Out\?\[2Jpost\n/);
  assert.match(text, /Blocking: {3}host helper not installed/);
  const rows = await net.clients();
  rows[0].hostname = 'evil\u0007';
  const table = clientsText(rows).split('\n');
  assert.match(table[0], /^MAC {16}STATE {6}IP/);
  assert.match(table[1], /^12:34:56:78:9a:bc {2}online {5}10\.42\.0\.23 {7}-34 dBm {2}evil\? {17}randomized$/);
  assert.equal(ago(null), '-');
  assert.equal(ago(1000 - 7200, 1000), '2h ago');
  assert.equal(ago(999, 1000), 'now');
});
