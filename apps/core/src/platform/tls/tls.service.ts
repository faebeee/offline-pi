import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AsnConvert } from '@peculiar/asn1-schema';
import { GeneralName, GeneralSubtree, GeneralSubtrees, NameConstraints, id_ce_nameConstraints } from '@peculiar/asn1-x509';
import * as x509 from '@peculiar/x509';
import { createHash, webcrypto } from 'node:crypto';
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { hostname, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import type { TlsCert } from './polyglot';
import { HOST_ROOT, readText } from '../host/host';
import { CORE_DATA_DIR } from '../storage/json-file';

type CryptoKey = webcrypto.CryptoKey;
type CryptoKeyPair = webcrypto.CryptoKeyPair;
const crypto = webcrypto;
x509.cryptoProvider.set(crypto as unknown as Parameters<typeof x509.cryptoProvider.set>[0]);

const ALG = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' } as const;
const DAY = 86_400_000;
/** the authority this outpost signs its server certificate with */
const CA_DAYS = 3650;
/** at most 398 days: longer server certificates are refused by Apple's devices */
const LEAF_DAYS = 397;
const RENEW_BEFORE_DAYS = 30;
const CHECK_MS = 10 * 60_000;

/**
 * Where the certificate may be valid, written into the authority itself
 * (name constraints): local addresses only. Whoever trusts this outpost's
 * authority on a phone can't be fooled by it for any real website, even if
 * the Pi were taken over.
 */
export const PERMITTED_IPV4 = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10', '169.254.0.0/16', '127.0.0.0/8'];
export const PERMITTED_DNS = ['local', 'localhost'];

/** Whether IP (IPv4) is in one of the permitted ranges. */
export function permittedIp(ip: string): boolean {
  const n = ipv4(ip);
  if (n === null) return false;
  return PERMITTED_IPV4.some((cidr) => {
    const [base, bits] = cidr.split('/');
    const mask = Number(bits) === 0 ? 0 : (~0 << (32 - Number(bits))) >>> 0;
    return ((n & mask) >>> 0) === ((ipv4(base)! & mask) >>> 0);
  });
}

function ipv4(ip: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some((p) => p > 255)) return null;
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

/** A DNS name the authority may vouch for: under .local, localhost, or one listed in TLS_HOSTNAMES. */
export function permittedName(name: string, extra: readonly string[]): boolean {
  const n = name.toLowerCase();
  return [...PERMITTED_DNS, ...extra].some((d) => n === d || n.endsWith(`.${d}`));
}

/** TLS_HOSTNAMES: more names (comma separated) the certificate covers, e.g. "outpost.lan". */
export function extraHostnames(): string[] {
  return (process.env.TLS_HOSTNAMES ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase().replace(/\.$/, ''))
    .filter((s) => /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(s) && s.length <= 253);
}

const toPem = (label: string, der: ArrayBuffer) =>
  `-----BEGIN ${label}-----\n${Buffer.from(der).toString('base64').replace(/(.{64})/g, '$1\n').replace(/\n$/, '')}\n-----END ${label}-----\n`;
const fromPem = (pem: string) => {
  const b = Buffer.from(pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''), 'base64');
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
};

async function writePrivate(path: string, text: string, mode: number): Promise<void> {
  const tmp = `${path}.tmp`;
  await writeFile(tmp, text, { mode });
  await chmod(tmp, mode);
  await rename(tmp, path);
}

type Leaf = { certPem: string; keyPem: string; dns: string[]; ips: string[]; notAfter: number };

/**
 * HTTPS for the web app, on the same port as HTTP (platform/tls/polyglot.ts):
 * browsers allow the map's "my location", the clipboard and installing the
 * app only on a secure connection.
 *
 * Core keeps its own small certificate authority in CORE_DATA_DIR/tls/
 * (made at the first start, valid 10 years, limited to local addresses by
 * name constraints) and a server certificate signed by it for this Pi's
 * names and local addresses: localhost, <hostname>.local, the hotspot's
 * name (.local), TLS_HOSTNAMES and every private IPv4 address. It is
 * checked every 10 minutes and made again when an address is new or it
 * runs out within 30 days. A phone that installs the authority
 * (/outpost-ca.crt) trusts the connection without a warning; without it,
 * the browser warns once and works after "continue anyway".
 *
 * TLS=false turns HTTPS off.
 */
