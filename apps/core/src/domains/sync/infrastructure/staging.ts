import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';

const TTL_MS = 24 * 3600_000;

/**
 * Files of an imported bundle that a container fetches from core on
 * loopback (a map region, a book): one random token per file, valid a day.
 * Served by PeerController (/api/sync/peer/staged/<token>, loopback only).
 */
@Injectable()
export class Staging {
  private readonly tokens = new Map<string, { path: string; until: number }>();

  add(path: string): string {
    const now = Date.now();
    for (const [t, v] of this.tokens) if (v.until < now) this.tokens.delete(t);
    const token = randomBytes(24).toString('hex');
    this.tokens.set(token, { path, until: now + TTL_MS });
    return token;
  }

  path(token: string): string | null {
    const v = this.tokens.get(token);
    return v && v.until >= Date.now() ? v.path : null;
  }

  url(token: string): string {
    return `http://127.0.0.1:${Number(process.env.PORT) || 8080}/api/sync/peer/staged/${token}`;
  }
}
