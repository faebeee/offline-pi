import { mkdir, open, readdir, stat, type FileHandle } from 'node:fs/promises';
import { dirname, posix } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { copyDirContents, copyFileStream, safeJoin } from './files';

export type TarOptions = {
  /** leading path parts dropped from every entry (tar --strip-components) */
  strip?: number;
  /** which entries (after stripping) are written; default all */
  filter?: (path: string) => boolean;
  signal?: AbortSignal;
};

export type TarResult = { files: number; bytes: number };

const BLOCK = 512;
/** No entry this tool extracts is bigger (fonts, sprites): a stream claiming more is refused. */
const MAX_ENTRY = 256 * 1024 * 1024;

type Header = { path: string; size: number; type: string; link: string };

/**
 * Extracts a .tar.gz stream into DEST, in JavaScript (no `tar` binary, so it
 * runs wherever core does). Regular files and folders are written; links
 * (symbolic or hard) are written as copies of what they point to, since an
 * exFAT drive has neither. Understands ustar, pax (long names) and GNU long
 * names; nothing is written outside DEST.
 */
export async function extractTarGz(input: Readable | AsyncIterable<Uint8Array>, dest: string, options: TarOptions = {}): Promise<TarResult> {
  const result: TarResult = { files: 0, bytes: 0 };
  const links: { path: string; target: string }[] = [];
  const strip = options.strip ?? 0;
  const filter = options.filter ?? (() => true);

  let buffer: Buffer = Buffer.alloc(0);
  let entry: (Header & { remaining: number; padding: number; out?: FileHandle; data?: Buffer[] }) | null = null;
  let pax: Record<string, string> = {};
  let longName: string | null = null;
  let longLink: string | null = null;
  let ended = false;

  /** Path inside DEST for an archive path, or null (stripped away, filtered out, unsafe). */
  const target = (raw: string): { rel: string; full: string } | null => {
    const parts = posix.normalize(raw.replace(/\\/g, '/')).split('/').filter((p) => p && p !== '.');
    if (parts.includes('..')) return null;
    const rel = parts.slice(strip).join('/');
    if (!rel || !filter(rel)) return null;
    const full = safeJoin(dest, ...rel.split('/'));
    return full ? { rel, full } : null;
  };

  const begin = async (h: Header) => {
    const padding = (BLOCK - (h.size % BLOCK)) % BLOCK;
    if (h.type === 'x' || h.type === 'g' || h.type === 'L' || h.type === 'K') {
      if (h.size > 1024 * 1024) throw new Error('tar: oversized extended header');
      entry = { ...h, remaining: h.size, padding, data: [] };
      return;
    }
    const path = longName ?? pax.path ?? h.path;
    const link = longLink ?? pax.linkpath ?? h.link;
    const size = pax.size !== undefined ? Number(pax.size) : h.size;
    longName = longLink = null;
    pax = {};
    if (!Number.isSafeInteger(size) || size < 0 || size > MAX_ENTRY) throw new Error(`tar: bad size for ${path}`);
    const t = target(path);
    let out: FileHandle | undefined;
    if (t) {
      if (h.type === '5') await mkdir(t.full, { recursive: true });
      else if (h.type === '2') links.push({ path: t.full, target: posix.join(posix.dirname(path), link) });
      else if (h.type === '1') links.push({ path: t.full, target: link });
      else if (h.type === '0' || h.type === '\0' || h.type === '7') {
        await mkdir(dirname(t.full), { recursive: true });
        out = await open(t.full, 'w');
        result.files += 1;
        result.bytes += size;
      }
    }
    entry = { ...h, path, size, remaining: size, padding, out };
  };

  const finishEntry = async () => {
    const e = entry!;
    entry = null;
    if (e.out) await e.out.close();
    if (e.data) {
      const data = Buffer.concat(e.data);
      if (e.type === 'x') pax = parsePax(data);
      else if (e.type === 'L') longName = data.toString('utf8').replace(/\0.*$/s, '');
      else if (e.type === 'K') longLink = data.toString('utf8').replace(/\0.*$/s, '');
    }
  };

  const consume = async () => {
    for (;;) {
      if (ended) {
        buffer = Buffer.alloc(0);
        return;
      }
      if (!entry) {
        if (buffer.length < BLOCK) return;
        const block = buffer.subarray(0, BLOCK);
        buffer = buffer.subarray(BLOCK);
        if (block.every((b) => b === 0)) {
          ended = true;
          continue;
        }
        await begin(parseHeader(block));
        continue;
      }
      const e = entry as NonNullable<typeof entry>;
      if (e.remaining > 0) {
        if (!buffer.length) return;
        const n = Math.min(e.remaining, buffer.length);
        const part = buffer.subarray(0, n);
        buffer = buffer.subarray(n);
        e.remaining -= n;
        if (e.out) await e.out.write(part);
        else if (e.data) e.data.push(Buffer.from(part));
        continue;
      }
      if (e.padding > 0) {
        if (!buffer.length) return;
        const n = Math.min(e.padding, buffer.length);
        buffer = buffer.subarray(n);
        e.padding -= n;
        continue;
      }
      await finishEntry();
    }
  };

  const sink = new Writable({
    write(chunk: Buffer, _enc, cb) {
      buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
      consume().then(() => cb(), cb);
    },
    final(cb) {
      consume()
        .then(() => (entry && !ended ? Promise.reject(new Error('tar: archive is cut off')) : undefined))
        .then(() => cb(), cb);
    },
  });

  try {
    const source = input instanceof Readable ? input : Readable.from(input);
    await pipeline(source, createGunzip(), sink, { signal: options.signal });
  } finally {
    const unfinished = entry as { out?: FileHandle } | null;
    await unfinished?.out?.close().catch(() => undefined);
  }

  // links last, as copies; a link to a link resolves on a later pass
  let pending = links;
  for (let pass = 0; pending.length && pass < 8; pass++) {
    const left: typeof pending = [];
    for (const l of pending) {
      const from = target(l.target);
      const st = from ? await stat(from.full).catch(() => null) : null;
      if (!from || !st) {
        left.push(l);
        continue;
      }
      if (st.isDirectory()) await copyDirContents(from.full, l.path);
      else await copyFileStream(from.full, l.path);
      result.files += st.isDirectory() ? (await readdir(l.path)).length : 1;
    }
    if (left.length === pending.length) break;
    pending = left;
  }
  return result;
}

