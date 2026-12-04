// The connect domain's contract: what a phone needs to get onto Outpost
// (GET /api/connect, every account) and the Wi-Fi an admin sets for it.
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsString, MaxLength, MinLength, ValidateIf } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** The Wi-Fi to join, for the QR code. */
export class ConnectWifi {
  /** network name (SSID) */
  ssid!: string;
  /** null: an open network without password */
  password!: string | null;
  /** the network doesn't announce its name */
  hidden!: boolean;
  /** "hotspot": the Pi's own hotspot, as its host helper reports it; "custom": set by an admin */
  source!: 'hotspot' | 'custom';
}

/** An address Outpost answers on. */
export class ConnectAddress {
  /** e.g. "https://10.42.0.1:8080" */
  url!: string;
  /** where it works: "Hotspot", "Wi-Fi (wlan0)", "Cable (eth0)", "Name on the hotspot" */
  label!: string;
  /** the address of the hotspot (the one to show first while it runs) */
  hotspot!: boolean;
}

/** HTTPS: how a phone trusts this outpost. */
export class ConnectSecure {
  /** HTTPS is on (TLS, the default) */
  enabled!: boolean;
  /** this outpost's certificate authority, to install on a phone (null with HTTPS off) */
  caUrl!: string | null;
  /** its SHA-256 fingerprint, to compare on the phone */
  fingerprint!: string | null;
  /** names and addresses the server certificate covers now */
  covers!: string[];
}

export class ConnectInfo {
  /** null: unknown (no hotspot helper report and none set) */
  wifi!: ConnectWifi | null;
  /** why there is no Wi-Fi QR code, in words; null when there is one */
  wifiNote!: string | null;
  addresses!: ConnectAddress[];
  secure!: ConnectSecure;
  /** this account may set the Wi-Fi (an admin) */
  canEdit!: boolean;
}

/** The Wi-Fi people should join, when it isn't the Pi's hotspot (or its helper isn't installed). */
export class SetWifiRequest {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(32)
  ssid!: string;

  /** 8 to 63 characters (WPA2); null or missing: an open network */
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MinLength(8)
  @MaxLength(63)
  password?: string | null;

  @IsOptional()
  @IsBoolean()
  hidden?: boolean;
}

/**
 * The captive portal's welcome page (GET /api/connect/portal, public: a
 * phone that just joined the hotspot has no session yet).
 */
export class PortalInfo {
  /** this outpost's name (as other outposts see it) */
  name!: string;
  /** the address to open in a browser on the hotspot, e.g. "http://outpost.local"; null without a hotspot name */
  address!: string | null;
  /** popup: phones open this page by themselves; quiet: they are told they're online; off: no portal */
  mode!: 'popup' | 'quiet' | 'off';
  /** this phone went through the page: its next check counts as online */
  accepted!: boolean;
  /** the Pi itself reaches the internet */
  online!: boolean;
}
