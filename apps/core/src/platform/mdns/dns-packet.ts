// A small DNS message codec for multicast DNS (RFC 1035, RFC 6762): the
// header, questions and the record types DNS-SD needs (A, PTR, TXT, SRV).
// Other record types are read past and dropped. Every packet comes from the
// network, so decoding checks every length and offset and throws
// MalformedPacket on anything that doesn't fit; compression pointers may
// only point backwards, which also rules out loops.

export const TYPE = { A: 1, PTR: 12, TXT: 16, AAAA: 28, SRV: 33, ANY: 255 } as const;

/** The largest packet read or written (a jumbo-frame mDNS packet). */
export const MAX_PACKET = 9000;

export type Question = {
  name: string;
  type: number;
  /** the QU bit: the asker prefers a unicast answer */
  unicast?: boolean;
};

export type Srv = { priority: number; weight: number; port: number; target: string };

/** A record of a type this codec knows; `flush`: the cache-flush bit (unique records). */
export type DnsRecord =
  | { name: string; type: typeof TYPE.A; ttl: number; flush?: boolean; data: string }
  | { name: string; type: typeof TYPE.PTR; ttl: number; flush?: boolean; data: string }
  | { name: string; type: typeof TYPE.TXT; ttl: number; flush?: boolean; data: string[] }
  | { name: string; type: typeof TYPE.SRV; ttl: number; flush?: boolean; data: Srv };

export type DnsPacket = {
  id: number;
  response: boolean;
  questions: Question[];
  answers: DnsRecord[];
  additionals: DnsRecord[];
};

export class MalformedPacket extends Error {}

const CLASS_IN = 1;
const FLUSH = 0x8000;
const FLAG_RESPONSE = 0x8000;
const FLAG_AUTHORITATIVE = 0x0400;
/** At most this many entries per section: a packet claiming more is refused. */
const MAX_ENTRIES = 256;

/** Names compare without case (DNS). */
export const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// ---------------------------------------------------------------- decode

class Reader {
  constructor(
    readonly buf: Buffer,
    public pos = 0,
  ) {}

  need(n: number, at = this.pos): void {
    if (n < 0 || at + n > this.buf.length) throw new MalformedPacket('truncated');
  }

  u8(): number {
    this.need(1);
    return this.buf[this.pos++];
  }

  u16(): number {
    this.need(2);
    const v = this.buf.readUInt16BE(this.pos);
    this.pos += 2;
    return v;
  }

  u32(): number {
    this.need(4);
    const v = this.buf.readUInt32BE(this.pos);
    this.pos += 4;
    return v;
  }

  /** A name at the current position (with compression); the position moves past it. */
  name(): string {
    const { name, end } = readName(this.buf, this.pos);
    this.pos = end;
    return name;
  }
}

function readName(buf: Buffer, start: number): { name: string; end: number } {
  const labels: string[] = [];
  let pos = start;
  let end = -1;
  let length = 0;
  // each pointer must go further back than the last: no loops
  let limit = start;
  for (;;) {
    if (pos >= buf.length) throw new MalformedPacket('name runs past the end');
    const len = buf[pos];
    if (len === 0) {
      if (end < 0) end = pos + 1;
      break;
    }
    if ((len & 0xc0) === 0xc0) {
      if (pos + 1 >= buf.length) throw new MalformedPacket('truncated pointer');
      const target = ((len & 0x3f) << 8) | buf[pos + 1];
      if (target >= limit) throw new MalformedPacket('forward pointer');
      if (end < 0) end = pos + 2;
      limit = target;
      pos = target;
      continue;
    }
    if ((len & 0xc0) !== 0) throw new MalformedPacket('bad label');
    if (pos + 1 + len > buf.length) throw new MalformedPacket('label runs past the end');
    length += len + 1;
    if (length > 255) throw new MalformedPacket('name too long');
    labels.push(buf.toString('utf8', pos + 1, pos + 1 + len));
    pos += 1 + len;
  }
  return { name: labels.join('.'), end };
}

