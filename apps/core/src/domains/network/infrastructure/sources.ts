// Where the hotspot's clients come from, read without privileges:
//
// - `iw dev`: the Wi-Fi interfaces, their mode (AP = hotspot) and SSID.
// - `iw dev <if> station dump`: the stations associated right now, with
//   signal, connected time and traffic (nl80211 lets any user read these).
// - dnsmasq lease files (NetworkManager's shared mode runs its own dnsmasq,
//   /var/lib/NetworkManager/dnsmasq-<if>.leases): IP and hostname.
// - /proc/net/arp: IPs of clients without a lease (static addresses).
//
// Core runs with the host's network namespace, so all of these describe
// the Pi. Every parser takes text so the tests can feed it samples.
import { execFile } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const MAC_RE = /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/;

/** "AA-BB-CC-DD-EE-FF" / "aabb.ccdd.eeff" -> "aa:bb:cc:dd:ee:ff", else null. */
export function normalizeMac(value: string | null | undefined): string | null {
  const v = value ?? '';
  const hex = v.replace(/[^0-9a-fA-F]/g, '');
  if (hex.length !== 12 || v.replace(/[0-9a-fA-F:.\-\s]/g, '').length !== 0) return null;
  const mac = hex.match(/../g)!.join(':').toLowerCase();
  return MAC_RE.test(mac) ? mac : null;
}

/** Runs `iw ARGS`: its stdout, or null when iw is missing, fails or hangs. */
export type IwRunner = (...args: string[]) => Promise<string | null>;

/** The real `iw` (execFile, no shell), 5 s at most. */
export function iwRunner(bin: string): IwRunner {
  return (...args) =>
    new Promise((resolve) => {
      execFile(bin, args, { timeout: 5000, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' }, (err, stdout) => resolve(err ? null : stdout));
    });
}

export interface Interface {
  name: string;
  /** "AP", "managed", ... */
  type: string | null;
  ssid: string | null;
  addr: string | null;
  channel: number | null;
}

export function parseIwDev(text: string): Interface[] {
  const out: Interface[] = [];
  let cur: Interface | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('Interface ')) {
      cur = { name: line.slice('Interface '.length).trim(), type: null, ssid: null, addr: null, channel: null };
      out.push(cur);
    } else if (cur === null) {
      continue;
    } else if (line.startsWith('type ')) {
      cur.type = line.slice(5).trim();
    } else if (line.startsWith('ssid ')) {
      cur.ssid = line.slice(5);
    } else if (line.startsWith('addr ')) {
      cur.addr = normalizeMac(line.slice(5).trim());
    } else if (line.startsWith('channel ')) {
      const m = /^channel (\d+)/.exec(line);
      cur.channel = m ? Number(m[1]) : null;
    } else if (line.startsWith('phy#')) {
      cur = null;
    }
  }
  return out;
}

export interface Station {
  mac: string;
  signalDbm: number | null;
  signalAvgDbm: number | null;
  connectedSeconds: number | null;
  inactiveMs: number | null;
  rxBytes: number | null;
  txBytes: number | null;
  rxBitrate: string | null;
  txBitrate: string | null;
  authorized: boolean | null;
}

function int(value: string): number | null {
  const m = /^\s*(-?\d+)/.exec(value);
  return m ? Number(m[1]) : null;
}

/** "65.0 MBit/s MCS 7" -> "65 Mbit/s" */
function bitrate(value: string): string | null {
  const m = /^\s*([\d.]+)\s*MBit\/s/.exec(value);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? `${n} Mbit/s` : null;
}

export function parseStationDump(text: string): Map<string, Station> {
  const out = new Map<string, Station>();
  let cur: Station | null = null;
  for (const raw of text.split(/\r?\n/)) {
    if (raw.startsWith('Station ')) {
      const mac = normalizeMac(raw.split(/\s+/)[1]);
      cur = mac
        ? { mac, signalDbm: null, signalAvgDbm: null, connectedSeconds: null, inactiveMs: null, rxBytes: null, txBytes: null, rxBitrate: null, txBitrate: null, authorized: null }
        : null;
      if (cur) out.set(cur.mac, cur);
      continue;
    }
    if (cur === null || !raw.includes(':')) continue;
    const line = raw.trim();
    const i = line.indexOf(':');
    const key = line.slice(0, i).trim();
    const value = line.slice(i + 1);
    switch (key) {
      case 'signal': cur.signalDbm = int(value); break;
      case 'signal avg': cur.signalAvgDbm = int(value); break;
      case 'connected time': cur.connectedSeconds = int(value); break;
      case 'inactive time': cur.inactiveMs = int(value); break;
      case 'rx bytes': cur.rxBytes = int(value); break;
      case 'tx bytes': cur.txBytes = int(value); break;
      case 'rx bitrate': cur.rxBitrate = bitrate(value); break;
      case 'tx bitrate': cur.txBitrate = bitrate(value); break;
      case 'authorized': cur.authorized = value.trim() === 'yes'; break;
    }
  }
  return out;
}

