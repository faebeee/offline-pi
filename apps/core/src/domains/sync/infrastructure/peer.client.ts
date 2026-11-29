import { BadGatewayException, Injectable } from '@nestjs/common';
import { Readable } from 'node:stream';
import { InstanceService } from '../../../platform/instance/instance.service';
import { signedHeaders } from './peer-auth';
import { PeersStore, type StoredPeer } from './peers.store';

/** "10.42.0.1", "10.42.0.1:8080", "http://basecamp.local:8080/" -> "http://10.42.0.1:8080" */
export function normalizeUrl(input: string): string {
  let s = input.trim();
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new BadGatewayException(`"${input}" is not an address.`);
  }
  if (u.username || u.password) throw new BadGatewayException('Leave user names and passwords out of the address.');
  const port = u.port || (u.protocol === 'https:' ? '' : '8080');
  return `${u.protocol}//${u.hostname}${port ? `:${port}` : ''}`;
}

/** A failure talking to the other instance, in words for the screen. */
export function peerError(name: string, err: unknown): Error {
  const e = err as Error & { cause?: { code?: string } };
  if (e.name === 'TimeoutError') return new BadGatewayException(`${name} did not answer in time.`);
  const code = e.cause?.code;
  if (code === 'ECONNREFUSED' || code === 'EHOSTUNREACH' || code === 'ENETUNREACH' || code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return new BadGatewayException(`Can't reach ${name}: is it on, and on the same network?`);
  }
  return e instanceof BadGatewayException ? e : new BadGatewayException(`${name}: ${e.message}`);
}

/**
 * Signed HTTP to a paired instance's /api/sync/peer/* (see peer-auth.ts).
 * Every answer is checked: a non-2xx becomes an error with the peer's
 * message.
 */
@Injectable()
export class PeerClient {
  constructor(
    private readonly instance: InstanceService,
    private readonly peers: PeersStore,
  ) {}

  private async request(peer: StoredPeer, method: 'GET' | 'POST', pathWithQuery: string, timeoutMs: number): Promise<Response> {
    const headers = signedHeaders(this.instance.id, this.peers.secret(peer), method, pathWithQuery);
    let res: Response;
    try {
      res = await fetch(peer.url + pathWithQuery, { method, headers, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      throw peerError(peer.name, err);
    }
    if (!res.ok) {
      let message = `answered ${res.status}`;
      try {
        const body = (await res.json()) as { message?: unknown };
        if (typeof body.message === 'string') message = body.message;
      } catch {
        // not JSON
      }
      if (res.status === 401) message = `${message} (pair the devices again if this keeps happening)`;
      throw new BadGatewayException(`${peer.name}: ${message}`);
    }
    return res;
  }

  async json<T>(peer: StoredPeer, path: string, method: 'GET' | 'POST' = 'GET', timeoutMs = 30_000): Promise<T> {
    const res = await this.request(peer, method, path, timeoutMs);
    return (await res.json()) as T;
  }

  /** A file's bytes as a stream (Files). */
  async stream(peer: StoredPeer, path: string): Promise<Readable> {
    const res = await this.request(peer, 'GET', path, 60_000);
    if (!res.body) throw new BadGatewayException(`${peer.name} sent no data.`);
    return Readable.fromWeb(res.body as import('node:stream/web').ReadableStream);
  }
}
