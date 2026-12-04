// Finding other outposts on the network: DNS-SD over multicast DNS
// (RFC 6763, RFC 6762), without Nest or sockets (tested in
// discovery.spec.ts). Each outpost announces the service type
// _outpost._tcp with its instance id, name and version; the Sync screen
// lists the others. Anyone on the network can announce anything, so what is
// found here is only a hint: pairing still needs the code, and a paired
// device's address is only followed once it proved it holds the pairing
// secret (DiscoveryService).
import { sameName, TYPE, type DnsPacket, type DnsRecord, type Question } from '../../../platform/mdns/dns-packet';
import { permittedIp } from '../../../platform/tls/tls.service';

export const SERVICE = '_outpost._tcp.local';
/** DNS-SD's list of service types (RFC 6763, 9). */
export const SERVICES = '_services._dns-sd._udp.local';

/** RFC 6762: 120 s for records with a host name or address, 75 min for the rest. */
const TTL_HOST = 120;
const TTL_OTHER = 4500;

/** What this outpost announces. */
export type Self = { id: string; name: string; version: string | null; port: number };

/** An outpost found on the network. */
export type Found = { id: string; name: string; version: string | null; port: number; addresses: string[]; lastSeen: number };

/** A DNS label from a display name: no dots (they separate labels), no control characters, at most 63 bytes. */
export function label(text: string): string {
  // eslint-disable-next-line no-control-regex
  let s = text.replace(/[\u0000-\u001f\u007f.]/g, '-').trim() || 'outpost';
  while (Buffer.byteLength(s, 'utf8') > 63) s = s.slice(0, -1);
  return s;
}

/** The names this outpost announces: unique by its id, so two outposts never collide. */
export function ownNames(self: Self): { instance: string; host: string } {
  const short = self.id.replace(/[^0-9a-f]/gi, '').slice(0, 8).toLowerCase();
  return { instance: `${label(`${self.name.slice(0, 40)} (${short})`)}.${SERVICE}`, host: `outpost-${short}.local` };
}

/** The TXT strings: key=value (RFC 6763, 6). */
export function txt(self: Self): string[] {
  const out = [`id=${self.id}`, `name=${self.name.slice(0, 64)}`];
  if (self.version) out.push(`v=${self.version.slice(0, 32)}`);
  return out;
}

/** This outpost's records, with ADDRESS (the interface's) as its host's address. TTL 0: goodbye. */
export function ownRecords(self: Self, address: string, ttl?: number): { ptr: DnsRecord; srv: DnsRecord; txt: DnsRecord; a: DnsRecord } {
  const { instance, host } = ownNames(self);
  return {
    ptr: { name: SERVICE, type: TYPE.PTR, ttl: ttl ?? TTL_OTHER, data: instance },
    srv: { name: instance, type: TYPE.SRV, ttl: ttl ?? TTL_HOST, flush: true, data: { priority: 0, weight: 0, port: self.port, target: host } },
    txt: { name: instance, type: TYPE.TXT, ttl: ttl ?? TTL_OTHER, flush: true, data: txt(self) },
    a: { name: host, type: TYPE.A, ttl: ttl ?? TTL_HOST, flush: true, data: address },
  };
}

/** The unsolicited announcement (or with TTL 0 the goodbye) on an interface with ADDRESS. */
export function announcement(self: Self, address: string, ttl?: number): DnsPacket {
  const r = ownRecords(self, address, ttl);
  return { id: 0, response: true, questions: [], answers: [r.ptr, r.srv, r.txt, r.a], additionals: [] };
}

/** The question that finds every outpost. */
export function browseQuery(): DnsPacket {
  return { id: 0, response: false, questions: [{ name: SERVICE, type: TYPE.PTR }], answers: [], additionals: [] };
}

const asks = (q: Question, name: string, ...types: number[]) => sameName(q.name, name) && (q.type === TYPE.ANY || types.includes(q.type));

