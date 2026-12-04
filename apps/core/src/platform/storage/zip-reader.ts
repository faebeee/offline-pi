import { createReadStream, createWriteStream } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createInflateRaw, crc32 } from 'node:zlib';

/**
 * Reads a ZIP file from disk: the central directory (ZIP64 too, as
 * ZipWriter writes it), then each entry as a stream, its CRC and size
 * checked while it is read. STORE and DEFLATE only, no encryption. Made
 * for files Outpost wrote (backups), but reads what unzip/macOS/Windows
 * write as well.
 */

const STORE = 0;
const DEFLATE = 8;
const S_IFMT = 0o170000;
const S_IFREG = 0o100000;
const S_IFDIR = 0o040000;
const S_IFLNK = 0o120000;
/** The end record and its comment are within this many bytes of the end. */
const TAIL = 22 + 0xffff;
/** At most this many entries (a broken or hostile file can't take the memory). */
export const MAX_ENTRIES = 200_000;

export type ZipEntry = {
  /** the name as stored, slashes, UTF-8 */
  name: string;
  /** other: a device, FIFO, ... (never extracted) */
  kind: 'file' | 'dir' | 'symlink' | 'other';
  /** permission bits from a Unix "made by" (null otherwise) */
  mode: number | null;
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  /** offset of the local header */
  offset: number;
};

export class ZipError extends Error {}

export class ZipReader {
  private constructor(
    private readonly path: string,
    private readonly fh: FileHandle,
    readonly entries: ZipEntry[],
  ) {}

  static async open(path: string): Promise<ZipReader> {
    const fh = await open(path, 'r');
    try {
      const entries = await readDirectory(fh);
      return new ZipReader(path, fh, entries);
    } catch (err) {
      await fh.close();
      throw err;
    }
  }

  async close(): Promise<void> {
    await this.fh.close().catch(() => undefined);
  }

  /** The entry's bytes, as a stream that fails on a wrong CRC or size. */
  async stream(e: ZipEntry): Promise<Readable> {
    if (e.kind !== 'file') throw new ZipError(`${e.name} is not a file`);
    if (e.method !== STORE && e.method !== DEFLATE) throw new ZipError(`${e.name}: compression method ${e.method} is not supported`);
    const h = await readAt(this.fh, e.offset, 30);
    if (h.readUInt32LE(0) !== 0x04034b50) throw new ZipError(`${e.name}: no local header`);
    if (h.readUInt16LE(6) & 1) throw new ZipError(`${e.name} is encrypted`);
    const start = e.offset + 30 + h.readUInt16LE(26) + h.readUInt16LE(28);
    const raw = e.compressedSize
      ? createReadStream(this.path, { start, end: start + e.compressedSize - 1 })
      : Readable.from([]);
    let crc = 0;
    let size = 0;
    const check = new Transform({
      transform(chunk: Buffer, _enc, done) {
        crc = crc32(chunk, crc);
        size += chunk.length;
        if (size > e.size) return done(new ZipError(`${e.name} is longer than its directory says`));
        done(null, chunk);
      },
      flush(done) {
        if (size !== e.size) return done(new ZipError(`${e.name} is shorter than its directory says`));
        if (crc >>> 0 !== e.crc) return done(new ZipError(`${e.name} is damaged (CRC)`));
        done();
      },
    });
    if (e.method === STORE) return raw.pipe(check);
    const inflate = createInflateRaw();
    raw.on('error', (err: Error) => inflate.destroy(err));
    inflate.on('error', (err) => check.destroy(err));
    return raw.pipe(inflate).pipe(check);
  }

  /** The entry's bytes in memory (small entries: a manifest). */
  async read(e: ZipEntry, max = 1024 * 1024): Promise<Buffer> {
    if (e.size > max) throw new ZipError(`${e.name} is too large`);
    const parts: Buffer[] = [];
    for await (const c of await this.stream(e)) parts.push(c as Buffer);
    return Buffer.concat(parts);
  }

  /** Writes the entry to TARGET (created with MODE), checked on the way. */
  async extract(e: ZipEntry, target: string, mode = 0o644): Promise<void> {
    await pipeline(await this.stream(e), createWriteStream(target, { mode, flags: 'w' }));
  }
}

