// What the network domain keeps in its data folder (NETWORK_DATA_DIR on the
// host, MODULE_DIRS.network). The file names, formats and modes are the
// ones the network container (Python) used, because root's host helpers
// (host/network-guard) read and write the same folder:
//
// - blocked.json: the block list with a note and the time, for the screen.
// - blocked.macs: the same MACs, one per line, for the host helper
//   (outpost-network-guard), which watches this file and turns it into a
//   firewall rule. Both are written atomically (temp file + rename), 644.
// - seen.json: devices seen on the hotspot (first/last seen, IP, hostname),
//   so a device stays inspectable after it left. Kept for HISTORY_DAYS.
// - enforcer.json: written by the host helper (as root) after it applied
//   blocked.macs: when, which MACs, and an error if it failed. Read only here.
// - hotspot.request: "on", "on IFACE" or "off", the hotspot switch (written
//   by install.sh or ./manage.sh network hotspot); the host helper
//   (outpost-network-hotspot.path) applies it when the file changes.
// - hotspot.json: written by the host helper after it switched the hotspot
//   (or once at install): when, what, and an error if it failed. Read only.
// - hotspot-wifi.json: the hotspot's SSID and password (host helper, 600).
//
// Writes are synchronous: the files are small, and nothing else in core can
// run between a check and its write.
import { Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { chmodSync, closeSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeMac } from './sources';

export const HISTORY_DAYS = 30;
/** seconds between writes of seen.json while devices are online */
export const SAVE_EVERY = 60;
/** the host helper ignores anything beyond this */
export const MAX_BLOCKED = 1000;
/** devices remembered at most (randomized MACs could grow the list); the oldest go first */
export const MAX_SEEN = 5000;
export const NOTE_MAX = 100;

export interface BlockedEntry {
  note: string | null;
  /** unix seconds */
  blocked_at: number;
}

export interface SeenEntry {
  first_seen: number;
  last_seen?: number;
  ip?: string;
  hostname?: string;
}

/** The host helper's report on blocking (enforcer.json). */
export interface EnforcerReport {
  applied_at?: unknown;
  macs?: unknown;
  error?: unknown;
}

/** The host helper's report on the hotspot switch (hotspot.json). */
export interface HotspotReport {
  applied_at?: unknown;
  request?: unknown;
  error?: unknown;
}

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

/**
 * Python's json.dumps(value, indent=1, sort_keys=True): keys sorted at
 * every level, one space of indent, non-ASCII as \uXXXX.
 */
export function pythonJson(value: unknown): string {
  const sort = (v: unknown): Json => {
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === 'object') {
      const out: { [k: string]: Json } = {};
      for (const k of Object.keys(v).sort()) {
        const x = (v as Record<string, unknown>)[k];
        if (x !== undefined) out[k] = sort(x);
      }
      return out;
    }
    return v as Json;
  };
  return JSON.stringify(sort(value), null, 1).replace(/[\u0080-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/** Temp file next to PATH (".name.<random>", 600 like mkstemp), chmod 644, rename over PATH. */
export function writeAtomic(path: string, dir: string, name: string, text: string): void {
  const tmp = join(dir, `.${name}.${randomBytes(6).toString('hex')}`);
  try {
    const fd = openSync(tmp, 'wx', 0o600);
    try {
      writeSync(fd, text);
    } finally {
      closeSync(fd);
    }
    chmodSync(tmp, 0o644);
    renameSync(tmp, path);
  } catch (err) {
    try {
      unlinkSync(tmp);
    } catch {
      /* gone already */
    }
    throw err;
  }
}

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

export class NetworkStore {
  private readonly logger = new Logger('NetworkStore');
  blocked = new Map<string, BlockedEntry>();
  seen = new Map<string, SeenEntry>();
  private seenSaved = 0;

  constructor(readonly dir: string) {
    mkdirSync(dir, { recursive: true });
    const blocked = this.readJson('blocked.json');
    if (isObject(blocked)) {
      for (const [k, v] of Object.entries(blocked)) {
        const mac = normalizeMac(k);
        if (mac !== k || !isObject(v) || this.blocked.size >= MAX_BLOCKED) continue;
        this.blocked.set(mac, {
          note: typeof v.note === 'string' ? v.note.slice(0, NOTE_MAX) : null,
          blocked_at: typeof v.blocked_at === 'number' ? v.blocked_at : 0,
        });
      }
    }
    const seen = this.readJson('seen.json');
    if (isObject(seen)) {
      for (const [k, v] of Object.entries(seen)) {
        const mac = normalizeMac(k);
        if (mac !== k || !isObject(v)) continue;
        const e: SeenEntry = { first_seen: typeof v.first_seen === 'number' ? v.first_seen : 0 };
        if (typeof v.last_seen === 'number') e.last_seen = v.last_seen;
        if (typeof v.ip === 'string' && v.ip) e.ip = v.ip.slice(0, 64);
        if (typeof v.hostname === 'string' && v.hostname) e.hostname = v.hostname.slice(0, 255);
        this.seen.set(mac, e);
      }
    }
    // the helper's file must match the list, e.g. after a restore
    this.writeMacs();
  }

  private readJson(name: string): unknown {
    const path = join(this.dir, name);
    try {
      return JSON.parse(readFileSync(path, 'utf8'));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') this.logger.warn(`ignoring unreadable ${path}: ${(err as Error).message}`);
      return null;
    }
  }

  private write(name: string, text: string): void {
    writeAtomic(join(this.dir, name), this.dir, name, text);
  }

  // ------------------------------------------------------------ blocking

  /** Blocks MAC (normalized); NOTE undefined keeps an existing note. Throws RangeError when the list is full. */
  block(mac: string, note: string | null | undefined): BlockedEntry {
    if (!this.blocked.has(mac) && this.blocked.size >= MAX_BLOCKED) throw new RangeError(`At most ${MAX_BLOCKED} devices can be blocked.`);
    const entry: BlockedEntry = { note: note || null, blocked_at: Math.floor(Date.now() / 1000) };
    if (this.blocked.has(mac) && (note === undefined || note === null)) entry.note = this.blocked.get(mac)!.note ?? null;
    this.blocked.set(mac, entry);
    this.saveBlocked();
    return entry;
  }

  unblock(mac: string): boolean {
    if (!this.blocked.delete(mac)) return false;
    this.saveBlocked();
    return true;
  }

  private saveBlocked(): void {
    this.write('blocked.json', pythonJson(Object.fromEntries(this.blocked)));
    this.writeMacs();
  }

  private writeMacs(): void {
    const text = [...this.blocked.keys()].sort().map((m) => `${m}\n`).join('');
    try {
      if (readFileSync(join(this.dir, 'blocked.macs'), 'utf8') === text) return; // unchanged: don't wake the host helper
    } catch {
      /* missing: write it */
    }
    this.write('blocked.macs', text);
  }

  enforcer(): EnforcerReport | null {
    const data = this.readJson('enforcer.json');
    return isObject(data) ? data : null;
  }

  // ------------------------------------------------------------- hotspot

  /**
   * "on", "on IFACE" or "off" for the host helper. Always rewritten, so
   * asking again retries a failed switch. IFACE must be validated already.
   */
  requestHotspot(on: boolean, iface?: string | null): void {
    this.write('hotspot.request', on ? (iface ? `on ${iface}\n` : 'on\n') : 'off\n');
  }

  /** The last request ("on"/"off") and when it was made (unix seconds). */
  hotspotRequest(): { requested: 'on' | 'off' | null; at: number | null } {
    const path = join(this.dir, 'hotspot.request');
    try {
      // "on", "off" or "on IFACE" (install.sh picks the interface)
      const words = readFileSync(path, 'utf8').split(/\s+/).filter(Boolean);
      const text = words[0] ?? '';
      return { requested: text === 'on' || text === 'off' ? text : null, at: Math.floor(statSync(path).mtimeMs / 1000) };
    } catch {
      return { requested: null, at: null };
    }
  }

  hotspotHelper(): HotspotReport | null {
    const data = this.readJson('hotspot.json');
    return isObject(data) ? data : null;
  }

  /** {ssid, password} of the hotspot profile, from the host helper; null without a report. */
  hotspotWifi(): { ssid: string; password: string | null } | null {
    const data = this.readJson('hotspot-wifi.json');
    if (!isObject(data) || typeof data.ssid !== 'string' || !data.ssid) return null;
    const cut = (s: string, n: number) => Array.from(s).slice(0, n).join('');
    return {
      ssid: cut(data.ssid, 32),
      password: typeof data.password === 'string' && data.password ? cut(data.password, 63) : null,
    };
  }

  // ------------------------------------------------------------- history

  /** Records DEVICES (mac -> ip/hostname) as seen at NOW (unix seconds). */
  touch(devices: Map<string, { ip?: string | null; hostname?: string | null }>, now: number): void {
    for (const [mac, info] of devices) {
      let entry = this.seen.get(mac);
      if (!entry) {
        entry = { first_seen: Math.floor(now) };
        this.seen.set(mac, entry);
      }
      entry.last_seen = Math.floor(now);
      if (info.ip) entry.ip = info.ip;
      if (info.hostname) entry.hostname = info.hostname;
    }
    if (devices.size && now - this.seenSaved >= SAVE_EVERY) this.saveSeen(now);
  }

  private saveSeen(now: number): void {
    const cutoff = now - HISTORY_DAYS * 86400;
    for (const [mac, e] of this.seen) if ((e.last_seen ?? 0) < cutoff && !this.blocked.has(mac)) this.seen.delete(mac);
    if (this.seen.size > MAX_SEEN) {
      const oldest = [...this.seen].filter(([mac]) => !this.blocked.has(mac)).sort((a, b) => (a[1].last_seen ?? 0) - (b[1].last_seen ?? 0));
      for (const [mac] of oldest.slice(0, this.seen.size - MAX_SEEN)) this.seen.delete(mac);
    }
    try {
      this.write('seen.json', pythonJson(Object.fromEntries(this.seen)));
      this.seenSaved = now;
    } catch (err) {
      this.logger.warn(`could not save seen.json: ${(err as Error).message}`);
    }
  }

  forget(mac: string): boolean {
    if (!this.seen.delete(mac)) return false;
    this.saveSeen(Date.now() / 1000);
    return true;
  }

  flush(): void {
    this.saveSeen(Date.now() / 1000);
  }
}
