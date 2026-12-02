import { XMLParser } from 'fast-xml-parser';

type Node = Record<string, unknown>;

/** What a Metalink 4 file (Kiwix's .meta4) says about one ZIM. */
export interface Metalink {
  name: string;
  size: number | null;
  /** the strongest checksum it lists */
  hash: { algorithm: 'sha256' | 'sha1' | 'md5'; hex: string } | null;
  /** mirror URLs, best priority first */
  urls: string[];
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  removeNSPrefix: true,
  textNodeName: '#text',
  isArray: (name) => ['file', 'hash', 'url'].includes(name),
});

const text = (v: unknown): string => {
  if (v === undefined || v === null) return '';
  if (typeof v === 'object') return text((v as Node)['#text']);
  return String(v).trim();
};

const ALGORITHMS: { type: string; algorithm: 'sha256' | 'sha1' | 'md5'; length: number }[] = [
  { type: 'sha-256', algorithm: 'sha256', length: 64 },
  { type: 'sha-1', algorithm: 'sha1', length: 40 },
  { type: 'md5', algorithm: 'md5', length: 32 },
];

/** Parses a .meta4 document (the first file in it); null when it has none. */
export function parseMetalink(xml: string): Metalink | null {
  const root = (parser.parse(xml) as Node).metalink as Node | undefined;
  const file = (root?.file as Node[] | undefined)?.[0];
  if (!file) return null;
  const hashes = (file.hash as Node[] | undefined) ?? [];
  let hash: Metalink['hash'] = null;
  for (const a of ALGORITHMS) {
    const h = hashes.find((x) => text(x['@type']).toLowerCase() === a.type);
    const hex = text(h).toLowerCase();
    if (h && new RegExp(`^[0-9a-f]{${a.length}}$`).test(hex)) {
      hash = { algorithm: a.algorithm, hex };
      break;
    }
  }
  const urls = ((file.url as Node[] | undefined) ?? [])
    .map((u, i) => ({ url: text(u), priority: Number(text(u['@priority'])) || 1000 + i }))
    .filter((u) => /^https?:\/\//.test(u.url))
    .sort((a, b) => a.priority - b.priority)
    .map((u) => u.url);
  const size = Number(text(file.size));
  return { name: text(file['@name']), size: Number.isFinite(size) && size > 0 ? size : null, hash, urls };
}