export interface Lease {
  mac: string;
  ip: string;
  hostname: string | null;
  /** unix seconds, null = never */
  expires: number | null;
}

/** dnsmasq lease file: `<expiry> <mac> <ip> <hostname|*> <client id|*>`. */
export function parseLeases(text: string): Map<string, Lease> {
  const out = new Map<string, Lease>();
  for (const line of text.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 4 || !/^\d+$/.test(parts[0])) continue;
    const mac = normalizeMac(parts[1]);
    if (!mac || parts[2].includes(':')) continue; // skip DHCPv6 entries
    const expiry = Number(parts[0]);
    out.set(mac, { mac, ip: parts[2], hostname: parts[3] === '*' ? null : parts[3], expires: expiry || null });
  }
  return out;
}

const NEVER = 2 ** 62;

/** Every *.leases file in DIR, the newest lease per MAC wins. */
export function readLeases(dir: string): Map<string, Lease> {
  const out = new Map<string, Lease>();
  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.leases')).sort();
  } catch {
    return out;
  }
  for (const f of files) {
    let leases: Map<string, Lease>;
    try {
      leases = parseLeases(readFileSync(join(dir, f), 'utf8'));
    } catch {
      continue;
    }
    for (const [mac, lease] of leases) {
      const old = out.get(mac);
      if (!old || (lease.expires ?? NEVER) >= (old.expires ?? NEVER)) out.set(mac, lease);
    }
  }
  return out;
}

export interface ArpEntry {
  mac: string;
  ip: string;
  device: string;
}

export function parseArp(text: string): ArpEntry[] {
  const out: ArpEntry[] = [];
  for (const line of text.split(/\r?\n/).slice(1)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 6 || parts[2] === '0x0') continue; // incomplete
    const mac = normalizeMac(parts[3]);
    if (mac && mac !== '00:00:00:00:00:00') out.push({ mac, ip: parts[0], device: parts[5] });
  }
  return out;
}

export function readArp(path = '/proc/net/arp'): ArpEntry[] {
  try {
    return parseArp(readFileSync(path, 'utf8'));
  } catch {
    return [];
  }
}

export function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** One look at the hotspot. */
export interface Snapshot {
  iwAvailable: boolean;
  interfaces: Interface[];
  interface: Interface | null;
  stations: Map<string, Station>;
  leases: Map<string, Lease>;
  /** mac -> ip on the hotspot interface */
  arp: Map<string, string>;
}

/** WANTED by name, else the first interface in AP mode. */
export function pickInterface(interfaces: Interface[], wanted: string): Interface | null {
  if (wanted) return interfaces.find((i) => i.name === wanted) ?? null;
  return interfaces.find((i) => (i.type ?? '').toLowerCase() === 'ap') ?? null;
}

export interface SnapshotSources {
  iw: IwRunner;
  /** the hotspot interface (NETWORK_IFACE); empty: the first in AP mode */
  iface: string;
  leasesDir: string;
  arpPath: string;
}

export async function snapshot(src: SnapshotSources): Promise<Snapshot> {
  const dev = await src.iw('dev');
  const interfaces = dev !== null ? parseIwDev(dev) : [];
  const iface = pickInterface(interfaces, src.iface);
  const snap: Snapshot = { iwAvailable: dev !== null, interfaces, interface: iface, stations: new Map(), leases: new Map(), arp: new Map() };
  if (!iface) return snap;
  if ((iface.type ?? '').toLowerCase() === 'ap') {
    snap.stations = parseStationDump((await src.iw('dev', iface.name, 'station', 'dump')) ?? '');
  }
  snap.leases = readLeases(src.leasesDir);
  for (const e of readArp(src.arpPath)) if (e.device === iface.name) snap.arp.set(e.mac, e.ip);
  return snap;
}
