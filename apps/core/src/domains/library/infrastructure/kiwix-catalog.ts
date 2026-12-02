import { Logger } from '@nestjs/common';
import { XMLParser } from 'fast-xml-parser';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { writeAtomic, zimKey } from './content-dir';
import { parseMetalink, type Metalink } from './metalink';

type Node = Record<string, unknown>;

/** The newest file of one key in the Kiwix catalog. */
export interface CatalogRow {
  key: string;
  /** e.g. wikipedia_en_all_maxi_2026-10.zim */
  file: string;
  /** approximate size from the catalog, bytes */
  size: number;
  /** the .meta4 (mirrors and checksums) */
  url: string;
}

export const CATALOG_URL = 'https://library.kiwix.org/catalog/v2/entries?count=100000';
const CATALOG_TTL_MS = 24 * 3600_000;
/** the whole catalog is some 10 MB; anything far bigger is not it */
const CATALOG_MAX_BYTES = 200 * 1024 ** 2;
const META4_MAX_BYTES = 4 * 1024 ** 2;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  removeNSPrefix: true,
  isArray: (name) => ['entry', 'link'].includes(name),
});

/** Every ZIM link in an OPDS feed, the newest file per key. */
export function parseCatalog(xml: string): Map<string, CatalogRow> {
  const feed = (parser.parse(xml) as Node).feed as Node | undefined;
  const out = new Map<string, CatalogRow>();
  for (const entry of (feed?.entry as Node[] | undefined) ?? []) {
    for (const link of (entry.link as Node[] | undefined) ?? []) {
      if (link['@type'] !== 'application/x-zim') continue;
      const url = String(link['@href'] ?? '');
      const file = url.replace(/^.*\//, '').replace(/\.meta4$/, '');
      if (!url || !file.endsWith('.zim')) continue;
      const key = zimKey(file);
      const prev = out.get(key);
      if (!prev || file > prev.file) out.set(key, { key, file, size: Number(link['@length']) || 0, url });
    }
  }
  return out;
}

async function fetchText(url: string, maxBytes: number, timeoutMs: number, signal?: AbortSignal): Promise<string> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const res = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error(`HTTP ${res.status}`);
  }
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    bytes += chunk.length;
    if (bytes > maxBytes) throw new Error('answer too big');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * The Kiwix online catalog: which file is the newest of each book and where
 * its .meta4 is. Cached in .cache/catalog.xml for a day; offline, the cached
 * copy is used however old.
 */
export class KiwixCatalog {
  private readonly logger = new Logger('library');

  constructor(
    private readonly cacheDir: () => string,
    private readonly url = process.env.KNOWLEDGE_CATALOG_URL || CATALOG_URL,
  ) {}

  /** The catalog by key; throws when it can't be fetched and there is no cached copy. */
  async rows(signal?: AbortSignal): Promise<Map<string, CatalogRow>> {
    const file = join(this.cacheDir(), 'catalog.xml');
    const age = await stat(file).then((s) => Date.now() - s.mtimeMs, () => Infinity);
    if (age >= CATALOG_TTL_MS) {
      this.logger.log('Fetching the Kiwix catalog...');
      try {
        const xml = await fetchText(this.url, CATALOG_MAX_BYTES, 120_000, signal);
        await writeAtomic(file, xml);
        return parseCatalog(xml);
      } catch (err) {
        if (signal?.aborted) throw err;
        if (age === Infinity) {
          this.logger.warn(`The Kiwix catalog could not be fetched (offline?) and there is no cached copy: ${(err as Error).message}`);
          throw new Error('The Kiwix catalog could not be fetched (no internet?).');
        }
        this.logger.warn('The Kiwix catalog could not be fetched (offline?); using the cached copy.');
      }
    }
    return parseCatalog(await readFile(file, 'utf8'));
  }

  /** A book's .meta4: its mirrors, exact size and checksum. */
  async metalink(url: string, signal?: AbortSignal): Promise<Metalink> {
    const meta = parseMetalink(await fetchText(url, META4_MAX_BYTES, 60_000, signal));
    if (!meta) throw new Error('the .meta4 lists no file');
    return meta;
  }
}
