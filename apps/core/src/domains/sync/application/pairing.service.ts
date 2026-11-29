import { BadGatewayException, BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { createHmac, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomInt, timingSafeEqual, type KeyObject } from 'node:crypto';
import { InstanceService } from '../../../platform/instance/instance.service';
import type { PairCode, PeerView } from '../domain/sync.dto';
import { WIRE_VERSION } from '../domain/wire';
import { normalizeUrl, peerError } from '../infrastructure/peer.client';
import { PeersStore } from '../infrastructure/peers.store';

const CODE_TTL_MS = 10 * 60_000;
const MAX_TRIES = 5;
/** no 0/O, 1/I/L: easy to read out and type */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const ID = /^[0-9a-f-]{36}$/;

/** The public pairing request (POST /api/sync/pair): the other side's half. */
export type PairHello = { version: number; instance: { id: string; name: string }; port: number; pub: string; proof: string; now?: number };
export type PairAnswer = { version: number; instance: { id: string; name: string }; pub: string; proof: string; now: number };

const proof = (code: string, ...parts: string[]) => createHmac('sha256', code).update(['outpost-pair-1', ...parts].join('|')).digest('hex');
const equalHex = (a: string, b: string) => {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
};

function keyPair(): { pub: string; priv: KeyObject } {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  return { pub: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'), priv: privateKey };
}

function publicKey(b64: string): KeyObject {
  try {
    const key = createPublicKey({ key: Buffer.from(b64, 'base64'), format: 'der', type: 'spki' });
    if (key.asymmetricKeyType !== 'x25519') throw new Error('wrong key type');
    return key;
  } catch {
    throw new BadRequestException('Invalid pairing key.');
  }
}

/** Both sides derive the same 32-byte secret from the key exchange; the code binds it to this pairing. */
function deriveSecret(priv: KeyObject, otherPub: string, code: string, idA: string, idB: string): Buffer {
  const shared = diffieHellman({ privateKey: priv, publicKey: publicKey(otherPub) });
  const ids = [idA, idB].sort().join('|');
  return Buffer.from(hkdfSync('sha256', shared, code, `outpost-sync-1|${ids}`, 32));
}

/**
 * Pairing two instances, like Bluetooth: A shows an 8-character code (valid
 * 10 minutes, one use, 5 tries), B's admin types it with A's address.
 * B -> A: B's X25519 public key and a proof that it knows the code; A -> B:
 * A's key and its proof. Both derive the pairing secret from the key
 * exchange (an eavesdropper on the LAN learns nothing usable) and keep it in
 * peers.json. The code itself never travels.
 */
@Injectable()
export class PairingService {
  private readonly log = new Logger('Pairing');
  private open: { code: string; expiresAt: number; tries: number } | null = null;
  /** public endpoint brake: attempts per minute, counted when they start */
  private attempts: number[] = [];

  constructor(
    private readonly instance: InstanceService,
    private readonly peers: PeersStore,
  ) {}

  code(): PairCode | null {
    if (this.open && this.open.expiresAt < Date.now()) this.open = null;
    return this.open ? { code: this.open.code, expiresAt: this.open.expiresAt } : null;
  }

  newCode(): PairCode {
    let code = '';
    for (let i = 0; i < 8; i++) code += ALPHABET[randomInt(ALPHABET.length)];
    this.open = { code, expiresAt: Date.now() + CODE_TTL_MS, tries: 0 };
    return { code, expiresAt: this.open.expiresAt };
  }

  cancelCode(): void {
    this.open = null;
  }

  /** A (shows the code): answers B's request. Public, braked. */
  async answer(hello: PairHello, remoteAddress: string | undefined): Promise<PairAnswer> {
    const now = Date.now();
    this.attempts = this.attempts.filter((t) => now - t < 60_000);
    if (this.attempts.length >= 10) throw new HttpException('Too many pairing attempts. Wait a minute.', HttpStatus.TOO_MANY_REQUESTS);
    this.attempts.push(now);

    const h = hello as Partial<PairHello>;
    if (h.version !== WIRE_VERSION) throw new BadRequestException('The other device runs another version of outpost: update both.');
    const id = h.instance?.id;
    const name = typeof h.instance?.name === 'string' ? h.instance.name.trim().slice(0, 40) : '';
    const port = Number(h.port);
    if (typeof id !== 'string' || !ID.test(id) || !name || !Number.isInteger(port) || port < 1 || port > 65535) throw new BadRequestException('Invalid pairing request.');
    if (typeof h.pub !== 'string' || typeof h.proof !== 'string' || h.pub.length > 200) throw new BadRequestException('Invalid pairing request.');
    if (id === this.instance.id) throw new BadRequestException("That's this device itself.");

    const open = this.code();
    if (!open || !this.open) throw new ForbiddenException('No pairing code is open on this device: show one first.');
    this.open.tries += 1;
    if (!equalHex(h.proof, proof(open.code, h.pub, id))) {
      if (this.open.tries >= MAX_TRIES) this.open = null;
      throw new ForbiddenException('Wrong pairing code.');
    }
    // checked again after the awaits below (one use)
    const code = open.code;
    this.open = null;

    const mine = keyPair();
    const secret = deriveSecret(mine.priv, h.pub, code, this.instance.id, id);
    const host = (remoteAddress ?? '').replace(/^::ffff:/, '');
    const url = host.includes(':') ? `http://[${host}]:${port}` : `http://${host}:${port}`;
    // its clock minus ours (a Pi without real-time clock can be far off)
    const offsetMs = typeof h.now === 'number' && Number.isFinite(h.now) ? h.now - now : 0;
    await this.peers.upsert({ id, name, url, secret: secret.toString('base64'), pairedAt: Date.now(), offsetMs });
    this.log.log(`Paired with ${name} (${url})`);
    return { version: WIRE_VERSION, instance: { id: this.instance.id, name: this.instance.name }, pub: mine.pub, proof: proof(code, mine.pub, h.pub, this.instance.id), now: Date.now() };
  }

  /** B (types the code): asks A at URL. */
  async pair(input: string, code: string): Promise<PeerView> {
    const url = normalizeUrl(input);
    const mine = keyPair();
    const hello: PairHello = {
      version: WIRE_VERSION,
      instance: { id: this.instance.id, name: this.instance.name },
      port: Number(process.env.PORT) || 8080,
      pub: mine.pub,
      proof: proof(code, mine.pub, this.instance.id),
      now: Date.now(),
    };
    let res: Response;
    const started = Date.now();
    try {
      res = await fetch(`${url}/api/sync/pair`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(hello),
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      throw peerError(url, err);
    }
    const body = (await res.json().catch(() => ({}))) as Partial<PairAnswer> & { message?: string };
    if (!res.ok) throw new BadGatewayException(body.message ?? `${url} answered ${res.status}`);
    const id = body.instance?.id;
    const name = typeof body.instance?.name === 'string' ? body.instance.name.trim().slice(0, 40) : '';
    if (typeof id !== 'string' || !ID.test(id) || !name || typeof body.pub !== 'string' || typeof body.proof !== 'string') {
      throw new BadGatewayException(`${url} is not an outpost that can pair.`);
    }
    if (!equalHex(body.proof, proof(code, body.pub, mine.pub, id))) throw new BadGatewayException("The other device's answer doesn't match the code: try again.");
    if (id === this.instance.id) throw new ConflictException("That's this device itself.");
    const secret = deriveSecret(mine.priv, body.pub, code, this.instance.id, id);
    // its clock minus ours, at the middle of the round trip
    const offsetMs = typeof body.now === 'number' ? body.now - (started + Date.now()) / 2 : 0;
    const peer = await this.peers.upsert({ id, name, url, secret: secret.toString('base64'), pairedAt: Date.now(), offsetMs });
    this.log.log(`Paired with ${name} (${url})`);
    return this.peers.view(peer);
  }
}
