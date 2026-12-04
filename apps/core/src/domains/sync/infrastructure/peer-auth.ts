import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * How two paired instances prove who they are: every request to
 * /api/sync/peer/* carries an HMAC-SHA256 over method, path (with query),
 * time, a nonce and the body's hash, made with the secret both derived at
 * pairing. The receiving side checks the signature, the time (within
 * MAX_SKEW of its own clock plus the offset learned at pairing: a Pi has no
 * real-time clock) and that the nonce was not used before.
 *
 * Big files are fetched by a container (aria2c, the maps backend), which
 * can't sign: they get a signed URL instead (blobSignature), valid for a
 * while.
 */
export const HEADER_PEER = 'x-outpost-peer';
export const HEADER_TS = 'x-outpost-ts';
export const HEADER_NONCE = 'x-outpost-nonce';
export const HEADER_SIG = 'x-outpost-sig';
export const MAX_SKEW_MS = 10 * 60_000;

const sha256 = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');

export function canonical(method: string, pathWithQuery: string, ts: string, nonce: string, body: string | Buffer = ''): string {
  return [method.toUpperCase(), pathWithQuery, ts, nonce, sha256(body)].join('\n');
}

export function sign(secret: Buffer, text: string): string {
  return createHmac('sha256', secret).update(text).digest('hex');
}

export function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

/** The headers of a signed request from instance SELF. */
export function signedHeaders(selfId: string, secret: Buffer, method: string, pathWithQuery: string): Record<string, string> {
  const ts = String(Date.now());
  const nonce = randomBytes(16).toString('hex');
  return {
    [HEADER_PEER]: selfId,
    [HEADER_TS]: ts,
    [HEADER_NONCE]: nonce,
    [HEADER_SIG]: sign(secret, canonical(method, pathWithQuery, ts, nonce)),
  };
}

/**
 * A paired device's proof that it holds the pairing secret and answers on
 * ADDRESS (its own end of the connection): HMAC over a fresh CHALLENGE and
 * that address. Asked before following an address found by discovery, so
 * neither a stranger announcing the device's id nor one passing requests on
 * to the real device can take its place: the real device signs its own
 * address, not the stranger's.
 */
export function peerProof(secret: Buffer, challenge: string, address: string): string {
  return sign(secret, ['proof', challenge, address.replace(/^::ffff:/, '').toLowerCase()].join('\n'));
}

/** The signature of a blob URL: KIND/NAME for instance FOR, until EXP (ms). */
export function blobSignature(secret: Buffer, kind: string, name: string, forId: string, exp: number): string {
  return sign(secret, ['blob', kind, name, forId, String(exp)].join('\n'));
}

/** Nonces seen within the time window: a replayed request is refused. */
export class NonceCache {
  private readonly seen = new Map<string, number>();

  /** false when NONCE was used already. */
  use(nonce: string, now = Date.now()): boolean {
    if (this.seen.size > 10_000) {
      for (const [n, until] of this.seen) if (until < now) this.seen.delete(n);
    }
    const until = this.seen.get(nonce);
    if (until !== undefined && until >= now) return false;
    this.seen.set(nonce, now + 2 * MAX_SKEW_MS);
    return true;
  }
}
