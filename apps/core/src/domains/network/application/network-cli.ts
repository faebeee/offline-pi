// The text of ./manage.sh network status|clients (lib/modules/network.sh),
// what the container's app/cli.py printed. Core formats it, so the script
// needs no JSON parser.
import type { HotspotClient, NetworkStatus } from '../domain/network.dto';

/** "3h ago", "-" for never. */
export function ago(ts: number | null | undefined, now = Date.now() / 1000): string {
  if (!ts) return '-';
  const s = Math.floor(now - ts);
  for (const [unit, n] of [['d', 86400], ['h', 3600], ['m', 60]] as const) {
    if (s >= n) return `${Math.floor(s / n)}${unit} ago`;
  }
  return 'now';
}

const pad = (s: string, n: number) => s.padEnd(n);
/** Hostnames and SSIDs come from other devices: no control characters (terminal escapes) in the output. */
// eslint-disable-next-line no-control-regex
const clean = (s: string | null | undefined) => (s ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '?');

export function statusText(s: NetworkStatus, now?: number): string {
  const lines: string[] = [];
  const e = s.enforcer;
  if (!s.iwAvailable) lines.push('Wi-Fi:      iw not available (no Wi-Fi on this host?)');
  else if (!s.interfaceFound) lines.push(`Wi-Fi:      no hotspot interface${s.interface ? ` ${s.interface}` : ''} found`);
  else lines.push(`Interface:  ${s.interface} (${s.mode})${s.ssid ? ` · ${clean(s.ssid)}` : ''}`);
  lines.push(`Connected:  ${s.connected}`);
  lines.push(`Blocked:    ${s.blocked}`);
  lines.push(`Vendors:    ${s.vendorPrefixes} prefixes`);
  if (!e.installed) lines.push('Blocking:   host helper not installed (./manage.sh network install-guard)');
  else {
    const state = e.error ? `error: ${clean(e.error)}` : e.pending ? 'pending' : 'enforced';
    lines.push(`Blocking:   ${state}, applied ${ago(e.appliedAt, now)}`);
  }
  const h = s.hotspot;
  if (!h.helper) lines.push('Hotspot:    switch not installed (./manage.sh network install-guard)');
  else {
    let state = h.active ? 'on' : 'off';
    if (h.pending) state += `, switching ${h.requested}`;
    else if (h.error) state += `, last switch failed: ${clean(h.error)}`;
    lines.push(`Hotspot:    ${state}`);
  }
  return lines.join('\n') + '\n';
}

export function clientsText(rows: HotspotClient[], now?: number): string {
  if (!rows.length) return 'No devices seen yet.\n';
  const lines = [`${pad('MAC', 17)}  ${pad('STATE', 9)}  ${pad('IP', 15)}  ${pad('SIGNAL', 7)}  ${pad('NAME', 20)}  VENDOR`];
  for (const c of rows) {
    const state = c.blocked ? 'blocked' : c.connected ? 'online' : ago(c.lastSeen, now);
    const sig = c.station?.signalDbm;
    const vendor = c.randomized ? 'randomized' : clean(c.vendor) || '-';
    const name = clean(c.name || c.hostname || '-').slice(0, 20);
    lines.push(`${pad(c.mac, 17)}  ${pad(state, 9)}  ${pad(clean(c.ip) || '-', 15)}  ${pad(sig ? `${sig} dBm` : '-', 7)}  ${pad(name, 20)}  ${vendor}`);
  }
  return lines.join('\n') + '\n';
}
