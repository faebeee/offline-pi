import type { Server as HttpServer } from 'node:http';
import { createServer as createNetServer, type Server as NetServer, type Socket } from 'node:net';
import { createServer as createTlsServer } from 'node:tls';

/** A certificate (with its chain) and its key, PEM. */
export type TlsCert = { cert: string; key: string };

/** A connection that sends nothing for this long is closed before it is told apart. */
const FIRST_BYTE_MS = 30_000;

/**
 * HTTP and HTTPS on one port: the first byte of a connection tells them
 * apart (0x16 starts a TLS handshake). Both end up at the same Node HTTP
 * server, so the web app, the API, Socket.IO and the passthrough's
 * WebSockets need nothing of their own; a request over TLS has
 * `req.socket.encrypted` (Express: req.secure). Scripts, other outposts and
 * old bookmarks keep using http://, phones get https:// on the same address.
 *
 * CERT is the certificate to use now (none: plain HTTP only); a new one
 * applies to new connections (TlsService.onChange -> setCert). Phones
 * connect by IP, without a server name (SNI): one certificate for all.
 */
export function polyglotServer(http: HttpServer, cert: TlsCert | undefined): { server: NetServer; setCert: (c: TlsCert) => void } {
  const tls = createTlsServer({ minVersion: 'TLSv1.2', ALPNProtocols: ['http/1.1'], ...(cert ?? {}) });
  let current = cert;
  tls.on('secureConnection', (s) => http.emit('connection', s));
  // untrusted certificates, scanners, half-open handshakes: nothing to report
  tls.on('tlsClientError', (_err, s) => s.destroy());

  const server = createNetServer((socket: Socket) => {
    socket.setTimeout(FIRST_BYTE_MS, () => socket.destroy());
    const onError = () => socket.destroy();
    socket.once('error', onError);
    socket.once('data', (first: Buffer) => {
      socket.pause();
      socket.setTimeout(0);
      socket.removeListener('error', onError);
      socket.unshift(first);
      if (first[0] === 0x16 && current) tls.emit('connection', socket);
      else http.emit('connection', socket);
      process.nextTick(() => socket.resume());
    });
  });
  return {
    server,
    setCert: (c) => {
      tls.setSecureContext({ minVersion: 'TLSv1.2', ...c });
      current = c;
    },
  };
}
