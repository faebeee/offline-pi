import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { SessionUser } from '../auth/auth.service';
import { JsonFile } from '../storage/json-file';

/** How many entries are kept: the oldest go first. */
export const MAX_ACTIVITY = 5000;
/** Entries older than this go too. */
export const ACTIVITY_DAYS = 180;
/** Changes are written within this time (not on every request: the SD card); at once on a stop. */
const FLUSH_MS = 30_000;
/** The same thing by the same person again within this time counts up the last entry. */
const REPEAT_MS = 60_000;
/** Failed logins of one name from one address within this time are one entry with a count. */
const FAILED_LOGIN_MS = 10 * 60_000;
const TARGET_MAX = 200;

export type ActivityActor = { id: string; name: string };

export type ActivityEntry = {
  seq: number;
  /** ms */
  at: number;
  /** null: nobody logged in (a failed login) */
  actor: ActivityActor | null;
  /** "<area>.<what>", e.g. "files.delete" */
  action: string;
  /** what it was done to: a file's path, a note's title, an account's name */
  target: string;
  ip: string | null;
  /** how often in a row (repeats within a short time are counted, not listed) */
  count: number;
};

/** What the store needs of a request: who (set by authMiddleware) and from where. */
export type ActivitySource = { user?: SessionUser; socket?: { remoteAddress?: string } } | null | undefined;

const plainIp = (ip: string | undefined) => ip?.replace(/^::ffff:/, '').slice(0, 64) ?? null;

/**
 * What admins did and who logged in: logins (and failed ones), accounts,
 * deleting shared data, devices, modules, sync. Kept in
 * CORE_DATA_DIR/activity.json (mode 600: names and addresses), at most
 * MAX_ACTIVITY entries and ACTIVITY_DAYS days. Read by admins only
 * (GET /api/users/activity).
 */
@Injectable()
export class ActivityStore implements OnModuleInit, OnModuleDestroy {
  private readonly file = JsonFile.inDataDir<{ entries?: ActivityEntry[] }>('activity.json', () => ({}), { mode: 0o600 });
  /** oldest first */
  private entries: ActivityEntry[] = [];
  private seq = 0;
  private flushTimer: NodeJS.Timeout | null = null;

  async onModuleInit(): Promise<void> {
    const raw = await this.file.load();
    this.entries = (Array.isArray(raw.entries) ? raw.entries : []).filter((e) => e && typeof e.seq === 'number' && typeof e.action === 'string');
    this.seq = this.entries.reduce((m, e) => Math.max(m, e.seq), 0);
    this.trim();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.flushTimer) await this.save();
  }

  /**
   * Notes that the request's user did ACTION to TARGET. BY: the actor when
   * the request has none yet (a login) or someone else acted (null: nobody).
   */
  record(src: ActivitySource, action: string, target = '', by?: { id: string; username: string } | null): void {
    const user = by === undefined ? src?.user : by;
    const actor: ActivityActor | null = user ? { id: user.id, name: user.username } : null;
    const ip = plainIp(src?.socket?.remoteAddress);
    const t = Date.now();
    const text = target.slice(0, TARGET_MAX);
    const window = action === 'auth.login-failed' ? FAILED_LOGIN_MS : REPEAT_MS;
    const same = (e: ActivityEntry) => e.action === action && e.target === text && e.ip === ip && e.actor?.id === actor?.id;
    // failed logins: any of the last few; everything else: only the latest entry
    const recent = action === 'auth.login-failed' ? this.entries.slice(-50).reverse() : this.entries.slice(-1);
    const repeat = recent.find((e) => same(e) && t - e.at < window);
    if (repeat) {
      // to the top of the list again, counted
      this.entries.splice(this.entries.indexOf(repeat), 1);
      this.entries.push({ ...repeat, seq: ++this.seq, at: t, count: repeat.count + 1 });
    } else {
      this.entries.push({ seq: ++this.seq, at: t, actor, action, target: text, ip, count: 1 });
      this.trim();
    }
    this.flushTimer ??= setTimeout(() => void this.save().catch(() => undefined), FLUSH_MS).unref();
  }

  /** Newest first, before seq BEFORE; filtered by actor id and area (the action's first part). */
  list(q: { before?: number; limit?: number; actor?: string; area?: string } = {}): { entries: ActivityEntry[]; more: boolean } {
    const limit = Math.min(Math.max(q.limit ?? 100, 1), 500);
    const out: ActivityEntry[] = [];
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const e = this.entries[i];
      if (q.before !== undefined && e.seq >= q.before) continue;
      if (q.actor && e.actor?.id !== q.actor) continue;
      if (q.area && !e.action.startsWith(`${q.area}.`)) continue;
      if (out.length === limit) return { entries: out, more: true };
      out.push(e);
    }
    return { entries: out, more: false };
  }

  private trim(): void {
    const oldest = Date.now() - ACTIVITY_DAYS * 86400_000;
    let from = Math.max(0, this.entries.length - MAX_ACTIVITY);
    while (from < this.entries.length && this.entries[from].at < oldest) from++;
    if (from) this.entries = this.entries.slice(from);
  }

  private save(): Promise<void> {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    return this.file.save({ entries: this.entries });
  }
}
