import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Subject } from 'rxjs';
import type { SessionUser } from '../auth/auth.service';
import { JsonFile } from '../storage/json-file';

/** How many entries are kept: the oldest go first. */
export const MAX_JOURNAL = 3000;
/** Entries older than this go too. */
export const JOURNAL_DAYS = 90;
/** Changes are written within this time (not on every edit: the SD card); at once on a stop. */
const FLUSH_MS = 15_000;
/**
 * The same change to the same record by the same person again within this
 * time counts up the last entry instead of adding one (a note saved as it
 * is typed is one line, not a hundred).
 */
export const COALESCE_S = 10 * 60;
const TEXT_MAX = 200;

export type JournalTone = 'crit' | 'cau' | 'ok' | 'info';

export type JournalEntry = {
  seq: number;
  /** seconds since epoch (when it last happened, for a counted entry) */
  at: number;
  /** "<area>.<what>", e.g. "board.posted", "supply.used" */
  kind: string;
  /** what it was done to: a post's, mission's, note's, item's or place's name */
  title: string;
  /** who: an account, another outpost, or null (the Pi itself) */
  by: { id: string; name: string } | null;
  /** more about it: a post's kind, a mission's status, an amount */
  detail: string | null;
  /** the record ("post:12"), to count repeats; null: never counted */
  ref: string | null;
  /** where to look in the web app */
  link: string | null;
  tone: JournalTone;
  /** how often in a row */
  count: number;
};

export type JournalInput = Pick<JournalEntry, 'kind' | 'title'> & Partial<Pick<JournalEntry, 'detail' | 'ref' | 'link' | 'tone'>>;

/** What the store needs of a request: who (set by authMiddleware). */
export type JournalSource = { user?: SessionUser } | null | undefined;

/**
 * What happened on this outpost, for everyone (the dashboard's log): posts,
 * missions, notes, supplies and places created, changed and deleted, by
 * whom, and what other outposts sent. Recorded by the domains' controllers
 * after a change succeeded (journal.record(req, ...)), and by sync. Kept in
 * CORE_DATA_DIR/journal.json, at most MAX_JOURNAL entries and JOURNAL_DAYS
 * days. Unlike the activity log (admins only) it holds no addresses and no
 * logins. `since`: when this outpost started keeping it (older changes are
 * only known from the records themselves).
 */
@Injectable()
export class JournalStore implements OnModuleInit, OnModuleDestroy {
  private readonly file = JsonFile.inDataDir<{ since?: number; entries?: JournalEntry[] }>('journal.json', () => ({}));
  /** oldest first */
  private entries: JournalEntry[] = [];
  private seq = 0;
  private started = 0;
  private flushTimer: NodeJS.Timeout | null = null;
  /** every new or counted-up entry, as it happens (live updates, notifications) */
  readonly added$ = new Subject<JournalEntry>();

  async onModuleInit(): Promise<void> {
    const raw = await this.file.load();
    this.entries = (Array.isArray(raw.entries) ? raw.entries : []).filter((e) => e && typeof e.seq === 'number' && typeof e.kind === 'string' && typeof e.at === 'number');
    this.seq = this.entries.reduce((m, e) => Math.max(m, e.seq), 0);
    this.started = typeof raw.since === 'number' ? raw.since : Math.floor(Date.now() / 1000);
    this.trim();
    if (raw.since === undefined) await this.save();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.flushTimer) await this.save();
  }

  /** Seconds since epoch: when this outpost began keeping the journal. */
  get since(): number {
    return this.started;
  }

  /** Notes that the request's user (or BY: another outpost, the Pi) did something. */
  record(src: JournalSource, e: JournalInput, by?: { id: string; name: string } | null, now = Date.now()): JournalEntry {
    const user = src?.user;
    const who = by !== undefined ? by : user ? { id: user.id, name: user.username } : null;
    const at = Math.floor(now / 1000);
    const title = e.title.slice(0, TEXT_MAX);
    const detail = e.detail?.slice(0, TEXT_MAX) ?? null;
    const last = this.entries[this.entries.length - 1];
    // the same change to the same record by the same person, just now: count it up
    const repeat =
      e.ref && last && last.ref === e.ref && last.kind === e.kind && last.by?.id === who?.id && at - last.at < COALESCE_S ? last : null;
    let entry: JournalEntry;
    if (repeat) {
      entry = { ...repeat, seq: ++this.seq, at, title, detail, tone: e.tone ?? repeat.tone, count: repeat.count + 1 };
      this.entries[this.entries.length - 1] = entry;
    } else {
      entry = { seq: ++this.seq, at, kind: e.kind, title, by: who, detail, ref: e.ref ?? null, link: e.link ?? null, tone: e.tone ?? 'info', count: 1 };
      this.entries.push(entry);
      this.trim();
    }
    this.flushTimer ??= setTimeout(() => void this.save().catch(() => undefined), FLUSH_MS).unref();
    this.added$.next(entry);
    return entry;
  }

  /** The newest first, at most LIMIT. */
  list(limit = 100): JournalEntry[] {
    return this.entries.slice(-Math.max(1, Math.min(limit, MAX_JOURNAL))).reverse();
  }

  private trim(): void {
    const oldest = Math.floor(Date.now() / 1000) - JOURNAL_DAYS * 86400;
    let from = Math.max(0, this.entries.length - MAX_JOURNAL);
    while (from < this.entries.length && this.entries[from].at < oldest) from++;
    if (from) this.entries = this.entries.slice(from);
  }

  private save(): Promise<void> {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    return this.file.save({ since: this.started, entries: this.entries });
  }
}