/**
 * The answer to a query about this outpost, on the interface with ADDRESS:
 * the browse question (PTR), its own SRV/TXT, its host's A, or the list of
 * service types. Null when nothing asked concerns it. Known answers the
 * asker listed are left out (RFC 6762, 7.1).
 */
export function answer(query: DnsPacket, self: Self, address: string): DnsPacket | null {
  if (query.response) return null;
  const r = ownRecords(self, address);
  const { instance, host } = ownNames(self);
  const answers: DnsRecord[] = [];
  const additionals: DnsRecord[] = [];
  const add = (list: DnsRecord[], rec: DnsRecord) => {
    if (!answers.includes(rec) && !additionals.includes(rec)) list.push(rec);
  };
  for (const q of query.questions) {
    if (asks(q, SERVICES, TYPE.PTR)) {
      answers.push({ name: SERVICES, type: TYPE.PTR, ttl: TTL_OTHER, data: SERVICE });
    }
    if (asks(q, SERVICE, TYPE.PTR)) {
      const known = query.answers.some((k) => k.type === TYPE.PTR && sameName(k.name, SERVICE) && sameName(k.data, instance) && k.ttl > TTL_OTHER / 2);
      if (!known) {
        add(answers, r.ptr);
        add(additionals, r.srv);
        add(additionals, r.txt);
        add(additionals, r.a);
      }
    }
    if (asks(q, instance, TYPE.SRV, TYPE.TXT)) {
      if (q.type !== TYPE.TXT) add(answers, r.srv);
      if (q.type !== TYPE.SRV) add(answers, r.txt);
      add(additionals, r.a);
    }
    if (asks(q, host, TYPE.A)) add(answers, r.a);
  }
  // an answer also listed as additional goes only once
  const extra = additionals.filter((a) => !answers.includes(a));
  return answers.length ? { id: 0, response: true, questions: [], answers, additionals: extra } : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The TXT strings as a map (first occurrence wins, keys without case). */
export function txtMap(strings: string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const s of strings) {
    const eq = s.indexOf('=');
    const key = (eq < 0 ? s : s.slice(0, eq)).toLowerCase();
    if (key && !out.has(key)) out.set(key, eq < 0 ? '' : s.slice(eq + 1));
  }
  return out;
}