@Injectable()
export class TlsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('TLS');
  readonly enabled = process.env.TLS !== 'false';
  private readonly dir = join(CORE_DATA_DIR, 'tls');
  private ca?: { cert: x509.X509Certificate; key: CryptoKey; pem: string };
  private leaf?: Leaf;
  private current?: TlsCert;
  private readonly listeners = new Set<(c: TlsCert) => void>();
  private timer?: NodeJS.Timeout;
  private checking = false;

  async onModuleInit(): Promise<void> {
    if (!this.enabled) return;
    try {
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      await this.loadOrCreateCa();
      await this.ensureLeaf();
      this.timer = setInterval(() => void this.ensureLeaf().catch((err) => this.log.warn(`certificate check failed: ${(err as Error).message}`)), CHECK_MS);
      this.timer.unref();
    } catch (err) {
      // HTTP keeps working; HTTPS is off until the next start
      this.log.error(`HTTPS is off: ${(err as Error).message}`);
      this.current = undefined;
    }
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /** The current certificate (with the authority) and key for the TLS server, or none (HTTPS off). */
  cert(): TlsCert | undefined {
    return this.current;
  }

  /** Called with every new certificate (the TLS server swaps it in). */
  onChange(fn: (c: TlsCert) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** The authority's certificate (PEM), to install on a phone; null with HTTPS off. */
  caPem(): string | null {
    return this.current && this.ca ? this.ca.pem : null;
  }

  /** SHA-256 of the authority's certificate, "AB:CD:...", to compare on the phone. */
  caFingerprint(): string | null {
    const pem = this.caPem();
    if (!pem) return null;
    return createHash('sha256').update(Buffer.from(fromPem(pem))).digest('hex').toUpperCase().match(/../g)!.join(':');
  }

  /** The names and addresses the server certificate covers now. */
  covered(): { dns: string[]; ips: string[] } {
    return { dns: [...(this.leaf?.dns ?? [])], ips: [...(this.leaf?.ips ?? [])] };
  }

  // ------------------------------------------------------------ authority --

  private async loadOrCreateCa(): Promise<void> {
    const certPath = join(this.dir, 'ca.crt');
    const keyPath = join(this.dir, 'ca.key');
    const [certPem, keyPem] = await Promise.all([readText(certPath), readText(keyPath)]);
    if (certPem && keyPem) {
      const cert = new x509.X509Certificate(certPem);
      const key = await crypto.subtle.importKey('pkcs8', fromPem(keyPem), ALG, false, ['sign']);
      this.ca = { cert, key, pem: certPem };
      return;
    }
    if (certPem || keyPem) throw new Error(`${this.dir} has only half of the authority (ca.crt and ca.key belong together)`);
    const keys = (await crypto.subtle.generateKey(ALG, true, ['sign', 'verify'])) as CryptoKeyPair;
    const now = Date.now();
    const name = `CN=Outpost ${(await this.machineName()) || 'device'} (local),O=Outpost`;
    const cert = await x509.X509CertificateGenerator.createSelfSigned({
      serialNumber: randomSerial(),
      name,
      notBefore: new Date(now - DAY),
      notAfter: new Date(now + CA_DAYS * DAY),
      signingAlgorithm: ALG,
      keys,
      extensions: [
        new x509.BasicConstraintsExtension(true, 0, true),
        new x509.KeyUsagesExtension(x509.KeyUsageFlags.keyCertSign | x509.KeyUsageFlags.cRLSign, true),
        await x509.SubjectKeyIdentifierExtension.create(keys.publicKey),
        nameConstraints(extraHostnames()),
      ],
    });
    const pem = cert.toString('pem') + '\n';
    await writePrivate(keyPath, toPem('PRIVATE KEY', await crypto.subtle.exportKey('pkcs8', keys.privateKey)), 0o600);
    await writePrivate(certPath, pem, 0o644);
    this.ca = { cert, key: keys.privateKey, pem };
    this.log.log(`Made this outpost's certificate authority (${this.dir})`);
  }

  // --------------------------------------------------------------- server --

  /** Makes a new server certificate when an address is new or it runs out soon. */
  async ensureLeaf(): Promise<void> {
    if (!this.ca || this.checking) return;
    this.checking = true;
    try {
      const want = await this.wanted();
      if (!this.leaf) this.leaf = await this.loadLeaf();
      const l = this.leaf;
      const fresh = l && l.notAfter - Date.now() > RENEW_BEFORE_DAYS * DAY && want.dns.every((d) => l.dns.includes(d)) && want.ips.every((i) => l.ips.includes(i));
      if (!fresh) {
        // keep the names it had: a phone may still use an address that is gone for now
        const dns = unique([...want.dns, ...(l?.dns ?? [])].filter((d) => permittedName(d, extraHostnames())));
        const ips = unique([...want.ips, ...(l?.ips ?? [])].filter(permittedIp)).slice(0, 32);
        this.leaf = await this.issue(dns, ips);
        this.log.log(`Server certificate for ${[...dns, ...ips].join(', ')}`);
      }
      const leaf = this.leaf!;
      const c: TlsCert = { cert: leaf.certPem + this.ca.pem, key: leaf.keyPem };
      const changed = this.current === undefined || !fresh;
      this.current = c;
      if (changed) for (const fn of this.listeners) fn(c);
    } finally {
      this.checking = false;
    }
  }

  private async issue(dns: string[], ips: string[]): Promise<Leaf> {
    const keys = (await crypto.subtle.generateKey(ALG, true, ['sign', 'verify'])) as CryptoKeyPair;
    const now = Date.now();
    const notAfter = Math.min(now + LEAF_DAYS * DAY, this.ca!.cert.notAfter.getTime());
    const cert = await x509.X509CertificateGenerator.create({
      serialNumber: randomSerial(),
      subject: `CN=${dns.find((d) => d.endsWith('.local')) ?? 'localhost'}`,
      issuer: this.ca!.cert.subject,
      notBefore: new Date(now - DAY),
      notAfter: new Date(notAfter),
      signingAlgorithm: ALG,
      publicKey: keys.publicKey,
      signingKey: this.ca!.key,
      extensions: [
        new x509.BasicConstraintsExtension(false, undefined, true),
        new x509.KeyUsagesExtension(x509.KeyUsageFlags.digitalSignature, true),
        new x509.ExtendedKeyUsageExtension([x509.ExtendedKeyUsage.serverAuth]),
        new x509.SubjectAlternativeNameExtension([...dns.map((value) => ({ type: 'dns' as const, value })), ...ips.map((value) => ({ type: 'ip' as const, value }))]),
        await x509.SubjectKeyIdentifierExtension.create(keys.publicKey),
        await x509.AuthorityKeyIdentifierExtension.create(this.ca!.cert),
      ],
    });
    const leaf: Leaf = {
      certPem: cert.toString('pem') + '\n',
      keyPem: toPem('PRIVATE KEY', await crypto.subtle.exportKey('pkcs8', keys.privateKey)),
      dns,
      ips,
      notAfter,
    };
    await writePrivate(join(this.dir, 'server.key'), leaf.keyPem, 0o600);
    await writePrivate(join(this.dir, 'server.crt'), leaf.certPem, 0o644);
    return leaf;
  }

  private async loadLeaf(): Promise<Leaf | undefined> {
    const [certPem, keyPem] = await Promise.all([readText(join(this.dir, 'server.crt')), readText(join(this.dir, 'server.key'))]);
    if (!certPem || !keyPem) return undefined;
    try {
      const cert = new x509.X509Certificate(certPem);
      // made by another authority (the files were mixed up): make a new one
      if (!(await cert.verify({ publicKey: this.ca!.cert.publicKey, signatureOnly: true }))) return undefined;
      const san = cert.getExtension(x509.SubjectAlternativeNameExtension);
      const names = san?.names.items ?? [];
      return {
        certPem,
        keyPem,
        dns: names.filter((n) => n.type === 'dns').map((n) => n.value),
        ips: names.filter((n) => n.type === 'ip').map((n) => n.value),
        notAfter: cert.notAfter.getTime(),
      };
    } catch {
      return undefined;
    }
  }

  /** The names and addresses this Pi has now. */
  private async wanted(): Promise<{ dns: string[]; ips: string[] }> {
    const dns = ['localhost'];
    const machine = await this.machineName();
    if (machine) dns.push(`${machine}.local`);
    const hotspot = await hotspotName();
    if (hotspot) dns.push(`${hotspot}.local`);
    dns.push(...extraHostnames());
    const ips = ['127.0.0.1'];
    for (const addrs of Object.values(networkInterfaces())) {
      for (const a of addrs ?? []) if (a.family === 'IPv4' && !a.internal && permittedIp(a.address)) ips.push(a.address);
    }
    return { dns: unique(dns), ips: unique(ips) };
  }

  private async machineName(): Promise<string | null> {
    const raw = ((await readText(join(HOST_ROOT, 'etc/hostname'))) ?? hostname()).trim().split('.')[0].toLowerCase();
    return /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(raw) ? raw : null;
  }
}

/** The hotspot's name (host/hotspot-name: <name>.local on the hotspot), if set up. */
export async function hotspotName(): Promise<string | null> {
  const text = await readText(join(HOST_ROOT, 'etc/outpost-hotspot-name.env'));
  const m = text ? /^NAME=([a-z0-9-]{1,63})\s*$/m.exec(text) : null;
  return m ? m[1] : null;
}

function nameConstraints(extra: readonly string[]): x509.Extension {
  const permitted = new GeneralSubtrees([
    ...[...PERMITTED_DNS, ...extra].map((d) => new GeneralSubtree({ base: new GeneralName({ dNSName: d }) })),
    ...PERMITTED_IPV4.map((cidr) => new GeneralSubtree({ base: new GeneralName({ iPAddress: cidr }) })),
  ]);
  const value = AsnConvert.serialize(new NameConstraints({ permittedSubtrees: permitted }));
  return new x509.Extension(id_ce_nameConstraints, true, value);
}

function randomSerial(): string {
  const b = Buffer.from(crypto.getRandomValues(new Uint8Array(16)));
  b[0] &= 0x7f; // positive
  return b.toString('hex');
}

const unique = <T>(xs: T[]) => [...new Set(xs)];
