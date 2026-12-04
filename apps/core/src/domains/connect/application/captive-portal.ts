// The captive portal's rules, without Nest or I/O (tested in
// captive-portal.spec.ts). The host helper host/hotspot-name points the
// phones' connectivity-check names at the Pi while the hotspot runs
// (portal-hosts there) and sends ports 80 and 443 of the hotspot's address
// to core; here core decides what such a check gets back.

/** popup: phones open the welcome page by themselves; quiet: phones are told they are online; off: no portal. */
export type PortalMode = 'popup' | 'quiet' | 'off';

/** What a connectivity check gets when it may count as online. */
export type ProbeAnswer = { status: number; type?: string; body?: string; headers?: Record<string, string> };

const NO_CONTENT: ProbeAnswer = { status: 204 };
const APPLE: ProbeAnswer = { status: 200, type: 'text/html', body: '<HTML><HEAD><TITLE>Success</TITLE></HEAD><BODY>Success</BODY></HTML>' };
const text = (body: string, headers?: Record<string, string>): ProbeAnswer => ({ status: 200, type: 'text/plain', body, headers });
const NM_ONLINE = { 'X-NetworkManager-Status': 'online' };

/**
 * The names phones and computers ask to tell "online" from "behind a
 * portal", each with the answer that means online. The same names (and
 * dns.msftncsi.com, which is only looked up) are in
 * host/hotspot-name/portal-hosts; a test keeps both lists equal.
 */
const PROBES: Record<string, (path: string) => ProbeAnswer> = {
  // Android, ChromeOS, Chrome (generate_204 / gen_204), Xiaomi
  'connectivitycheck.gstatic.com': () => NO_CONTENT,
  'connectivitycheck.android.com': () => NO_CONTENT,
  'clients1.google.com': () => NO_CONTENT,
  'clients3.google.com': () => NO_CONTENT,
  'connect.rom.miui.com': () => NO_CONTENT,
  // iPhone, iPad, Mac (hotspot-detect.html and older names)
  'captive.apple.com': () => APPLE,
  'www.appleiphonecell.com': () => APPLE,
  'www.itools.info': () => APPLE,
  'www.ibook.info': () => APPLE,
  'www.airport.us': () => APPLE,
  'www.thinkdifferent.us': () => APPLE,
  // Windows (connecttest.txt; ncsi.txt on older versions)
  'www.msftconnecttest.com': () => text('Microsoft Connect Test'),
  'www.msftncsi.com': () => text('Microsoft NCSI'),
  // Firefox
  'detectportal.firefox.com': (path) =>
    path === '/canonical.html'
      ? { status: 200, type: 'text/html', body: '<meta http-equiv="refresh" content="0;url=https://support.mozilla.org/kb/captive-portal"/>' }
      : text('success\n'),
  // Linux desktops (NetworkManager)
  'nmcheck.gnome.org': () => text('NetworkManager is online\n', NM_ONLINE),
  'connectivity-check.ubuntu.com': () => ({ status: 204, headers: NM_ONLINE }),
};

/** Every name core answers as a connectivity check. */
export const PROBE_HOSTS: readonly string[] = Object.keys(PROBES);

/** The host name of a Host header: lower case, without port and trailing dot. Null when it isn't a plain name. */
export function hostOnly(header: string | undefined): string | null {
  if (!header) return null;
  const m = /^([a-z0-9.-]+?)\.?(?::\d{1,5})?$/i.exec(header.trim());
  return m ? m[1].toLowerCase() : null;
}

/** The port of a Host header, if it names one. */
export function hostPort(header: string | undefined): number | null {
  const h = header?.trim() ?? '';
  const m = (h.startsWith('[') ? /\]:(\d{1,5})$/ : /^[^:]*:(\d{1,5})$/).exec(h);
  return m ? Number(m[1]) : null;
}

/** The "online" answer for a connectivity check to HOST, or null when HOST is not one. */
export function probeAnswer(host: string | null, path: string): ProbeAnswer | null {
  const probe = host ? PROBES[host] : undefined;
  return probe ? probe(path) : null;
}

/**
 * What a connectivity check gets: "online" ("success") when the Pi
 * really has internet, in quiet mode, or for a phone that already went
 * through the welcome page; otherwise ("portal") a redirect to the welcome
 * page, which makes the phone show it. "pass": the portal is off, the
 * request goes on like any other.
 */
export function portalDecision(mode: PortalMode, online: boolean, accepted: boolean): 'success' | 'portal' | 'pass' {
  if (mode === 'off') return 'pass';
  if (mode === 'quiet' || online || accepted) return 'success';
  return 'portal';
}

/** PORTAL= from the hotspot helper's settings (/etc/outpost-hotspot-name.env); off when missing or unknown. */
export function parsePortalMode(envText: string | null): PortalMode {
  const m = envText ? /^PORTAL=(popup|quiet|off)\s*$/m.exec(envText) : null;
  return m ? (m[1] as PortalMode) : 'off';
}

/** An address as it goes into a URL: without the IPv4-mapped prefix, IPv6 in brackets. */
export function urlHost(address: string | undefined): string | null {
  if (!address) return null;
  const a = address.replace(/^::ffff:/, '');
  if (/^[0-9.]+$/.test(a)) return a;
  return /^[0-9a-f:]+$/i.test(a) ? `[${a}]` : null;
}

/** Path of the welcome page in the web app (public, outside the login). */
export const WELCOME_PATH = '/welcome';

/**
 * The phones that went through the welcome page, by address, so their
 * next check counts as online and the portal sheet closes. Kept in memory
 * (a restart shows the page again), at most MAX, each for TTL_MS.
 */
export class AcceptedClients {
  private readonly seen = new Map<string, number>();

  constructor(
    private readonly max = 4096,
    private readonly ttlMs = 12 * 60 * 60_000,
  ) {}

  add(address: string, now = Date.now()): void {
    this.seen.delete(address);
    if (this.seen.size >= this.max) this.prune(now);
    while (this.seen.size >= this.max) {
      const oldest = this.seen.keys().next().value as string;
      this.seen.delete(oldest);
    }
    this.seen.set(address, now + this.ttlMs);
  }

  has(address: string, now = Date.now()): boolean {
    const until = this.seen.get(address);
    if (until === undefined) return false;
    if (until > now) return true;
    this.seen.delete(address);
    return false;
  }

  get size(): number {
    return this.seen.size;
  }

  private prune(now: number): void {
    for (const [a, until] of this.seen) if (until <= now) this.seen.delete(a);
  }
}
