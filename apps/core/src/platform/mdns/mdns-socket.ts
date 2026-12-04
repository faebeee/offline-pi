import { Logger } from '@nestjs/common';
import { createSocket, type RemoteInfo, type Socket } from 'node:dgram';
import { networkInterfaces } from 'node:os';
import { decode, encode, MalformedPacket, MAX_PACKET, type DnsPacket } from './dns-packet';

export const MDNS_GROUP = '224.0.0.251';
export const MDNS_PORT = 5353;

/** Interfaces that never face people: containers, bridges (as in domain connect). */
const INTERNAL_IFACE = /^(lo|podman|cni|veth|docker|br-|virbr|vnet|flannel|cali|kube)/;

/** A local IPv4 interface mDNS runs on. */
export type MdnsInterface = { name: string; address: string; netmask: string };

/** The interfaces to use now: IPv4, not loopback, not a container's. */
export function mdnsInterfaces(ifaces = networkInterfaces()): MdnsInterface[] {
  const out: MdnsInterface[] = [];
  for (const [name, addrs] of Object.entries(ifaces)) {
    if (INTERNAL_IFACE.test(name)) continue;
    for (const a of addrs ?? []) {
      if (a.family === 'IPv4' && !a.internal) out.push({ name, address: a.address, netmask: a.netmask });
    }
  }
  return out;
}

const ipNum = (ip: string) => ip.split('.').reduce((n, p) => ((n << 8) | (Number(p) & 255)) >>> 0, 0);

/** Whether ADDRESS is on IFACE's subnet. */
export function onSubnet(iface: MdnsInterface, address: string): boolean {
  const mask = ipNum(iface.netmask);
  return (ipNum(iface.address) & mask) === (ipNum(address.replace(/^::ffff:/, '')) & mask);
}

/**
 * Multicast DNS on UDP 5353 (RFC 6762), IPv4: one socket bound with
 * SO_REUSEADDR, so the host's own responder (avahi, macOS) keeps working
 * next to it. It joins 224.0.0.251 on every interface people use (again
 * every REFRESH_MS: the hotspot comes and goes) and sends on one interface
 * at a time. Packets that don't parse are dropped.
 */
export class MdnsSocket {
  private readonly log = new Logger('mDNS');
  private socket?: Socket;
  private joined = new Map<string, MdnsInterface>();
  private sending: Promise<void> = Promise.resolve();
  private timer?: NodeJS.Timeout;
  private handlers: ((p: DnsPacket, from: RemoteInfo, iface: MdnsInterface | null) => void)[] = [];
  private changeHandlers: (() => void)[] = [];

  static readonly REFRESH_MS = 30_000;

  /** Binds and joins; rejects when port 5353 can't be used. */
  async start(): Promise<void> {
    const socket = createSocket({ type: 'udp4', reuseAddr: true });
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject);
      socket.bind(MDNS_PORT, () => {
        socket.off('error', reject);
        resolve();
      });
    });
    socket.setMulticastTTL(255);
    // on: the host's own mDNS (avahi-browse, dns-sd) sees this one too;
    // our own packets come back and are told apart by the instance id
    socket.setMulticastLoopback(true);
    socket.on('error', (err) => this.log.warn(`socket: ${err.message}`));
    socket.on('message', (msg, from) => this.receive(msg, from));
    this.socket = socket;
    this.refresh();
    this.timer = setInterval(() => this.refresh(), MdnsSocket.REFRESH_MS);
  }

  stop(): void {
    clearInterval(this.timer);
    this.socket?.close();
    this.socket = undefined;
    this.joined.clear();
  }

  onPacket(handler: (p: DnsPacket, from: RemoteInfo, iface: MdnsInterface | null) => void): void {
    this.handlers.push(handler);
  }

  /** Called when the interfaces changed (one came, one went). */
  onInterfacesChanged(handler: () => void): void {
    this.changeHandlers.push(handler);
  }

  interfaces(): MdnsInterface[] {
    return [...this.joined.values()];
  }

  /** Sends PACKET to the group on IFACE. Sends are queued: the outgoing interface is per socket. */
  send(packet: DnsPacket, iface: MdnsInterface): Promise<void> {
    const socket = this.socket;
    if (!socket) return Promise.resolve();
    const bytes = encode(packet);
    this.sending = this.sending.then(
      () =>
        new Promise<void>((resolve) => {
          try {
            socket.setMulticastInterface(iface.address);
            socket.send(bytes, MDNS_PORT, MDNS_GROUP, () => resolve());
          } catch {
            resolve();
          }
        }),
    );
    return this.sending;
  }

  private receive(msg: Buffer, from: RemoteInfo): void {
    // RFC 6762: responses come from port 5353; queries from elsewhere are legacy unicast, not handled
    if (from.port !== MDNS_PORT || msg.length > MAX_PACKET) return;
    let packet: DnsPacket;
    try {
      packet = decode(msg);
    } catch (err) {
      if (!(err instanceof MalformedPacket)) this.log.debug(`dropped a packet: ${(err as Error).message}`);
      return;
    }
    const iface = [...this.joined.values()].find((i) => onSubnet(i, from.address)) ?? null;
    for (const h of this.handlers) {
      try {
        h(packet, from, iface);
      } catch (err) {
        this.log.warn(`handler: ${(err as Error).message}`);
      }
    }
  }

  /** Joins the group on new interfaces and leaves those that went away. */
  private refresh(): void {
    const socket = this.socket;
    if (!socket) return;
    const now = new Map(mdnsInterfaces().map((i) => [`${i.name}/${i.address}`, i]));
    let changed = false;
    for (const [key, i] of this.joined) {
      if (now.has(key)) continue;
      try {
        socket.dropMembership(MDNS_GROUP, i.address);
      } catch {
        // the interface is gone already
      }
      this.joined.delete(key);
      changed = true;
    }
    for (const [key, i] of now) {
      if (this.joined.has(key)) continue;
      try {
        socket.addMembership(MDNS_GROUP, i.address);
        this.joined.set(key, i);
        changed = true;
      } catch (err) {
        // EADDRINUSE: joined already through another socket option; still usable
        if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE') {
          this.joined.set(key, i);
          changed = true;
        } else {
          this.log.debug(`can't join on ${i.name}: ${(err as Error).message}`);
        }
      }
    }
    if (changed) for (const h of this.changeHandlers) h();
  }
}