async function readAt(fh: FileHandle, pos: number, len: number): Promise<Buffer> {
  const buf = Buffer.alloc(len);
  let got = 0;
  while (got < len) {
    const { bytesRead } = await fh.read(buf, got, len - got, pos + got);
    if (!bytesRead) throw new ZipError('the file ends early: not a complete zip');
    got += bytesRead;
  }
  return buf;
}

async function readDirectory(fh: FileHandle): Promise<ZipEntry[]> {
  const { size: fileSize } = await fh.stat();
  if (fileSize < 22) throw new ZipError('not a zip file');
  const tailLen = Math.min(fileSize, TAIL);
  const tail = await readAt(fh, fileSize - tailLen, tailLen);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ZipError('not a zip file');
  let count = tail.readUInt16LE(eocd + 10);
  let cdSize = tail.readUInt32LE(eocd + 12);
  let cdOffset = tail.readUInt32LE(eocd + 16);
  // ZIP64: the locator sits right before the end record
  const locAt = fileSize - tailLen + eocd - 20;
  if (locAt >= 0) {
    const loc = await readAt(fh, locAt, 20);
    if (loc.readUInt32LE(0) === 0x07064b50) {
      const at = Number(loc.readBigUInt64LE(8));
      const r = await readAt(fh, at, 56);
      if (r.readUInt32LE(0) !== 0x06064b50) throw new ZipError('broken ZIP64 end record');
      count = Number(r.readBigUInt64LE(32));
      cdSize = Number(r.readBigUInt64LE(40));
      cdOffset = Number(r.readBigUInt64LE(48));
    }
  }
  if (count > MAX_ENTRIES) throw new ZipError(`too many entries (${count})`);
  if (cdOffset + cdSize > fileSize) throw new ZipError('the directory lies outside the file');
  const cd = await readAt(fh, cdOffset, cdSize);
  const out: ZipEntry[] = [];
  let p = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > cd.length || cd.readUInt32LE(p) !== 0x02014b50) throw new ZipError('broken central directory');
    const madeBy = cd.readUInt16LE(p + 4) >> 8;
    const flags = cd.readUInt16LE(p + 8);
    const method = cd.readUInt16LE(p + 10);
    const crc = cd.readUInt32LE(p + 16);
    let comp = cd.readUInt32LE(p + 20);
    let size = cd.readUInt32LE(p + 24);
    const nameLen = cd.readUInt16LE(p + 28);
    const extraLen = cd.readUInt16LE(p + 30);
    const commentLen = cd.readUInt16LE(p + 32);
    const attr = cd.readUInt32LE(p + 38);
    let offset = cd.readUInt32LE(p + 42);
    const nameBuf = cd.subarray(p + 46, p + 46 + nameLen);
    const name = nameBuf.toString(flags & 0x0800 ? 'utf8' : 'latin1');
    // ZIP64 extra: the values that are 0xffffffff, in this order
    let x = p + 46 + nameLen;
    const xEnd = x + extraLen;
    while (x + 4 <= xEnd) {
      const id = cd.readUInt16LE(x);
      const len = cd.readUInt16LE(x + 2);
      if (id === 0x0001) {
        let q = x + 4;
        if (size === 0xffffffff) (size = Number(cd.readBigUInt64LE(q))), (q += 8);
        if (comp === 0xffffffff) (comp = Number(cd.readBigUInt64LE(q))), (q += 8);
        if (offset === 0xffffffff) offset = Number(cd.readBigUInt64LE(q));
      }
      x += 4 + len;
    }
    const unixMode = madeBy === 3 ? attr >>> 16 : 0;
    const type = unixMode & S_IFMT;
    const kind: ZipEntry['kind'] =
      type === S_IFLNK ? 'symlink' : type === S_IFDIR || name.endsWith('/') ? 'dir' : type === 0 || type === S_IFREG ? 'file' : 'other';
    out.push({ name, kind, mode: unixMode ? unixMode & 0o777 : null, method, crc, compressedSize: comp, size, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/**
 * A safe relative path for an entry name, or null: no absolute paths, no
 * "..", no backslashes or NUL, no empty parts.
 */
export function safeEntryPath(name: string): string | null {
  if (!name || name.includes('\0') || name.includes('\\') || name.startsWith('/') || /^[a-zA-Z]:/.test(name)) return null;
  const parts = name.replace(/\/+$/, '').split('/');
  if (parts.some((s) => s === '' || s === '.' || s === '..')) return null;
  return parts.join('/');
}
