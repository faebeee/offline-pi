import { Injectable, OnModuleInit } from '@nestjs/common';
import { JsonFile } from '../../../platform/storage/json-file';

/** At most this many named devices (a hostile script can't grow the file). */
export const MAX_DEVICE_NAMES = 1000;
export const DEVICE_NAME_MAX = 40;

const MAC = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/;
/** "B8-27-EB-11-22-33" -> "b8:27:eb:11:22:33"; null if it isn't a MAC address. */
export function normalizeMac(mac: string): string | null {
  const m = mac.trim().toLowerCase().replace(/-/g, ':');
  return MAC.test(m) ? m : null;
}

/**
 * Names admins give devices on the hotspot ("Anna's phone"), by MAC
 * address, in CORE_DATA_DIR/device-names.json. Shown instead of the
 * hostname or vendor; the network container knows nothing of them.
 */
@Injectable()
export class DeviceNamesStore implements OnModuleInit {
  private readonly file = JsonFile.inDataDir<{ names?: Record<string, string> }>('device-names.json', () => ({}));
  private names = new Map<string, string>();

  async onModuleInit(): Promise<void> {
    const raw = (await this.file.load()).names ?? {};
    for (const [mac, name] of Object.entries(raw)) {
      const m = normalizeMac(mac);
      if (m && typeof name === 'string' && name.trim() && this.names.size < MAX_DEVICE_NAMES) this.names.set(m, name.trim().slice(0, DEVICE_NAME_MAX));
    }
  }

  get(mac: string): string | null {
    return this.names.get(mac) ?? null;
  }

  /** Sets (or with an empty NAME removes) a device's name. False: the list is full. */
  async set(mac: string, name: string | null): Promise<boolean> {
    const clean = name?.trim().slice(0, DEVICE_NAME_MAX) ?? '';
    if (clean) {
      if (!this.names.has(mac) && this.names.size >= MAX_DEVICE_NAMES) return false;
      this.names.set(mac, clean);
    } else if (!this.names.delete(mac)) {
      return true;
    }
    await this.file.save({ names: Object.fromEntries(this.names) });
    return true;
  }
}
