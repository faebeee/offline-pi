import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { TYPE } from '../../../platform/mdns/dns-packet';
import { MdnsSocket, type MdnsInterface } from '../../../platform/mdns/mdns-socket';
import { InstanceService } from '../../../platform/instance/instance.service';
import { outpostVersion } from '../../system/application/backup.service';
import { NearbyOutpost } from '../domain/sync.dto';
import { peerProof, safeEqualHex } from '../infrastructure/peer-auth';
import { PeerClient } from '../infrastructure/peer.client';
import { PeersStore, type StoredPeer } from '../infrastructure/peers.store';
import { announcement, answer, browseQuery, Browser, type Found, type Self } from './discovery';

/** How often the network is asked for other outposts. */
const BROWSE_MS = 60_000;
/** A paired device's announced address is tried at most this often. */
const FOLLOW_GAP_MS = 60_000;
/** Answers to the same question on an interface at most this often (RFC 6762, 6). */
const ANSWER_GAP_MS = 1_000;

/**
 * Discovery (SYNC_DISCOVERY, on by default): this outpost announces itself
 * on the local networks over multicast DNS (_outpost._tcp, see
 * discovery.ts) and lists the others it hears, for the Sync screen
 * ("nearby", an address to pair with). When a paired device is announced
 * at another address than the one stored for it, that address is followed
 * once the device proved there that it holds the pairing secret
 * (peer/proof): announcements themselves prove nothing.
 *
 * Port 5353 taken without SO_REUSEADDR, or no multicast: discovery stays
 * off and says so in the log; pairing by address works as before.
 */