function readRecord(r: Reader): DnsRecord | null {
  const name = r.name();
  const type = r.u16();
  const cls = r.u16();
  const ttl = r.u32();
  const rdlen = r.u16();
  r.need(rdlen);
  const start = r.pos;
  const endOfData = start + rdlen;
  const flush = (cls & FLUSH) !== 0;
  let rec: DnsRecord | null = null;
  if ((cls & ~FLUSH) === CLASS_IN) {
    if (type === TYPE.A && rdlen === 4) {
      rec = { name, type, ttl, flush, data: [...r.buf.subarray(start, endOfData)].join('.') };
    } else if (type === TYPE.PTR) {
      const target = readName(r.buf, start);
      if (target.end > endOfData) throw new MalformedPacket('PTR runs past its data');
      rec = { name, type, ttl, flush, data: target.name };
    } else if (type === TYPE.SRV && rdlen >= 7) {
      const b = r.buf;
      const target = readName(b, start + 6);
      if (target.end > endOfData) throw new MalformedPacket('SRV runs past its data');
      rec = { name, type, ttl, flush, data: { priority: b.readUInt16BE(start), weight: b.readUInt16BE(start + 2), port: b.readUInt16BE(start + 4), target: target.name } };
    } else if (type === TYPE.TXT) {
      const strings: string[] = [];
      let p = start;
      while (p < endOfData) {
        const len = r.buf[p];
        if (p + 1 + len > endOfData) throw new MalformedPacket('TXT runs past its data');
        if (len > 0) strings.push(r.buf.toString('utf8', p + 1, p + 1 + len));
        p += 1 + len;
      }
      rec = { name, type, ttl, flush, data: strings };
    }
  }
  r.pos = endOfData;
  return rec;
}

/** Reads a packet; throws MalformedPacket when it isn't a well-formed DNS message. */
export function decode(buf: Buffer): DnsPacket {
  if (buf.length > MAX_PACKET) throw new MalformedPacket('too large');
  const r = new Reader(buf);
  const id = r.u16();
  const flags = r.u16();
  const counts = [r.u16(), r.u16(), r.u16(), r.u16()];
  if (counts.some((c) => c > MAX_ENTRIES)) throw new MalformedPacket('too many entries');
  const questions: Question[] = [];
  for (let i = 0; i < counts[0]; i++) {
    const name = r.name();
    const type = r.u16();
    const cls = r.u16();
    questions.push({ name, type, unicast: (cls & FLUSH) !== 0 });
  }
  const answers: DnsRecord[] = [];
  const additionals: DnsRecord[] = [];
  for (let i = 0; i < counts[1]; i++) {
    const rec = readRecord(r);
    if (rec) answers.push(rec);
  }
  // authority records (probes) are read past
  for (let i = 0; i < counts[2]; i++) readRecord(r);
  for (let i = 0; i < counts[3]; i++) {
    const rec = readRecord(r);
    if (rec) additionals.push(rec);
  }
  return { id, response: (flags & FLAG_RESPONSE) !== 0, questions, answers, additionals };
}

// ---------------------------------------------------------------- encode

function nameBytes(name: string): Buffer {
  const parts: Buffer[] = [];
  for (const label of name.split('.').filter(Boolean)) {
    const b = Buffer.from(label, 'utf8');
    if (b.length > 63) throw new Error(`label too long: ${label}`);
    parts.push(Buffer.from([b.length]), b);
  }
  parts.push(Buffer.from([0]));
  const out = Buffer.concat(parts);
  if (out.length > 256) throw new Error(`name too long: ${name}`);
  return out;
}

const u16 = (n: number) => {
  const b = Buffer.alloc(2);
  b.writeUInt16BE(n);
  return b;
};
const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
};

function recordData(rec: DnsRecord): Buffer {
  switch (rec.type) {
    case TYPE.A: {
      const parts = rec.data.split('.').map(Number);
      if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) throw new Error(`not an IPv4 address: ${rec.data}`);
      return Buffer.from(parts);
    }
    case TYPE.PTR:
      return nameBytes(rec.data);
    case TYPE.SRV:
      return Buffer.concat([u16(rec.data.priority), u16(rec.data.weight), u16(rec.data.port), nameBytes(rec.data.target)]);
    case TYPE.TXT: {
      const strings = rec.data.length ? rec.data : [''];
      return Buffer.concat(
        strings.map((s) => {
          const b = Buffer.from(s, 'utf8');
          if (b.length > 255) throw new Error('TXT string too long');
          return Buffer.concat([Buffer.from([b.length]), b]);
        }),
      );
    }
  }
}

function recordBytes(rec: DnsRecord): Buffer {
  const data = recordData(rec);
  return Buffer.concat([nameBytes(rec.name), u16(rec.type), u16(CLASS_IN | (rec.flush ? FLUSH : 0)), u32(rec.ttl), u16(data.length), data]);
}

/** Writes a packet (no name compression: Outpost's packets are small). Responses are authoritative, as mDNS wants. */
export function encode(p: DnsPacket): Buffer {
  const flags = p.response ? FLAG_RESPONSE | FLAG_AUTHORITATIVE : 0;
  const out = Buffer.concat([
    u16(p.id),
    u16(flags),
    u16(p.questions.length),
    u16(p.answers.length),
    u16(0),
    u16(p.additionals.length),
    ...p.questions.map((q) => Buffer.concat([nameBytes(q.name), u16(q.type), u16(CLASS_IN | (q.unicast ? FLUSH : 0))])),
    ...p.answers.map(recordBytes),
    ...p.additionals.map(recordBytes),
  ]);
  if (out.length > MAX_PACKET) throw new Error('packet too large');
  return out;
}
