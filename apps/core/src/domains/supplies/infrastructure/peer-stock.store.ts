import { Injectable } from '@nestjs/common';
import { mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { CORE_DATA_DIR, JsonFile } from '../../../platform/storage/json-file';
import { CATEGORIES, type PeerStock, type SuppliesStatus, type SupplyItem } from '../domain/supplies.dto';

const DIR = join(CORE_DATA_DIR, 'sync', 'supplies');
const ID = /^[0-9a-f-]{36}$/;
const MAX_ITEMS = 5000;

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : null);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** An item from another instance: untrusted, so every field is checked. */
function cleanItem(raw: unknown): SupplyItem | null {
  const r = raw as Partial<SupplyItem> | null;
  if (!r || typeof r !== 'object' || !CATEGORIES.includes(r.category as never)) return null;
  const name = str(r.name, 100);
  if (!name) return null;
  return {
    id: num(r.id) ?? 0,
    name,
    category: r.category!,
    quantity: num(r.quantity) ?? 0,
    unit: str(r.unit, 20) ?? '',
    minimum: num(r.minimum),
    expires: typeof r.expires === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.expires) ? r.expires : null,
    location: str(r.location, 100),
    note: str(r.note, 500),
    daysLeft: num(r.daysLeft),
    expired: r.expired === true,
    expiring: r.expiring === true,
    low: r.low === true,
    updatedAt: num(r.updatedAt) ?? 0,
  };
}

/** The peer's summary, rebuilt from the checked items plus its (checked) water numbers. */
function cleanStatus(raw: unknown, items: SupplyItem[]): SuppliesStatus {
  const r = (raw ?? {}) as Partial<SuppliesStatus>;
  const s = (r.settings ?? {}) as Partial<SuppliesStatus['settings']>;
  const categories = Object.fromEntries(CATEGORIES.map((c) => [c, items.filter((i) => i.category === c).length])) as unknown as SuppliesStatus['categories'];
  const pos = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : d);
  return {
    items: items.length,
    expired: items.filter((i) => i.expired).length,
    expiring: items.filter((i) => i.expiring).length,
    low: items.filter((i) => i.low).length,
    waterLitres: pos(r.waterLitres, 0),
    waterDays: typeof r.waterDays === 'number' && Number.isFinite(r.waterDays) ? r.waterDays : null,
    categories,
    settings: { people: pos(s.people, 0), waterLitresPerDay: pos(s.waterLitresPerDay, 0), targetDays: pos(s.targetDays, 0), expiryWarningDays: pos(s.expiryWarningDays, 0) },
    updatedAt: items.length ? Math.max(...items.map((i) => i.updatedAt)) : null,
  };
}

/**
 * Copies of paired instances' stock (domain sync puts them here, the
 * Supplies screen shows them read only): CORE_DATA_DIR/sync/supplies/<id>.json.
 */
@Injectable()
export class PeerStockStore {
  async save(peerId: string, peerName: string, items: unknown[], status: unknown): Promise<number> {
    if (!ID.test(peerId)) return 0;
    const clean = items.map(cleanItem).filter((i): i is SupplyItem => !!i).slice(0, MAX_ITEMS);
    await mkdir(DIR, { recursive: true });
    const stock: PeerStock = { peerId, peerName: peerName.slice(0, 40), fetchedAt: Date.now(), items: clean, status: cleanStatus(status, clean) };
    await new JsonFile<PeerStock>(join(DIR, `${peerId}.json`), () => stock).save(stock);
    return clean.length;
  }

  async list(): Promise<PeerStock[]> {
    const out: PeerStock[] = [];
    for (const f of await readdir(DIR).catch(() => [] as string[])) {
      if (!/^[0-9a-f-]{36}\.json$/.test(f)) continue;
      try {
        out.push(JSON.parse(await readFile(join(DIR, f), 'utf8')) as PeerStock);
      } catch {
        // half-written or damaged: skip
      }
    }
    return out.sort((a, b) => a.peerName.localeCompare(b.peerName));
  }

  async remove(peerId: string): Promise<void> {
    if (ID.test(peerId)) await rm(join(DIR, `${peerId}.json`), { force: true });
  }
}
