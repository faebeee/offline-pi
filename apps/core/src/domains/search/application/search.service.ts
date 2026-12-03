import { Injectable, Logger } from '@nestjs/common';
import type { SessionUser } from '../../../platform/auth/auth.service';
import { ModulesService } from '../../../platform/modules/modules.service';
import { BoardStore } from '../../board/infrastructure/board.store';
import { SharedFolder } from '../../files/infrastructure/shared-folder';
import { KiwixClient } from '../../library/infrastructure/kiwix.client';
import { PlacesStore } from '../../maps/infrastructure/places.store';
import { MissionsStore } from '../../missions/infrastructure/missions.store';
import { NotesStore } from '../../notes/infrastructure/notes.store';
import { SuppliesStore } from '../../supplies/infrastructure/supplies.store';
import type { GlobalSearchHit, SearchKind, GlobalSearchResponse } from '../domain/search.dto';

/** Hits per kind: enough to find it, few enough that every kind shows. */
export const PER_KIND = 6;
/** Shorter queries match almost everything. */
export const MIN_QUERY = 2;
/** The Library's catalog comes from kiwix-serve; it must not hold the menu up. */
const LIBRARY_TIMEOUT_MS = 2000;

/** Lower case, accents dropped ("Zürich" finds "zurich"). */
export function fold(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** The query's words, folded; empty when too short to search. */
export function words(q: string): string[] {
  const t = fold(q.trim());
  return t.length < MIN_QUERY ? [] : t.split(/\s+/).filter(Boolean).slice(0, 8);
}

/**
 * How well a record matches: null unless every word is in the title or the
 * text; lower is better (title starts with the first word, title contains
 * it, only in the text).
 */
export function score(ws: readonly string[], title: string, text = ''): number | null {
  const t = fold(title);
  const all = text ? `${t} ${fold(text)}` : t;
  if (!ws.every((w) => all.includes(w))) return null;
  const first = ws[0] ?? '';
  return t.startsWith(first) ? 0 : ws.every((w) => t.includes(w)) ? 1 : 2;
}

/** A short piece of TEXT around the first word found, on one line. */
export function snippet(ws: readonly string[], text: string, width = 90): string | null {
  const line = text.replace(/\s+/g, ' ').trim();
  if (!line) return null;
  const folded = fold(line);
  const at = ws.map((w) => folded.indexOf(w)).find((i) => i >= 0) ?? 0;
  const start = Math.max(0, at - 30);
  const piece = line.slice(start, start + width);
  return `${start > 0 ? '…' : ''}${piece}${start + width < line.length ? '…' : ''}`;
}

type Scored = GlobalSearchHit & { score: number; order: number };

/**
 * The overall search: places, books, files, board posts, supplies, missions
 * and notes at once, for the go-to menu. Every area keeps its own data;
 * this only reads it. An area whose module is not installed is left out,
 * one that can't answer (the Library while off) is named in `skipped`.
 */
@Injectable()
export class SearchService {
  private readonly logger = new Logger('Search');

  constructor(
    private readonly modules: ModulesService,
    private readonly board: BoardStore,
    private readonly supplies: SuppliesStore,
    private readonly notes: NotesStore,
    private readonly missions: MissionsStore,
    private readonly places: PlacesStore,
    private readonly files: SharedFolder,
    private readonly kiwix: KiwixClient,
  ) {}

  async search(q: string, user: SessionUser | undefined): Promise<GlobalSearchResponse> {
    const query = q.trim().slice(0, 100);
    const ws = words(query);
    const skipped: string[] = [];
    if (!ws.length) return { q: query, hits: [], skipped };

    const lists: Scored[][] = [];
    const take = (kind: SearchKind, items: (Omit<Scored, 'kind'> & { kind?: SearchKind })[]) =>
      lists.push(
        items
          .sort((a, b) => a.score - b.score || a.order - b.order)
          .slice(0, PER_KIND)
          .map((h) => ({ ...h, kind: h.kind ?? kind })),
      );
    const on = (id: string) => this.modules.isInstalled(id) && this.visible(id, user);

    if (on('maps')) {
      const out: Omit<Scored, 'kind'>[] = [];
      this.places.list().forEach((p, i) => {
        const s = score(ws, p.name);
        if (s !== null) out.push({ id: p.id, title: p.name, detail: `${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}`, score: s, order: i });
      });
      take('place', out);
    }

    if (on('board')) {
      const out: Omit<Scored, 'kind'>[] = [];
      this.board.list(undefined, true, user).forEach((p, i) => {
        const s = score(ws, p.title, p.body);
        if (s === null) return;
        const what = { notice: 'Notice', need: 'Need', offer: 'Offer', checkin: 'Check-in' }[p.kind];
        const detail = [what, p.done ? 'done' : null, s === 2 ? snippet(ws, p.body) : null].filter(Boolean).join(' · ');
        out.push({ id: String(p.id), title: p.title, detail, score: s + (p.done ? 0.5 : 0), order: i });
      });
      take('post', out);
    }

    if (on('supplies')) {
      const out: Omit<Scored, 'kind'>[] = [];
      this.supplies.items().forEach((it, i) => {
        const s = score(ws, it.name, [it.category, it.location, it.note].filter(Boolean).join(' '));
        if (s === null) return;
        const amount = `${Number.isInteger(it.quantity) ? it.quantity : it.quantity.toFixed(1)} ${it.unit}`.trim();
        out.push({ id: String(it.id), title: it.name, detail: [amount, it.location].filter(Boolean).join(' · '), score: s, order: i });
      });
      take('supply', out);
    }

    if (on('missions')) {
      const out: Omit<Scored, 'kind'>[] = [];
      this.missions.list().forEach((m, i) => {
        const s = score(ws, m.title, m.objective);
        if (s === null) return;
        const detail = [m.status[0]!.toUpperCase() + m.status.slice(1), m.objective ? snippet(ws, m.objective, 70) : null].filter(Boolean).join(' · ');
        out.push({ id: m.id, title: m.title, detail, score: s, order: i });
      });
      take('mission', out);
    }

    if (on('notes')) {
      const out: Omit<Scored, 'kind'>[] = [];
      this.notes
        .texts()
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .forEach((n, i) => {
          const s = score(ws, n.title, n.text);
          if (s !== null) out.push({ id: n.id, title: n.title || 'Untitled', detail: snippet(ws, n.text), score: s, order: i });
        });
      take('note', out);
    }

    if (on('files')) {
      try {
        const found = await this.files.findByName((name) => score(ws, name) !== null, PER_KIND * 4);
        take(
          'file',
          found.map((e, i) => {
            const folder = e.path.includes('/') ? e.path.slice(0, e.path.lastIndexOf('/')) : '';
            const kind: SearchKind = e.kind === 'folder' ? 'folder' : 'file';
            return { kind, id: e.path, title: e.name, detail: `In /${folder}`, score: score(ws, e.name) ?? 2, order: i };
          }),
        );
      } catch (err) {
        this.logger.warn(`files not searched: ${(err as Error).message}`);
        skipped.push('Files');
      }
    }

    if (on('knowledge')) {
      if (!this.modules.isRunning('knowledge')) skipped.push('Library');
      else {
        try {
          const books = await Promise.race([
            this.kiwix.books(),
            new Promise<never>((_, reject) => setTimeout(() => reject(new Error('no answer in time')), LIBRARY_TIMEOUT_MS).unref()),
          ]);
          const out: Omit<Scored, 'kind'>[] = [];
          books.forEach((b, i) => {
            const s = score(ws, b.title, b.summary);
            if (s !== null) out.push({ id: b.viewerUrl, title: b.title, detail: b.summary ? snippet(ws, b.summary, 80) : null, score: s, order: i });
          });
          take('book', out);
        } catch (err) {
          this.logger.warn(`library not searched: ${(err as Error).message}`);
          skipped.push('Library');
        }
      }
    }

    // best matches first across kinds; within a score, the kinds' order above
    const hits = lists
      .flatMap((l, k) => l.map((h, i) => ({ h, k, i })))
      .sort((a, b) => a.h.score - b.h.score || a.k - b.k || a.i - b.i)
      .map(({ h }) => ({ kind: h.kind, id: h.id, title: h.title, detail: h.detail || null }));
    return { q: query, hits, skipped };
  }

  /** An admin-only screen stays out of a user's results. */
  private visible(id: string, user: SessionUser | undefined): boolean {
    const m = this.modules.get(id);
    return !!m && (!m.adminOnly || user?.role === 'admin');
  }
}
