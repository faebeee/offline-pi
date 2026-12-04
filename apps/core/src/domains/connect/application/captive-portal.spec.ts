import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { AcceptedClients, hostOnly, hostPort, parsePortalMode, portalDecision, PROBE_HOSTS, probeAnswer, urlHost } from './captive-portal';

/** host/hotspot-name/portal-hosts, found from the working directory upwards. */
function portalHostsFile(): string {
  let dir = process.cwd();
  for (;;) {
    const f = join(dir, 'host/hotspot-name/portal-hosts');
    if (existsSync(f)) return f;
    const up = dirname(dir);
    assert.notEqual(up, dir, 'host/hotspot-name/portal-hosts not found');
    dir = up;
  }
}

test('portal: the host helper points exactly the names at the Pi that core answers', () => {
  const lines = readFileSync(portalHostsFile(), 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  // "NAME ADDRESS": only looked up (dns.msftncsi.com), never asked over HTTP
  const pointed = lines.filter((l) => !/\s/.test(l)).sort();
  assert.deepEqual(pointed, [...PROBE_HOSTS].sort());
});

test('portal: popup shows the page only while offline and not yet accepted', () => {
  assert.equal(portalDecision('popup', false, false), 'portal');
  assert.equal(portalDecision('popup', true, false), 'success');
  assert.equal(portalDecision('popup', false, true), 'success');
  assert.equal(portalDecision('quiet', false, false), 'success');
  assert.equal(portalDecision('off', false, false), 'pass');
  assert.equal(portalDecision('off', true, true), 'pass');
});

test('portal: each check gets the answer that means online', () => {
  assert.deepEqual(probeAnswer('connectivitycheck.gstatic.com', '/generate_204'), { status: 204 });
  const apple = probeAnswer('captive.apple.com', '/hotspot-detect.html');
  assert.equal(apple?.status, 200);
  assert.match(apple?.body ?? '', /<TITLE>Success<\/TITLE>/);
  assert.equal(probeAnswer('www.msftconnecttest.com', '/connecttest.txt')?.body, 'Microsoft Connect Test');
  assert.equal(probeAnswer('www.msftncsi.com', '/ncsi.txt')?.body, 'Microsoft NCSI');
  assert.equal(probeAnswer('detectportal.firefox.com', '/success.txt')?.body, 'success\n');
  assert.equal(probeAnswer('nmcheck.gnome.org', '/check_network_status.txt')?.headers?.['X-NetworkManager-Status'], 'online');
  assert.equal(probeAnswer('outpost.local', '/generate_204'), null);
  assert.equal(probeAnswer(null, '/'), null);
});

test('portal: Host headers', () => {
  assert.equal(hostOnly('Captive.Apple.com'), 'captive.apple.com');
  assert.equal(hostOnly('captive.apple.com.:80'), 'captive.apple.com');
  assert.equal(hostOnly('10.42.0.1:8080'), '10.42.0.1');
  assert.equal(hostOnly('[::1]:8080'), null);
  assert.equal(hostOnly('evil.com/x'), null);
  assert.equal(hostOnly(undefined), null);
  assert.equal(hostPort('captive.apple.com'), null);
  assert.equal(hostPort('captive.apple.com:8080'), 8080);
  assert.equal(hostPort('[fe80::1]:8443'), 8443);
  assert.equal(hostPort('[fe80::1]'), null);
});

test('portal: the mode from the helper settings, off when missing or unknown', () => {
  assert.equal(parsePortalMode('NAME=outpost\nPORTAL=popup\nPORT=8080\n'), 'popup');
  assert.equal(parsePortalMode('PORTAL=quiet'), 'quiet');
  assert.equal(parsePortalMode('NAME=outpost\n'), 'off');
  assert.equal(parsePortalMode('PORTAL=yes'), 'off');
  assert.equal(parsePortalMode(null), 'off');
});

test('portal: redirect addresses', () => {
  assert.equal(urlHost('::ffff:10.42.0.1'), '10.42.0.1');
  assert.equal(urlHost('fe80::1'), '[fe80::1]');
  assert.equal(urlHost('x y'), null);
  assert.equal(urlHost(undefined), null);
});

test('portal: accepted phones expire and the list stays bounded', () => {
  const a = new AcceptedClients(3, 1000);
  a.add('10.42.0.10', 0);
  assert.equal(a.has('10.42.0.10', 500), true);
  assert.equal(a.has('10.42.0.10', 1000), false);
  for (const ip of ['1', '2', '3', '4']) a.add(ip, 2000);
  assert.equal(a.size, 3);
  assert.equal(a.has('1', 2000), false);
  assert.equal(a.has('4', 2000), true);
});
