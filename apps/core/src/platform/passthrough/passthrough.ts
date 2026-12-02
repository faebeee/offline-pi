import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { IncomingMessage, request, Server } from 'node:http';
import { connect, Socket } from 'node:net';
import { Duplex } from 'node:stream';
import { ModulesService } from '../modules/modules.service';
import { Module, SVC_PREFIX } from '../modules/registry';

const logger = new Logger('Gateway');

// hop-by-hop headers are not forwarded (RFC 9110 7.6.1)
const HOP = ['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'te', 'trailer', 'upgrade'];

/**
 * Passthrough from core's port to a module's process on loopback, for what
 * is not JSON API: kiwix articles (/svc/library/x goes to
 * http://127.0.0.1:KNOWLEDGE_PORT/svc/library/x, stripPrefix: false keeps
 * the prefix). A module core serves itself without a process (Maps:
 * tiles, fonts, sprites, pmtiles ranges) is answered by its domain's
 * routes instead (ModulesService.servedByCore).
 * Everything the web app does goes through core's API (/api/<domain>/...). Streams both ways, so SSE, range requests (pmtiles)
 * and large downloads pass through unbuffered; WebSocket upgrades are piped
 * by attachUpgrade(). The browser keeps one origin, so the modules need no
 * CORS. Modules learn their public prefix from X-Forwarded-Prefix.
 */
export function gatewayMiddleware(modules: ModulesService) {
  return (req: Request, res: Response, next: NextFunction) => {
    // a module core serves itself (Maps): its domain's routes answer
    if (modules.servedByCore(req.path)) return next();
    const m = modules.forPath(req.path);
    if (!m) {
      if (req.path === SVC_PREFIX || req.path.startsWith(`${SVC_PREFIX}/`)) {
        res.status(404).json({ statusCode: 404, message: 'No installed module at this path.' });
        return;
      }
      return next();
    }
    // Read only. The containers trust whatever reaches them, so every change
    // goes through core's API, where the login, the role and the CSRF header
    // are checked; the browser only reads here (tiles, fonts, pmtiles ranges,
    // kiwix pages).
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      res.status(405).json({ statusCode: 405, message: 'Read only: changes go through /api/.' });
      return;
    }
    // /svc/library -> /svc/library/ so relative URLs resolve under its path
    if (req.path === m.svcPath.slice(0, -1)) {
      const q = req.originalUrl.slice(req.path.length);
      return res.redirect(301, m.svcPath + q);
    }
    proxyHttp(m, req, res);
  };
}

function target(m: Module, url: string): { host: string; port: number; path: string } {
  const up = new URL(m.upstream!);
  const prefix = m.svcPath.slice(0, -1);
  const path = m.stripPrefix !== false ? url.slice(prefix.length) || '/' : url;
  return { host: up.hostname, port: Number(up.port), path };
}

// the browser's login stays with core: modules never see it
const PRIVATE = ['cookie', 'authorization'];

/** The request's headers for the module: no login, core's own X-Forwarded-*. */
export function forwardedHeaders(m: Pick<Module, 'svcPath'>, req: IncomingMessage) {
  const headers: Record<string, string | string[]> = {};
  for (const [k, v] of Object.entries(req.headers)) {
    if (v !== undefined && !HOP.includes(k) && !PRIVATE.includes(k)) headers[k] = v;
  }
  // core is the only proxy: what the client claims about earlier hops is dropped
  headers['x-forwarded-for'] = req.socket.remoteAddress ?? '';
  headers['x-forwarded-host'] = req.headers.host ?? '';
  // https:// when the browser came over TLS (polyglot server), so a module's
  // absolute URLs (map styles) match the page and aren't blocked as mixed content
  headers['x-forwarded-proto'] = (req.socket as Socket & { encrypted?: boolean }).encrypted ? 'https' : 'http';
  headers['x-forwarded-prefix'] = m.svcPath.slice(0, -1);
  return headers;
}

/**
 * Book pages (ZIM content) are written by whoever made the book, and core
 * serves them on its own origin: a script in one could use the reader's
 * session. They run without scripts (kiwix's viewer around them is
 * trusted and keeps working). KNOWLEDGE_BOOK_SCRIPTS=true allows them again,
 * for interactive books, at that risk.
 */
const BOOK_CSP = "script-src 'none'; object-src 'none'; base-uri 'self'";

/** A document type a browser renders (and could run script in). */
const DOCUMENT = /^(text\/html|application\/xhtml\+xml|image\/svg\+xml|text\/xml|application\/xml)\b/i;

/**
 * kiwix's own pages, which need their scripts: the welcome page, the viewer
 * (it shows a book's pages in a frame and drives them), the no-JS list,
 * full-text search results. Matched on a plain spelling only: a path with
 * "%" or a dot segment (which kiwix may decode or resolve into a book page)
 * gets the book rule.
 */
