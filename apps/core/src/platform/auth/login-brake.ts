import { HttpException, HttpStatus } from '@nestjs/common';

/** After this many wrong attempts from one address, it has to wait. */
export const FREE_TRIES = 5;
const LOCK_S = 30;
const MAX_LOCK_S = 15 * 60;
/** Addresses remembered at most (the oldest is forgotten first). */
const MAX_ENTRIES = 10_000;

/**
 * The brake on logins and setup codes, per address: FREE_TRIES attempts,
 * then a wait that doubles with every further one (30 s up to 15 min).
 * attempt() counts an attempt when it starts, before it is checked
 * (checking yields, so a burst of parallel tries is braked like tries one
 * after the other); success() clears the address.
 */
export class LoginBrake {
  private readonly failures = new Map<string, { count: number; until: number }>();

  constructor(private readonly clock: () => number = () => Date.now() / 1000) {}

  /** Counts an attempt from KEY; 429 while it must wait. */
  attempt(key: string): void {
    const now = this.clock();
    const f = this.failures.get(key);
    if (f && f.until > now) {
      throw new HttpException(`Too many wrong attempts. Try again in ${Math.ceil(f.until - now)} seconds.`, HttpStatus.TOO_MANY_REQUESTS);
    }
    const count = (f?.count ?? 0) + 1;
    const lock = count >= FREE_TRIES ? Math.min(MAX_LOCK_S, LOCK_S * 2 ** (count - FREE_TRIES)) : 0;
    if (this.failures.size >= MAX_ENTRIES && !f) this.failures.delete(this.failures.keys().next().value!);
    this.failures.set(key, { count, until: now + lock });
  }

  success(key: string): void {
    this.failures.delete(key);
  }
}