function parseHeader(block: Buffer): Header {
  const str = (start: number, len: number) => {
    const raw = block.subarray(start, start + len);
    const end = raw.indexOf(0);
    return raw.subarray(0, end === -1 ? len : end).toString('utf8');
  };
  const expected = octal(block.subarray(148, 156));
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : block[i];
  if (sum !== expected) throw new Error('tar: bad header checksum (not a tar archive?)');
  const name = str(0, 100);
  const prefix = block.subarray(257, 262).toString('latin1') === 'ustar' ? str(345, 155) : '';
  return {
    path: prefix ? `${prefix}/${name}` : name,
    size: size(block.subarray(124, 136)),
    type: String.fromCharCode(block[156]),
    link: str(157, 100),
  };
}

function octal(field: Buffer): number {
  const text = field.toString('latin1').replace(/\0.*$/s, '').trim();
  return text ? parseInt(text, 8) : 0;
}

/** The size field: octal, or base-256 when the top bit is set (GNU, big files). */
function size(field: Buffer): number {
  if (field[0] & 0x80) {
    let n = field[0] & 0x7f;
    for (let i = 1; i < field.length; i++) n = n * 256 + field[i];
    return n;
  }
  return octal(field);
}

/** pax records: "<length in bytes> <key>=<value>\n". */
function parsePax(data: Buffer): Record<string, string> {
  const out: Record<string, string> = {};
  let i = 0;
  while (i < data.length) {
    const space = data.indexOf(0x20, i);
    if (space === -1) break;
    const len = Number(data.subarray(i, space).toString('latin1'));
    if (!Number.isInteger(len) || len <= space - i || i + len > data.length) break;
    const body = data.subarray(space + 1, i + len).toString('utf8').replace(/\n$/, '');
    const eq = body.indexOf('=');
    if (eq > 0) out[body.slice(0, eq)] = body.slice(eq + 1);
    i += len;
  }
  return out;
}