const KIWIX_PAGES = new Set(['', 'viewer', 'nojs', 'search']);

/**
 * The Content-Security-Policy core adds to a module's answer, or null.
 * The modules' raw files are tiles, fonts and data; a document from one
 * gets an opaque origin (sandbox), except kiwix, whose viewer needs core's
 * origin: there every document but kiwix's own pages gets BOOK_CSP.
 */
export function svcCsp(m: Pick<Module, 'id' | 'svcPath'>, path: string, contentType: string | undefined): string | null {
  if (!DOCUMENT.test(contentType ?? '')) return null;
  if (m.id !== 'knowledge') return 'sandbox';
  if (process.env.KNOWLEDGE_BOOK_SCRIPTS === 'true') return null;
  const rest = path.startsWith(m.svcPath) ? path.slice(m.svcPath.length) : null;
  const plain = rest !== null && !/%|\\|(^|\/)\.{1,2}(\/|$)|\/\//.test(rest);
  return plain && KIWIX_PAGES.has(rest) ? null : BOOK_CSP;
}

function proxyHttp(m: Module, req: Request, res: Response) {
  const t = target(m, req.originalUrl);
  const upstream = request(
    { host: t.host, port: t.port, path: t.path, method: req.method, headers: forwardedHeaders(m, req) },
    (up) => {
      const headers = { ...up.headers };
      for (const h of HOP) delete headers[h];
      // the browser's cookies on this origin are core's (the session): a module never sets one
      delete headers['set-cookie'];
      const csp = svcCsp(m, req.path, up.headers['content-type']);
      if (csp) headers['content-security-policy'] = csp;
      // a redirect to an absolute path on the module stays under its prefix
      const loc = headers.location;
      if (m.stripPrefix !== false && typeof loc === 'string' && loc.startsWith('/') && !loc.startsWith('//')) {
        headers.location = m.svcPath.slice(0, -1) + loc;
      }
      res.writeHead(up.statusCode ?? 502, up.statusMessage, headers);
      // SSE: push every chunk right away
      if (String(up.headers['content-type']).startsWith('text/event-stream')) res.flushHeaders();
      up.pipe(res);
    },
  );
  upstream.on('error', (err: NodeJS.ErrnoException) => {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    const down = err.code === 'ECONNREFUSED' || err.code === 'ECONNRESET';
    if (!down) logger.warn(`${m.id}: ${err.message}`);
    unavailable(m, req, res);
  });
  // client went away (e.g. closed an SSE stream): drop the upstream request
  res.on('close', () => upstream.destroy());
  req.pipe(upstream);
}

/** Module not reachable (stopped): its web route for browsers, 503 JSON otherwise. */
function unavailable(m: Module, req: Request, res: Response) {
  // only real page loads (browsers send text/html explicitly), not fetch()/curl
  if (req.method === 'GET' && (req.headers.accept ?? '').includes('text/html')) {
    // the web app shows the module as stopped, with its START button
    res.redirect(302, m.path);
    return;
  }
  res.status(503).setHeader('Retry-After', '5');
  res.json({ statusCode: 503, message: `${m.label} is not running. Start it on the dashboard.` });
}

/**
 * Pipe WebSocket upgrades under a module's passthrough path. They never
 * pass Express, so ALLOWED applies the login here (authMiddleware's rule).
 *
 * Node raises 'upgrade' for any method with an Upgrade header, and this
 * pipe is raw: only a GET asking for a WebSocket may pass, or a POST with
 * "Upgrade: x" would reach the container and skip core's API (the
 * passthrough is read only).
 */
export function attachUpgrade(server: Server, modules: ModulesService, allowed: (req: IncomingMessage) => boolean) {
  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const path = (req.url ?? '/').split('?')[0];
    const m = modules.forPath(path);
    if (!m) return; // socket.io (core) handles its own path
    if (!allowed(req)) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      return;
    }
    if (req.method !== 'GET' || req.headers.upgrade?.toLowerCase() !== 'websocket') {
      socket.end('HTTP/1.1 405 Method Not Allowed\r\nAllow: GET\r\nConnection: close\r\n\r\n');
      return;
    }
    const t = target(m, req.url ?? '/');
    const up: Socket = connect(t.port, t.host, () => {
      const headers = forwardedHeaders(m, req);
      headers.connection = 'Upgrade';
      headers.upgrade = 'websocket';
      let head1 = `GET ${t.path} HTTP/1.1\r\n`;
      for (const [k, v] of Object.entries(headers)) {
        for (const val of Array.isArray(v) ? v : [v]) head1 += `${k}: ${val}\r\n`;
      }
      up.write(head1 + '\r\n');
      if (head.length) up.write(head);
      up.pipe(socket);
      socket.pipe(up);
    });
    up.on('error', () => {
      socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
    });
    socket.on('error', () => up.destroy());
    socket.on('close', () => up.destroy());
    up.on('close', () => socket.destroy());
  });
}