/** A display text from the network: control characters out, trimmed, at most MAX characters. */
function clean(text: string | undefined, max: number): string {
  // eslint-disable-next-line no-control-regex
  return (text ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
}

type Expiring<T> = { value: T; until: number; at: number };

/** Found outposts not heard from for this long are left out of the list (each one answers the browse query every minute). */
export const FRESH_MS = 5 * 60_000;

/**
 * What the network said about other outposts, from the responses seen:
 * service instances (PTR), their SRV and TXT, and host addresses (A), each
 * kept until its TTL runs out (a goodbye removes it at once). Bounded:
 * at most MAX entries per kind; a full table takes no new names until
 * entries expire. The list only shows outposts heard from within
 * FRESH_MS: a PTR record lives 75 minutes after a device left without a
 * goodbye.
 */
export class Browser {
  private readonly instances = new Map<string, Expiring<true>>();
  private readonly srv = new Map<string, Expiring<{ port: number; target: string }>>();
  private readonly txt = new Map<string, Expiring<Map<string, string>>>();
  private readonly hosts = new Map<string, Expiring<Set<string>>>();
  /** the address a response about an instance came from: an address when its A record is missing */
  private readonly senders = new Map<string, Expiring<string>>();

  constructor(private readonly max = 128) {}

  /** Takes in a response; FROM is the address it came from. */
  ingest(packet: DnsPacket, from: string, now = Date.now()): void {
    if (!packet.response) return;
    this.prune(now);
    for (const rec of [...packet.answers, ...packet.additionals]) {
      const until = now + Math.min(rec.ttl, TTL_OTHER) * 1000;
      const key = rec.name.toLowerCase();
      if (rec.type === TYPE.PTR && sameName(rec.name, SERVICE)) {
        const inst = rec.data.toLowerCase();
        if (!inst.endsWith(`.${SERVICE}`)) continue;
        this.put(this.instances, inst, true, until, rec.ttl, now);
        this.put(this.senders, inst, from.replace(/^::ffff:/, ''), until, rec.ttl, now);
      } else if (rec.type === TYPE.SRV && key.endsWith(`.${SERVICE}`)) {
        this.put(this.srv, key, { port: rec.data.port, target: rec.data.target.toLowerCase() }, until, rec.ttl, now);
        this.put(this.senders, key, from.replace(/^::ffff:/, ''), until, rec.ttl, now);
      } else if (rec.type === TYPE.TXT && key.endsWith(`.${SERVICE}`)) {
        this.put(this.txt, key, txtMap(rec.data), until, rec.ttl, now);
      } else if (rec.type === TYPE.A) {
        const old = this.hosts.get(key);
        // cache-flush: this packet's addresses replace the old ones
        const set = rec.flush || !old ? new Set<string>() : old.value;
        if (rec.ttl === 0) {
          set.delete(rec.data);
          if (set.size === 0) this.hosts.delete(key);
          continue;
        }
        if (set.size < 8) set.add(rec.data);
        this.put(this.hosts, key, set, Math.max(until, old && !rec.flush ? old.until : 0), rec.ttl, now);
      }
    }
  }

  /** Host names whose address is still missing (to ask for). */
  missingHosts(now = Date.now()): string[] {
    this.prune(now);
    const out = new Set<string>();
    for (const [inst] of this.instances) {
      const s = this.srv.get(inst);
      if (s && !this.hosts.has(s.value.target)) out.add(s.value.target);
    }
    return [...out];
  }

  /** The outposts found, without SELF; only private IPv4 addresses (permittedIp) count. */
  list(selfId: string, now = Date.now()): Found[] {
    this.prune(now);
    const byId = new Map<string, Found>();
    for (const [inst, entry] of this.instances) {
      // renewed by any record about the instance (a PTR alone may be known to the asker and left out)
      const seen = Math.max(entry.at, this.srv.get(inst)?.at ?? 0, this.txt.get(inst)?.at ?? 0);
      if (now - seen > FRESH_MS) continue;
      const s = this.srv.get(inst)?.value;
      const t = this.txt.get(inst)?.value;
      const id = t?.get('id')?.toLowerCase();
      if (!s || !t || !id || !UUID.test(id) || id === selfId.toLowerCase()) continue;
      if (!Number.isInteger(s.port) || s.port < 1 || s.port > 65535) continue;
      const addrs = new Set(this.hosts.get(s.target)?.value ?? []);
      const sender = this.senders.get(inst)?.value;
      if (addrs.size === 0 && sender) addrs.add(sender);
      const addresses = [...addrs].filter(permittedIp).sort();
      if (!addresses.length) continue;
      const found: Found = {
        id,
        name: clean(t.get('name'), 64) || clean(inst.slice(0, -SERVICE.length - 1), 64) || 'outpost',
        version: clean(t.get('v'), 32) || null,
        port: s.port,
        addresses,
        lastSeen: seen,
      };
      const prev = byId.get(id);
      if (!prev || prev.lastSeen < found.lastSeen) byId.set(id, found);
    }
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }

  private put<T>(map: Map<string, Expiring<T>>, key: string, value: T, until: number, ttl: number, now: number): void {
    if (ttl === 0) {
      map.delete(key);
      return;
    }
    if (!map.has(key) && map.size >= this.max) return;
    map.set(key, { value, until, at: now });
  }

  private prune(now: number): void {
    for (const map of [this.instances, this.srv, this.txt, this.hosts, this.senders] as Map<string, Expiring<unknown>>[]) {
      for (const [k, e] of map) if (e.until <= now) map.delete(k);
    }
  }
}
