import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InstanceService } from '../../../platform/instance/instance.service';
import { DATASETS } from '../domain/sync.dto';
import { PeerClient } from '../infrastructure/peer.client';
import { PeersStore, type StoredPeer } from '../infrastructure/peers.store';
import { RunService } from './run.service';

/** How often devices with automatic sync are looked for. */
const PROBE_MS = 60_000;
/** Not seen for this long, then seen again: the devices met (again). */
const ENCOUNTER_GAP_MS = 5 * 60_000;
/** While they stay in reach, sync again this often (SYNC_AUTO_MINUTES). */
const REPEAT_MS = Math.max(1, Number(process.env.SYNC_AUTO_MINUTES) || 15) * 60_000;
/**
 * A device's requests to fetch back start a run at most this often: each
 * one is a whole sync here, so a paired device asking in a loop would keep
 * this one busy for good.
 */
export const PULL_GAP_MS = 2 * 60_000;

/**
 * Automatic sync, per paired device and off by default: nothing syncs unless
 * an admin presses Sync now, or turned on "Sync automatically" for that
 * device. Then this device syncs as soon as the two see each other (it
 * reaches the other one, or the other one gets in touch) and again every
 * SYNC_AUTO_MINUTES while they stay in reach.
 *
 * "Seeing" a device: every minute each device with automatic sync on is
 * asked for its hello; and any signed hello from a paired device (its own
 * look-around or sync) counts too. That hello also tells where the device
 * is now, so a changed hotspot address is followed.
 */
@Injectable()
export class AutoSyncService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('AutoSync');
  private readonly seen = new Map<string, number>();
  private readonly lastAuto = new Map<string, number>();
  private readonly lastPull = new Map<string, number>();
  private timer?: NodeJS.Timeout;
  private probing = false;

  constructor(
    private readonly instance: InstanceService,
    private readonly peers: PeersStore,
    private readonly client: PeerClient,
    private readonly runs: RunService,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.probe(), PROBE_MS);
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  lastSeen(id: string): number | null {
    return this.seen.get(id) ?? null;
  }

  async setAuto(id: string, auto: boolean): Promise<StoredPeer> {
    const peer = await this.peers.update(id, { auto });
    this.log.log(`Automatic sync with ${peer.name} ${auto ? 'on' : 'off'}`);
    // turned on while the device is in reach: sync right away
    if (auto) void this.probe();
    return peer;
  }

  /** Looks for every device with automatic sync on. */
  private async probe(): Promise<void> {
    if (this.probing) return;
    this.probing = true;
    try {
      for (const peer of this.peers.list().filter((p) => p.auto)) {
        try {
          await this.client.json(peer, `/api/sync/peer/hello?port=${Number(process.env.PORT) || 8080}`, 'GET', 10_000);
          this.contact(peer);
        } catch {
          // not in reach (or not answering): nothing to do
        }
      }
    } finally {
      this.probing = false;
    }
  }

  /**
   * A paired device got in touch (a signed hello): note where it is, and
   * sync with it when automatic sync is on and they just met.
   */
  async heard(peer: StoredPeer, remoteAddress: string | undefined, port: number): Promise<void> {
    await this.noteAddress(peer, remoteAddress, port);
    this.contact(peer);
  }

  private contact(peer: StoredPeer): void {
    const now = Date.now();
    const before = this.seen.get(peer.id);
    this.seen.set(peer.id, now);
    const current = this.peers.find(peer.id);
    if (!current?.auto || this.runs.busy()) return;
    if (!DATASETS.some((d) => current.profile[d].receive || current.profile[d].send)) return;
    const met = before === undefined || now - before > ENCOUNTER_GAP_MS;
    const due = now - (this.lastAuto.get(peer.id) ?? 0) >= REPEAT_MS;
    if (!met && !due) return;
    this.lastAuto.set(peer.id, now);
    this.log.log(`${current.name} is in reach: syncing automatically`);
    try {
      this.runs.startPeer(current.id, [], true, true);
    } catch {
      // another run started meanwhile
    }
  }

  /** The device's current address, from where its request came from and the port it gave. */
  private async noteAddress(peer: StoredPeer, remoteAddress: string | undefined, port: number): Promise<void> {
    const host = (remoteAddress ?? '').replace(/^::ffff:/, '');
    if (!host || !Number.isInteger(port) || port < 1 || port > 65535) return;
    const url = host.includes(':') ? `http://[${host}]:${port}` : `http://${host}:${port}`;
    if (url !== peer.url) await this.peers.update(peer.id, { url });
  }

  /**
   * The other device finished a sync with this one and asks it to fetch
   * back. Only done when this device has automatic sync on for it: without,
   * data only comes in when an admin presses Sync now here.
   */
  async pullRequest(peer: StoredPeer, remoteAddress: string | undefined, port: number): Promise<{ started: boolean; message: string }> {
    await this.noteAddress(peer, remoteAddress, port);
    const name = this.instance.name;
    if (!peer.auto) return { started: false, message: `${name} syncs only by hand: press Sync now there to give it this device's data.` };
    if (!DATASETS.some((d) => peer.profile[d].receive)) return { started: false, message: `${name} takes nothing from this device (its sharing settings).` };
    if (this.runs.busy()) return { started: false, message: `${name} is busy with another sync; it tries again later.` };
    const now = Date.now();
    if (now - (this.lastPull.get(peer.id) ?? 0) < PULL_GAP_MS) {
      return { started: false, message: `${name} fetched from this device a moment ago; it syncs again on its own later.` };
    }
    this.lastPull.set(peer.id, now);
    this.lastAuto.set(peer.id, now);
    this.runs.startPeer(peer.id, [], false, true);
    return { started: true, message: `${name} is fetching from this device now (automatic sync).` };
  }
}
