import { createReadStream } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import type { Readable } from 'node:stream';
import { constants, createDeflateRaw, crc32 } from 'node:zlib';

/**
 * A ZIP file written as a stream to a file on disk: entries one after the
 * other, each local header patched with its CRC and sizes once its data is
 * written (the file is seekable, so no data descriptors). Every entry uses
 * ZIP64 fields, so files and archives may be larger than 4 GB; unzip,
 * macOS and Windows read it. Unix modes are kept (executable scripts,
 * symlinks), names are UTF-8.
 */

const ZIP64 = 0xffffffff;
const VERSION = 45; // ZIP64
const MADE_BY = (3 << 8) | VERSION; // Unix: the external attributes are a mode
const UTF8 = 0x0800;
const STORE = 0;
const DEFLATE = 8;
const S_IFREG = 0o100000;
const S_IFLNK = 0o120000;

export type ZipEntryOptions = {
  /** permission bits (0o644, 0o755) */
  mode?: number;
  /** deflate (default true; false for what is compressed already) */
  compress?: boolean;
  mtime?: Date;
};

type Central = { name: Buffer; method: number; time: number; date: number; crc: number; comp: number; size: number; offset: number; attr: number };

function dosTime(d: Date): { time: number; date: number } {
  const year = Math.min(Math.max(d.getFullYear(), 1980), 2107);
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

export class ZipWriter {
  private pos = 0;
  private readonly entries: Central[] = [];

  private constructor(private readonly fh: FileHandle) {}

  static async create(path: string): Promise<ZipWriter> {
    return new ZipWriter(await open(path, 'w', 0o600));
  }

  /** Bytes written so far. */
  get size(): number {
    return this.pos;
  }

  /** A file from disk. */
  async addFile(name: string, source: string, opts: ZipEntryOptions = {}, signal?: AbortSignal, onBytes?: (n: number) => void): Promise<void> {
    await this.addStream(name, createReadStream(source), opts, signal, onBytes);
  }

  async addBuffer(name: string, data: Buffer, opts: ZipEntryOptions = {}): Promise<void> {
    await this.write(name, S_IFREG | ((opts.mode ?? 0o644) & 0o7777), opts.compress ?? true, opts.mtime ?? new Date(), async (sink) => sink(data));
  }

  /** A symbolic link (unzip recreates it): its target is the entry's data. */
  async addSymlink(name: string, target: string, mtime = new Date()): Promise<void> {
    await this.write(name, S_IFLNK | 0o777, false, mtime, async (sink) => sink(Buffer.from(target, 'utf8')));
  }

  /** Any stream (e.g. an image export), written as it comes. */
  async addStream(name: string, stream: Readable, opts: ZipEntryOptions = {}, signal?: AbortSignal, onBytes?: (n: number) => void): Promise<void> {
    await this.write(name, S_IFREG | ((opts.mode ?? 0o644) & 0o7777), opts.compress ?? true, opts.mtime ?? new Date(), async (sink) => {
      try {
        for await (const chunk of stream) {
          if (signal?.aborted) throw new Error('cancelled');
          const buf = chunk as Buffer;
          await sink(buf);
          onBytes?.(buf.length);
        }
      } finally {
        stream.destroy();
      }
    });
  }

  /** The central directory and the end records; closes the file. */
  async close(): Promise<void> {
    const cdOffset = this.pos;
    for (const e of this.entries) {
      const h = Buffer.alloc(46);
      h.writeUInt32LE(0x02014b50, 0);
      h.writeUInt16LE(MADE_BY, 4);
      h.writeUInt16LE(VERSION, 6);
      h.writeUInt16LE(UTF8, 8);
      h.writeUInt16LE(e.method, 10);
      h.writeUInt16LE(e.time, 12);
      h.writeUInt16LE(e.date, 14);
      h.writeUInt32LE(e.crc, 16);
      h.writeUInt32LE(ZIP64, 20);
      h.writeUInt32LE(ZIP64, 24);
      h.writeUInt16LE(e.name.length, 28);
      h.writeUInt16LE(28, 30); // extra: ZIP64 with sizes and offset
      h.writeUInt32LE(e.attr, 38);
      h.writeUInt32LE(ZIP64, 42);
      const x = Buffer.alloc(28);
      x.writeUInt16LE(0x0001, 0);
      x.writeUInt16LE(24, 2);
      x.writeBigUInt64LE(BigInt(e.size), 4);
      x.writeBigUInt64LE(BigInt(e.comp), 12);
      x.writeBigUInt64LE(BigInt(e.offset), 20);
      await this.append(Buffer.concat([h, e.name, x]));
    }
    const cdSize = this.pos - cdOffset;
    const eocd64Offset = this.pos;
    const r = Buffer.alloc(56);
    r.writeUInt32LE(0x06064b50, 0);
    r.writeBigUInt64LE(44n, 4);
    r.writeUInt16LE(MADE_BY, 12);
    r.writeUInt16LE(VERSION, 14);
    r.writeBigUInt64LE(BigInt(this.entries.length), 24);
    r.writeBigUInt64LE(BigInt(this.entries.length), 32);
    r.writeBigUInt64LE(BigInt(cdSize), 40);
    r.writeBigUInt64LE(BigInt(cdOffset), 48);
    const loc = Buffer.alloc(20);
    loc.writeUInt32LE(0x07064b50, 0);
    loc.writeBigUInt64LE(BigInt(eocd64Offset), 8);
    loc.writeUInt32LE(1, 16);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(0xffff, 8);
    end.writeUInt16LE(0xffff, 10);
    end.writeUInt32LE(ZIP64, 12);
    end.writeUInt32LE(ZIP64, 16);
    await this.append(Buffer.concat([r, loc, end]));
    await this.fh.sync();
    await this.fh.close();
  }

  /** Gives up: closes the file as it is (the caller deletes it). */
  async abort(): Promise<void> {
    await this.fh.close().catch(() => undefined);
  }

  private async append(buf: Buffer): Promise<void> {
    let done = 0;
    while (done < buf.length) {
      const { bytesWritten } = await this.fh.write(buf, done, buf.length - done, this.pos);
      done += bytesWritten;
      this.pos += bytesWritten;
    }
  }

  private async write(
    rawName: string,
    mode: number,
    compress: boolean,
    mtime: Date,
    produce: (sink: (chunk: Buffer) => Promise<void>) => Promise<void>,
  ): Promise<void> {
    const name = Buffer.from(rawName.replace(/\\/g, '/').replace(/^\/+/, ''), 'utf8');
    if (!name.length || name.length > 0xffff) throw new Error(`bad entry name: ${rawName}`);
    const method = compress ? DEFLATE : STORE;
    const { time, date } = dosTime(mtime);
    const offset = this.pos;
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(VERSION, 4);
    h.writeUInt16LE(UTF8, 6);
    h.writeUInt16LE(method, 8);
    h.writeUInt16LE(time, 10);
    h.writeUInt16LE(date, 12);
    h.writeUInt32LE(ZIP64, 18);
    h.writeUInt32LE(ZIP64, 22);
    h.writeUInt16LE(name.length, 26);
    h.writeUInt16LE(20, 28); // extra: ZIP64 with both sizes (patched below)
    const x = Buffer.alloc(20);
    x.writeUInt16LE(0x0001, 0);
    x.writeUInt16LE(16, 2);
    await this.append(Buffer.concat([h, name, x]));

    const dataStart = this.pos;
    let crc = 0;
    let size = 0;
    if (compress) {
      const deflate = createDeflateRaw({ level: 3, memLevel: 8, strategy: constants.Z_DEFAULT_STRATEGY });
      const out: Buffer[] = [];
      deflate.on('data', (c: Buffer) => out.push(c));
      const flush = async () => {
        for (const c of out.splice(0)) await this.append(c);
      };
      await produce(async (chunk) => {
        crc = crc32(chunk, crc);
        size += chunk.length;
        if (!deflate.write(chunk)) await new Promise<void>((r) => deflate.once('drain', () => r()));
        await flush();
      });
      // every compressed byte has arrived once the readable side ends
      await new Promise<void>((resolve, reject) => {
        deflate.once('error', reject);
        deflate.once('end', () => resolve());
        deflate.end();
      });
      await flush();
    } else {
      await produce(async (chunk) => {
        crc = crc32(chunk, crc);
        size += chunk.length;
        await this.append(chunk);
      });
    }
    const comp = this.pos - dataStart;

    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32LE(crc >>> 0, 0);
    await this.fh.write(crcBuf, 0, 4, offset + 14);
    const sizes = Buffer.alloc(16);
    sizes.writeBigUInt64LE(BigInt(size), 0);
    sizes.writeBigUInt64LE(BigInt(comp), 8);
    await this.fh.write(sizes, 0, 16, offset + 30 + name.length + 4);
    this.entries.push({ name, method, time, date, crc: crc >>> 0, comp, size, offset, attr: ((mode & 0xffff) << 16) >>> 0 });
  }
}
