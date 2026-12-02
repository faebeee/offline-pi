import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { BlockEnforcer, HotspotClient, HotspotState, NetworkStatus } from '../domain/network.dto';
import { NetworkStore } from '../infrastructure/network.store';
import { isDir, type IwRunner, normalizeMac, snapshot, type Snapshot } from '../infrastructure/sources';
import { isRandomized, Vendors } from '../infrastructure/vendors';

export interface NetworkSettings {
  /** blocked.json, seen.json, hotspot.request, ... (MODULE_DIRS.network) */
  dataDir: string;
  /** NETWORK_IFACE; empty: the first interface in AP mode */
  iface: string;
  /** dnsmasq lease files (MODULE_DIRS.leases) */
  leasesDir: string;
  /** the IEEE registry (MODULE_BINS.ouiDir) */
  ouiDir: string;
  arpPath: string;
  iw: IwRunner;
}

/** A plain interface name (the host helper accepts the same). */
export const IFACE_RE = /^[A-Za-z0-9._-]{1,15}$/;

/** "B8-27-EB-11-22-33" -> "b8:27:eb:11:22:33", or 400. */
export function macOr400(value: string): string {
  const mac = normalizeMac(value);
  if (!mac) throw new BadRequestException(`'${value.slice(0, 40)}' is not a MAC address.`);
  return mac;
}

const now = () => Date.now() / 1000;

/**
 * The devices on the Pi's Wi-Fi hotspot and the block list: what the
 * network container (apps/network, Python) did, inside core. Reads `iw`,
 * the lease files and /proc/net/arp, keeps its files in the data folder the
 * host helpers watch. Free of Nest wiring, so the tests build it directly.
 */
export class Network {
  readonly store: NetworkStore;
  private vendorsDb: Vendors | null = null;

  constructor(private readonly settings: NetworkSettings) {
    this.store = new NetworkStore(settings.dataDir);
  }

  /** loaded on first use: the registry is a few MB */
  private get vendors(): Vendors {
    return (this.vendorsDb ??= new Vendors(this.settings.ouiDir));
  }

  private snapshot(): Promise<Snapshot> {
    const s = this.settings;
    return snapshot({ iw: s.iw, iface: s.iface, leasesDir: s.leasesDir, arpPath: s.arpPath });
  }

  private enforcerState(): BlockEnforcer & { applied: Set<string> } {
    const e = this.store.enforcer();
    const applied = new Set<string>(Array.isArray(e?.macs) ? e.macs.filter((m): m is string => typeof m === 'string') : []);
    const blocked = this.store.blocked;
    const same = applied.size === blocked.size && [...blocked.keys()].every((m) => applied.has(m));
    return {
      installed: e !== null,
      appliedAt: typeof e?.applied_at === 'number' ? e.applied_at : null,
      error: typeof e?.error === 'string' ? e.error : null,
      pending: e === null || !same,
      applied,
    };
  }

  /** The hotspot switch: live state from iw, the request and the host helper's report. */
  private hotspotState(snap: Snapshot): HotspotState {
    const iface = snap.interface;
    const helper = this.store.hotspotHelper();
    const req = this.store.hotspotRequest();
    const appliedAt = typeof helper?.applied_at === 'number' ? helper.applied_at : null;
    return {
      active: !!iface && (iface.type ?? '').toLowerCase() === 'ap',
      helper: helper !== null,
      requested: req.requested,
      requestedAt: req.at,
      pending: helper !== null && req.at !== null && req.at > (appliedAt ?? 0),
      appliedAt,
      error: typeof helper?.error === 'string' ? helper.error : null,
    };
  }

  async status(): Promise<NetworkStatus> {
    const snap = await this.snapshot();
    const iface = snap.interface;
    const { applied: _applied, ...enforcer } = this.enforcerState();
    return {
      iwAvailable: snap.iwAvailable,
      interface: iface ? iface.name : this.settings.iface || null,
      interfaceFound: !!iface,
      mode: iface ? (iface.type ?? '').toLowerCase() || null : null,
      ssid: iface?.ssid ?? null,
      channel: iface?.channel ?? null,
      connected: snap.stations.size,
      blocked: this.store.blocked.size,
      vendorPrefixes: this.vendors.size,
      leasesReadable: isDir(this.settings.leasesDir),
      enforcer,
      hotspot: this.hotspotState(snap),
    };
  }

