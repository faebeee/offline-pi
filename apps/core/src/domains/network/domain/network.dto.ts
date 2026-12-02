// The network domain's contract: the devices on the Pi's Wi-Fi hotspot and
// the block list (application/network.ts builds these from iw, the lease
// files and the data folder; the files there keep the container's
// snake_case, infrastructure/network.store.ts).
import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

/** The host helper (host/network-guard) that turns the block list into a firewall rule. */
export class BlockEnforcer {
  /** the helper has reported at least once (it is installed) */
  installed!: boolean;
  /** unix seconds of its last run */
  appliedAt!: number | null;
  /** its last run failed (e.g. nft missing) */
  error!: string | null;
  /** the block list changed and the helper has not applied it (yet) */
  pending!: boolean;
}

/**
 * The hotspot's state, read only here: it is switched on the Pi
 * (./install.sh, ./manage.sh network hotspot on|off), through the host
 * helper (host/network-guard, outpost-network-hotspot).
 */
export class HotspotState {
  /** the hotspot runs now (the interface is in access-point mode) */
  active!: boolean;
  /** the host helper is installed (it has reported at least once) */
  helper!: boolean;
  /** the last switch asked for */
  requested!: 'on' | 'off' | null;
  /** unix seconds of that request */
  requestedAt!: number | null;
  /** asked for, but the helper has not handled it (yet) */
  pending!: boolean;
  /** unix seconds of the helper's last run */
  appliedAt!: number | null;
  /** the helper's last switch failed */
  error!: string | null;
}

export class NetworkStatus {
  /** `iw` works (false: no Wi-Fi on this host, e.g. macOS) */
  iwAvailable!: boolean;
  /** the hotspot interface (NETWORK_IFACE, or the first in AP mode) */
  interface!: string | null;
  interfaceFound!: boolean;
  /** "ap" while the hotspot runs, "managed" while the Pi is a Wi-Fi client */
  mode!: string | null;
  ssid!: string | null;
  channel!: number | null;
  /** devices associated right now */
  connected!: number;
  blocked!: number;
  /** entries in the offline vendor database */
  vendorPrefixes!: number;
  /** the DHCP leases folder is mounted (IP and hostname) */
  leasesReadable!: boolean;
  enforcer!: BlockEnforcer;
  hotspot!: HotspotState;
}

/** Live radio facts of an associated device (iw station dump). */
export class StationInfo {
  signalDbm!: number | null;
  signalAvgDbm!: number | null;
  connectedSeconds!: number | null;
  /** ms since the last frame from the device */
  inactiveMs!: number | null;
  /** bytes received from the device */
  rxBytes!: number | null;
  /** bytes sent to the device */
  txBytes!: number | null;
  rxBitrate!: string | null;
  txBitrate!: string | null;
  authorized!: boolean | null;
}

export class HotspotClient {
  /** lower case, colon separated */
  mac!: string;
  /** the name an admin gave the device (Network screen); null if none */
  name!: string | null;
  ip!: string | null;
  /** the name the device sent with its DHCP request */
  hostname!: string | null;
  /** manufacturer from the IEEE registry; null if unknown or randomized */
  vendor!: string | null;
  /** a private (locally administered) address: phones use one per network */
  randomized!: boolean;
  /** associated with the hotspot right now */
  connected!: boolean;
  blocked!: boolean;
  /** the block is in the firewall (the host helper applied it) */
  enforced!: boolean;
  note!: string | null;
  /** unix seconds */
  blockedAt!: number | null;
  /** unix seconds */
  firstSeen!: number | null;
  /** unix seconds */
  lastSeen!: number | null;
  /** unix seconds; null for no live lease */
  leaseExpires!: number | null;
  /** the browser that asked is this device (same IP) */
  you!: boolean;
  /** only while connected */
  station!: StationInfo | null;
}

export class BlockRequest {
  /** why it is blocked, shown in the list */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  note?: string;
}

export class SetDeviceNameRequest {
  /** the device's name, up to 40 characters; null or empty removes it */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  name?: string | null;
}

/**
 * Switch the hotspot (hotspot.request for the host helper). Only the
 * scripts on the Pi send it (./manage.sh network hotspot); not in the
 * OpenAPI document, refused for every browser session.
 */
export class HotspotSwitchRequest {
  @IsIn(['on', 'off'])
  state!: 'on' | 'off';

  /** the Wi-Fi interface to run it on (only with "on") */
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9._-]{1,15}$/)
  interface?: string;
}
