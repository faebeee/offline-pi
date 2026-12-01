import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { JsonFile } from '../storage/json-file';
import { deviceOf } from './device';

export const SESSION_COOKIE = 'outpost_session';
/**
 * The session cookie of a login over HTTPS (Secure; the prefix makes the
 * browser insist on that). Separate from SESSION_COOKIE: a browser never
 * lets an http:// page replace a Secure cookie, so one name for both would
 * lock out a login over plain HTTP on the same address.
 */
export const SECURE_SESSION_COOKIE = '__Secure-outpost_session';

/** The session tokens a request carries, the HTTPS one first. */
export function sessionTokens(cookies: Record<string, string>): string[] {
  return [cookies[SECURE_SESSION_COOKIE], cookies[SESSION_COOKIE]].filter((t): t is string => !!t);
}
export const SESSION_DAYS = 30;

interface Session {
  /** sha256 of the token: the file never holds a usable token */
  id: string;
  userId: string;
  /** unix seconds */
  expires: number;
  /** unix seconds; missing for sessions from before the list of logins */
  created?: number;
  /** unix seconds, to the minute */
  seen?: number;
  /** "Chrome on Android" (deviceOf) */
  device?: string;
  /** the address it was last used from */
  ip?: string;
}

/** One login as the Users screen lists it. */
export interface SessionView {
  ref: string;
  device: string;
  ip: string | null;
  created: number | null;
  seen: number | null;
  current: boolean;
}

/** How often a session's "last used" may change, and how long it may wait for the disk. */
const SEEN_STEP_S = 60;
const SEEN_FLUSH_MS = 5 * 60_000;
/** At most this many logins per account: the oldest one ends. */
export const MAX_SESSIONS_PER_USER = 50;

/** A handle for one session: neither the token nor its hash leaves core. */
const refOf = (id: string) => createHash('sha256').update(`ref:${id}`).digest('hex').slice(0, 16);
const plainIp = (ip: string | undefined) => ip?.replace(/^::ffff:/, '').slice(0, 64);

const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const now = () => Math.floor(Date.now() / 1000);

/**
 * Logins: a random token in an httpOnly cookie, its hash in
 * CORE_DATA_DIR/sessions.json, so a restart of core logs nobody out. A
 * session lasts SESSION_DAYS; logging out, a new password or deleting the
 * account ends it.
 */
@Injectable()
export class SessionsStore implements OnModuleInit, OnModuleDestroy {
  private readonly file = JsonFile.inDataDir<{ sessions?: Session[] }>('sessions.json', () => ({}), { mode: 0o600 });
  private sessions = new Map<string, Session>();
  private flushTimer: NodeJS.Timeout | null = null;

  async onModuleInit(): Promise<void> {
    const raw = await this.file.load();
    for (const s of raw.sessions ?? []) if (s.expires > now()) this.sessions.set(s.id, s);
  }

  async onModuleDestroy(): Promise<void> {
    if (this.flushTimer) await this.save();
  }

  async create(userId: string, meta: { userAgent?: string; ip?: string } = {}): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    const t = now();
    this.sessions.set(digest(token), {
      id: digest(token),
      userId,
      expires: t + SESSION_DAYS * 86400,
      created: t,
      seen: t,
      device: deviceOf(meta.userAgent),
      ip: plainIp(meta.ip),
    });
    // the oldest logins of this account end beyond the limit
    // last used first; within the same second the newer login (the map keeps them in order)
    const mine = [...this.sessions.values()]
      .filter((s) => s.userId === userId)
      .reverse()
      .sort((a, b) => (b.seen ?? 0) - (a.seen ?? 0));
    for (const s of mine.slice(MAX_SESSIONS_PER_USER)) this.sessions.delete(s.id);
    await this.save();
    return token;
  }

  /**
   * A request used TOKEN from IP: remembered for the list of logins, at
   * most once a minute and written to the disk within 5 minutes (not on
   * every request: the SD card).
   */
  touch(token: string, ip: string | undefined): void {
    const s = this.sessions.get(digest(token));
    if (!s) return;
    const t = now();
    const addr = plainIp(ip);
    if (t - (s.seen ?? 0) < SEEN_STEP_S && (!addr || addr === s.ip)) return;
    s.seen = t;
    if (addr) s.ip = addr;
    this.flushTimer ??= setTimeout(() => void this.save().catch(() => undefined), SEEN_FLUSH_MS).unref();
  }

  /** The logins of an account, the last used first; CURRENT: the tokens of the asking request. */
  list(userId: string, current: readonly string[] = []): SessionView[] {
    const mine = new Set(current.map(digest));
    const t = now();
    return [...this.sessions.values()]
      .filter((s) => s.userId === userId && s.expires > t)
      .reverse()
      .sort((a, b) => (b.seen ?? 0) - (a.seen ?? 0))
      .map((s) => ({
        ref: refOf(s.id),
        device: s.device ?? 'Unknown device',
        ip: s.ip ?? null,
        created: s.created ?? null,
        seen: s.seen ?? null,
        current: mine.has(s.id),
      }));
  }

  /** Ends one login of an account (by its ref); false if there is no such login. */
  async revokeRef(userId: string, ref: string): Promise<boolean> {
    const s = [...this.sessions.values()].find((x) => x.userId === userId && refOf(x.id) === ref);
    if (!s) return false;
    this.sessions.delete(s.id);
    await this.save();
    return true;
  }

  /** The user id of a valid token, else null. */
  userOf(token: string | undefined): string | null {
    if (!token) return null;
    const s = this.sessions.get(digest(token));
    if (!s) return null;
    if (s.expires <= now()) {
      this.sessions.delete(s.id);
      return null;
    }
    return s.userId;
  }

  async revoke(token: string | undefined): Promise<void> {
    if (token && this.sessions.delete(digest(token))) await this.save();
  }

  /** End every session of a user, except KEEP (the one changing its password). */
  async revokeUser(userId: string, keep?: string): Promise<void> {
    const keepId = keep ? digest(keep) : null;
    let changed = false;
    for (const s of [...this.sessions.values()]) {
      if (s.userId === userId && s.id !== keepId) {
        this.sessions.delete(s.id);
        changed = true;
      }
    }
    if (changed) await this.save();
  }

  private save(): Promise<void> {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    const t = now();
    return this.file.save({ sessions: [...this.sessions.values()].filter((s) => s.expires > t) });
  }
}