  private client(mac: string, t: number, snap: Snapshot, enforced: Set<string>, clientIp?: string): HotspotClient {
    const st = snap.stations.get(mac);
    const lease = snap.leases.get(mac);
    const seen = this.store.seen.get(mac);
    const blocked = this.store.blocked.get(mac);
    const leaseLive = !!lease && (lease.expires === null || lease.expires > t);
    const ip = snap.arp.get(mac) || (leaseLive ? lease!.ip : null) || seen?.ip || null;
    return {
      mac,
      name: null,
      ip,
      hostname: lease?.hostname || seen?.hostname || null,
      vendor: this.vendors.lookup(mac),
      randomized: isRandomized(mac),
      connected: !!st,
      blocked: !!blocked,
      enforced: enforced.has(mac),
      note: blocked?.note ?? null,
      blockedAt: blocked?.blocked_at ?? null,
      firstSeen: seen?.first_seen ?? null,
      lastSeen: st ? Math.floor(t) : (seen?.last_seen ?? null),
      leaseExpires: leaseLive ? lease!.expires : null,
      you: !!clientIp && ip === clientIp,
      station: st
        ? {
            signalDbm: st.signalDbm,
            signalAvgDbm: st.signalAvgDbm,
            connectedSeconds: st.connectedSeconds,
            inactiveMs: st.inactiveMs,
            rxBytes: st.rxBytes,
            txBytes: st.txBytes,
            rxBitrate: st.rxBitrate,
            txBitrate: st.txBitrate,
            authorized: st.authorized,
          }
        : null,
    };
  }

  /**
   * Every device connected now, blocked or seen in the last 30 days (and
   * INCLUDE); online first by signal, then by last seen. CLIENT_IP marks the
   * asking browser's device.
   */
  async clients(clientIp?: string, include?: string): Promise<HotspotClient[]> {
    const t = now();
    const snap = await this.snapshot();
    const online = new Map<string, { ip: string | null; hostname: string | null }>();
    for (const mac of snap.stations.keys()) {
      const lease = snap.leases.get(mac);
      online.set(mac, { ip: snap.arp.get(mac) || lease?.ip || null, hostname: lease?.hostname ?? null });
    }
    this.store.touch(online, t);
    const enforced = this.enforcerState().applied;
    const macs = new Set([...snap.stations.keys(), ...this.store.blocked.keys(), ...this.store.seen.keys(), ...(include ? [include] : [])]);
    const out = [...macs].map((mac) => this.client(mac, t, snap, enforced, clientIp));
    const rank = (c: HotspotClient) => (c.connected ? -(c.station?.signalDbm || -200) : -(c.lastSeen || 0));
    out.sort((a, b) => Number(!a.connected) - Number(!b.connected) || rank(a) - rank(b) || (a.mac < b.mac ? -1 : a.mac > b.mac ? 1 : 0));
    return out;
  }

  private async one(mac: string, clientIp?: string): Promise<HotspotClient> {
    return (await this.clients(clientIp, mac)).find((c) => c.mac === mac)!;
  }

  async block(value: string, note: string | null | undefined, clientIp?: string): Promise<HotspotClient> {
    const mac = macOr400(value);
    try {
      this.store.block(mac, note?.trim() || null);
    } catch (err) {
      if (err instanceof RangeError) throw new ConflictException(err.message);
      throw err;
    }
    return this.one(mac, clientIp);
  }

  async unblock(value: string, clientIp?: string): Promise<HotspotClient> {
    const mac = macOr400(value);
    if (!this.store.unblock(mac)) throw new NotFoundException(`${mac} is not blocked.`);
    return this.one(mac, clientIp);
  }

  forget(value: string): string {
    const mac = macOr400(value);
    if (this.store.blocked.has(mac)) throw new ConflictException('Unblock the device before forgetting it.');
    if (!this.store.forget(mac)) throw new NotFoundException(`${mac} is not known.`);
    return mac;
  }

  /**
   * Asks the host helper to switch the hotspot (hotspot.request). Only for
   * the scripts on the Pi; IFACE only with on, a plain interface name.
   */
  async switchHotspot(on: boolean, iface?: string | null): Promise<HotspotState> {
    if (iface && (!on || !IFACE_RE.test(iface))) throw new BadRequestException('An interface goes only with "on" and must be a plain name (e.g. wlan0).');
    if (this.store.hotspotHelper() === null) {
      throw new ConflictException('The hotspot switch needs the host helper: run ./manage.sh network install-guard on the Pi.');
    }
    this.store.requestHotspot(on, iface);
    return this.hotspotState(await this.snapshot());
  }

  hotspotWifi(): { ssid: string; password: string | null } | null {
    return this.store.hotspotWifi();
  }

  flush(): void {
    this.store.flush();
  }
}
