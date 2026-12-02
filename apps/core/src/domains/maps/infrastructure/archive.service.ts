import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { open, type FileHandle } from 'node:fs/promises';
import { Compression, PMTiles, type Header, type RangeResponse, type Source } from 'pmtiles';
import { RegistryService } from './registry.service';

/** A PMTiles source reading byte ranges straight from an open file. */
export class FileHandleSource implements Source {
  constructor(
    private readonly handle: FileHandle,
    private readonly key: string,
  ) {}

  getKey(): string {
    return this.key;
  }

  async getBytes(offset: number, length: number): Promise<RangeResponse> {
    const buf = Buffer.allocUnsafe(length);
    const { bytesRead } = await this.handle.read(buf, 0, length, offset);
    // the buffer may be pooled: copy out exactly what was read
    const out = new ArrayBuffer(bytesRead);
    new Uint8Array(out).set(buf.subarray(0, bytesRead));
    return { data: out };
  }
}

/** Tile bytes handed back as stored (still compressed), to be streamed as they are. */
const untouched = async (buf: ArrayBuffer) => buf;

export type Archive = {
  pmtiles: PMTiles;
  header: Header;
  handle: FileHandle;
  /** Content-Encoding of the stored tiles; undefined when uncompressed */
  tileEncoding: string | undefined;
  contentType: string;
};

const TILE_CONTENT_TYPE: Record<number, string> = {
  1: 'application/vnd.mapbox-vector-tile',
  2: 'image/png',
  3: 'image/jpeg',
  4: 'image/webp',
  5: 'image/avif',
};

const ENCODINGS: Record<number, string | undefined> = {
  [Compression.None]: undefined,
  [Compression.Unknown]: undefined,
  [Compression.Gzip]: 'gzip',
  [Compression.Brotli]: 'br',
  [Compression.Zstd]: 'zstd',
};

/** Reads the header of a local archive (its real zoom range, a check that it is one). */
export async function readHeader(file: string): Promise<Header> {
  const handle = await open(file, 'r');
  try {
    return await new PMTiles(new FileHandleSource(handle, file)).getHeader();
  } finally {
    await handle.close();
  }
}

/** One open PMTiles handle per region, kept while core runs. */
@Injectable()
export class ArchiveService implements OnModuleDestroy {
  private readonly cache = new Map<string, Promise<Archive>>();

  constructor(private readonly registry: RegistryService) {}

  async onModuleDestroy(): Promise<void> {
    await Promise.all([...this.cache.keys()].map((name) => this.close(name)));
  }

  get(name: string): Promise<Archive> {
    let entry = this.cache.get(name);
    if (!entry) {
      entry = this.open(name).catch((err) => {
        this.cache.delete(name);
        throw err;
      });
      this.cache.set(name, entry);
    }
    return entry;
  }

  /** Drops the handle: before a region's file is replaced or deleted. */
  async close(name: string): Promise<void> {
    const entry = this.cache.get(name);
    if (!entry) return;
    this.cache.delete(name);
    await entry.then((a) => a.handle.close()).catch(() => undefined);
  }

  /** A tile as stored (compressed); undefined when there is none. */
  async readTile(name: string, z: number, x: number, y: number): Promise<Uint8Array | undefined> {
    const archive = await this.get(name);
    const result = await archive.pmtiles.getZxy(z, x, y);
    return result ? new Uint8Array(result.data) : undefined;
  }

  private async open(name: string): Promise<Archive> {
    const file = this.registry.regionFile(name);
    const handle = await open(file, 'r');
    try {
      const pmtiles = new PMTiles(new FileHandleSource(handle, file), undefined, untouched);
      const header = await pmtiles.getHeader();
      return {
        pmtiles,
        header,
        handle,
        tileEncoding: ENCODINGS[header.tileCompression],
        contentType: TILE_CONTENT_TYPE[header.tileType] ?? 'application/octet-stream',
      };
    } catch (err) {
      await handle.close();
      throw err;
    }
  }
}
