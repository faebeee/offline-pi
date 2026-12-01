import { Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { blobSignature, canonical, HEADER_NONCE, HEADER_PEER, HEADER_SIG, HEADER_TS, MAX_SKEW_MS, NonceCache, safeEqualHex, sign } from '../infrastructure/peer-auth';
import { PeersStore, type StoredPeer } from '../infrastructure/peers.store';
import { BLOB_LINK_MS } from './sources';

/** clock differences between the two devices a blob link's expiry may show */
const BLOB_LINK_SLACK_MS = 3600_000;

const header = (req: Request, name: string) => {
  const v = req.headers[name];
  return typeof v === 'string' ? v : '';
};

/**
 * Checks requests to /api/sync/peer/*: authMiddleware lets them through
 * without a session, so every handler there must call verify() (or
 * verifyBlob() for a container's signed URL) first.
 */
@Injectable()
export class PeerGuard {
  private readonly nonces = new NonceCache();

  constructor(private readonly peers: PeersStore) {}

  verify(req: Request): StoredPeer {
    const peer = this.peers.find(header(req, HEADER_PEER));
    if (!peer) throw new UnauthorizedException('Not paired with this device.');
    const tsText = header(req, HEADER_TS);
    const nonce = header(req, HEADER_NONCE);
    const sig = header(req, HEADER_SIG);
    const ts = Number(tsText);
    if (!Number.isFinite(ts) || !/^[0-9a-f]{32}$/.test(nonce)) throw new UnauthorizedException('Invalid signature.');
    const expected = sign(this.peers.secret(peer), canonical(req.method, req.originalUrl, tsText, nonce));
    if (!safeEqualHex(sig, expected)) throw new UnauthorizedException('Invalid signature.');
    const offset = ts - Date.now();
    if (Math.abs(offset - peer.offsetMs) > MAX_SKEW_MS) {
      throw new UnauthorizedException("The two devices' clocks differ by more than 10 minutes: pair them again.");
    }
    if (!this.nonces.use(nonce)) throw new UnauthorizedException('Replayed request.');
    // follow slow clock drift (a Pi without real-time clock)
    if (Math.abs(offset - peer.offsetMs) > 5_000) void this.peers.update(peer.id, { offsetMs: offset }).catch(() => undefined);
    return peer;
  }

  /** A signed blob URL: /blob/<kind>/<name>?peer=<id>&exp=<ms>&sig=<hex>. */
  verifyBlob(kind: string, name: string, query: Record<string, unknown>): StoredPeer {
    const peer = typeof query.peer === 'string' ? this.peers.find(query.peer) : undefined;
    const exp = Number(query.exp);
    if (!peer || !Number.isFinite(exp) || typeof query.sig !== 'string') throw new UnauthorizedException('Invalid link.');
    if (exp < Date.now() - Math.abs(peer.offsetMs)) throw new UnauthorizedException('The link has expired.');
    // links are made for BLOB_LINK_MS: one valid for longer is not one of ours (a leaked link must run out)
    if (exp > Date.now() + BLOB_LINK_MS + BLOB_LINK_SLACK_MS + Math.abs(peer.offsetMs)) throw new UnauthorizedException('Invalid link.');
    if (!safeEqualHex(query.sig, blobSignature(this.peers.secret(peer), kind, name, peer.id, exp))) throw new UnauthorizedException('Invalid link.');
    return peer;
  }
}