@Injectable()
export class DiscoveryService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Discovery');
  private readonly enabled = process.env.SYNC_DISCOVERY !== 'false';
  /** BIND_ADDRESS=127.0.0.1: nobody else can reach core, so there is nothing to announce */
  private readonly localOnly = /^(127\.|localhost$|::1$)/.test(process.env.HOST ?? '');
  private readonly browser = new Browser();
  private readonly lastAnswer = new Map<string, number>();
  private readonly lastFollow = new Map<string, number>();
  private socket?: MdnsSocket;
  private timer?: NodeJS.Timeout;
  private version: string | null = null;
  private announced = '';
  private state: 'off' | 'on' | 'failed' = 'off';

  constructor(
    private readonly instance: InstanceService,
    private readonly peers: PeersStore,
    private readonly client: PeerClient,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.enabled || this.localOnly) {
      this.log.log(`Discovery is off (${this.enabled ? 'core only listens on this device: BIND_ADDRESS' : 'SYNC_DISCOVERY=false'})`);
      return;
    }
    this.version = await outpostVersion();
    const socket = new MdnsSocket();
    try {
      await socket.start();
    } catch (err) {
      this.state = 'failed';
      this.log.warn(`Discovery is off: port 5353 can't be used (${(err as Error).message})`);
      return;
    }
    this.socket = socket;
    this.state = 'on';
    socket.onPacket((p, from, iface) => {
      if (p.response) this.heard(p, from.address);
      else if (iface) void this.reply(p, iface);
    });
    socket.onInterfacesChanged(() => void this.announce());
    // announce twice a second apart (RFC 6762, 8.3), then look around
    void this.announce();
    setTimeout(() => void this.announce(true), 1_000).unref();
    setTimeout(() => void this.browse(), 2_000).unref();
    this.timer = setInterval(() => void this.browse(), BROWSE_MS);
    this.log.log(`Announcing this outpost on the local networks (${socket.interfaces().map((i) => i.name).join(', ') || 'no interface yet'})`);
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    const socket = this.socket;
    if (!socket) return;
    // goodbye: others drop this outpost at once
    await Promise.all(socket.interfaces().map((i) => socket.send(announcement(this.self(), i.address, 0), i).catch(() => undefined)));
    socket.stop();
    this.socket = undefined;
  }

  /** off: SYNC_DISCOVERY=false; failed: port 5353 not usable; on: announcing and listening. */
  status(): 'off' | 'on' | 'failed' {
    return this.state;
  }

  /** The outposts heard on the network, paired or not. */
  nearby(): NearbyOutpost[] {
    const paired = new Set(this.peers.list().map((p) => p.id));
    return this.browser.list(this.instance.id).map((f) => ({
      id: f.id,
      name: f.name,
      version: f.version,
      sameVersion: !!f.version && f.version === this.version,
      url: urlOf(f.addresses[0], f.port),
      addresses: f.addresses.map((a) => urlOf(a, f.port)),
      paired: paired.has(f.id),
      lastSeen: f.lastSeen,
    }));
  }

  /** Whether a paired device is heard on the network now. */
  isNearby(id: string): boolean {
    return this.browser.list(this.instance.id).some((f) => f.id === id);
  }

  private self(): Self {
    return { id: this.instance.id, name: this.instance.name, version: this.version, port: Number(process.env.PORT) || 8080 };
  }

  private async announce(again = false): Promise<void> {
    const socket = this.socket;
    if (!socket) return;
    const self = this.self();
    this.announced = self.name;
    for (const i of socket.interfaces()) {
      await socket.send(announcement(self, i.address), i).catch((err: Error) => this.log.debug(`announce on ${i.name}: ${err.message}`));
    }
    if (again) this.log.debug('announced');
  }

  private async browse(): Promise<void> {
    const socket = this.socket;
    if (!socket) return;
    // renamed meanwhile: tell the others
    if (this.instance.name !== this.announced) await this.announce();
    const query = browseQuery();
    const missing = this.browser.missingHosts();
    query.questions.push(...missing.slice(0, 8).map((name) => ({ name, type: TYPE.A })));
    for (const i of socket.interfaces()) await socket.send(query, i).catch(() => undefined);
  }

  private async reply(query: Parameters<typeof answer>[0], iface: MdnsInterface): Promise<void> {
    const reply = answer(query, this.self(), iface.address);
    if (!reply || !this.socket) return;
    const key = `${iface.address} ${reply.answers.map((a) => `${a.name}/${a.type}`).join(',')}`;
    const now = Date.now();
    if (now - (this.lastAnswer.get(key) ?? 0) < ANSWER_GAP_MS) return;
    if (this.lastAnswer.size > 256) this.lastAnswer.clear();
    this.lastAnswer.set(key, now);
    await this.socket.send(reply, iface).catch(() => undefined);
  }

  private heard(packet: Parameters<Browser['ingest']>[0], from: string): void {
    this.browser.ingest(packet, from);
    for (const f of this.browser.list(this.instance.id)) {
      const peer = this.peers.find(f.id);
      if (peer) void this.follow(peer, f);
    }
  }

  /**
   * A paired device announced where its stored address doesn't point: try
   * the announced addresses and keep the first where it proves itself.
   */
  private async follow(peer: StoredPeer, found: Found): Promise<void> {
    const candidates = found.addresses.map((a) => urlOf(a, found.port));
    if (candidates.includes(peer.url)) return;
    const now = Date.now();
    if (now - (this.lastFollow.get(peer.id) ?? 0) < FOLLOW_GAP_MS) return;
    this.lastFollow.set(peer.id, now);
    for (const url of candidates.slice(0, 3)) {
      if (await this.proves(peer, url)) {
        // the stored address may have changed meanwhile (a hello): keep the newest
        const current = this.peers.find(peer.id);
        if (!current || current.url === url) return;
        await this.peers.update(peer.id, { url });
        this.log.log(`${peer.name} is now at ${url} (found on the network)`);
        return;
      }
    }
  }

  /** Whether the device at URL holds this pairing's secret and answers on URL's address itself. */
  private async proves(peer: StoredPeer, url: string): Promise<boolean> {
    const challenge = randomBytes(32).toString('hex');
    const host = new URL(url).hostname;
    try {
      const { proof } = await this.client.json<{ proof?: unknown }>(peer, `/api/sync/peer/proof?challenge=${challenge}`, 'GET', 10_000, url);
      return typeof proof === 'string' && safeEqualHex(proof, peerProof(this.peers.secret(peer), challenge, host));
    } catch {
      // not there, an older version without proof, or not the device
      return false;
    }
  }
}

function urlOf(address: string, port: number): string {
  return `http://${address}:${port}`;
}
