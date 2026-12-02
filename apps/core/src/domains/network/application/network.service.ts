import { Injectable, Logger, NotFoundException, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { ModulesService } from '../../../platform/modules/modules.service';
import { MODULE_BINS, MODULE_DIRS } from '../../../platform/storage/module-dirs';
import type { HotspotClient, HotspotState, NetworkStatus } from '../domain/network.dto';
import { iwRunner } from '../infrastructure/sources';
import { Network } from './network';

/**
 * Domain "network" inside core (the module is chosen in install.sh, MODULES,
 * but has no container): 404 while it is not installed, like every module.
 * The Network itself is built on first use, so core leaves the data folder
 * alone on an outpost without the module.
 */
@Injectable()
export class NetworkService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Network');
  private net: Network | null = null;

  constructor(private readonly modules: ModulesService) {}

  /** At start: blocked.macs is brought in line with the list (e.g. after a restore). */
  onApplicationBootstrap(): void {
    if (!this.modules.isInstalled('network')) return;
    try {
      this.network();
    } catch (err) {
      this.logger.warn(`data folder ${MODULE_DIRS.network}: ${(err as Error).message}`);
    }
  }

  onApplicationShutdown(): void {
    try {
      this.net?.flush();
    } catch {
      /* best effort */
    }
  }

  installed(): boolean {
    return this.modules.isInstalled('network');
  }

  /** The module's state, or 404 while it is not installed. */
  network(): Network {
    if (!this.installed()) {
      throw new NotFoundException({ statusCode: 404, message: 'Network is not installed: run ./install.sh.', module: 'network' });
    }
    this.net ??= new Network({
      dataDir: MODULE_DIRS.network,
      iface: (process.env.NETWORK_IFACE ?? '').trim(),
      leasesDir: MODULE_DIRS.leases,
      ouiDir: MODULE_BINS.ouiDir,
      arpPath: '/proc/net/arp',
      iw: iwRunner(MODULE_BINS.iw),
    });
    return this.net;
  }

  async status(): Promise<NetworkStatus> {
    return this.network().status();
  }

  async clients(clientIp?: string): Promise<HotspotClient[]> {
    return this.network().clients(clientIp);
  }

  async block(mac: string, note: string | undefined, clientIp?: string): Promise<HotspotClient> {
    return this.network().block(mac, note, clientIp);
  }

  async unblock(mac: string, clientIp?: string): Promise<HotspotClient> {
    return this.network().unblock(mac, clientIp);
  }

  /** Removes a device from the history; its normalized MAC. */
  forget(mac: string): string {
    return this.network().forget(mac);
  }

  async switchHotspot(on: boolean, iface?: string): Promise<HotspotState> {
    const h = await this.network().switchHotspot(on, iface);
    this.logger.log(`hotspot ${on ? 'on' : 'off'}${iface ? ` (${iface})` : ''} requested`);
    return h;
  }

  /** The hotspot's network name and password (host helper's report); null when not installed or not reported. */
  hotspotWifi(): { ssid: string; password: string | null } | null {
    if (!this.installed()) return null;
    try {
      return this.network().hotspotWifi();
    } catch {
      return null;
    }
  }
}
