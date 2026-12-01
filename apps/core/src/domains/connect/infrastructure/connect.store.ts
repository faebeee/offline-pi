import { Injectable, OnModuleInit } from '@nestjs/common';
import { JsonFile } from '../../../platform/storage/json-file';

export type CustomWifi = { ssid: string; password: string | null; hidden: boolean };

/**
 * The Wi-Fi an admin set for the join QR code, in CORE_DATA_DIR/connect.json
 * (mode 600: it holds the Wi-Fi password). None: the hotspot's, if known.
 */
@Injectable()
export class ConnectStore implements OnModuleInit {
  private readonly file = JsonFile.inDataDir<{ wifi?: CustomWifi | null }>('connect.json', () => ({}), { mode: 0o600 });
  private wifi: CustomWifi | null = null;

  async onModuleInit(): Promise<void> {
    const raw = (await this.file.load()).wifi;
    this.wifi =
      raw && typeof raw.ssid === 'string' && raw.ssid
        ? { ssid: raw.ssid.slice(0, 32), password: typeof raw.password === 'string' && raw.password ? raw.password.slice(0, 63) : null, hidden: raw.hidden === true }
        : null;
  }

  get(): CustomWifi | null {
    return this.wifi ? { ...this.wifi } : null;
  }

  async set(wifi: CustomWifi | null): Promise<void> {
    this.wifi = wifi;
    await this.file.save({ wifi });
  }
}
