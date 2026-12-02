import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { connect, createServer as createTcpServer, type AddressInfo, type Server as TcpServer } from 'node:net';
import { test } from 'node:test';
import express from 'express';
import type { ModulesService } from '../modules/modules.service';
import { attachUpgrade, forwardedHeaders, gatewayMiddleware, svcCsp } from './passthrough';

/** A fake module container: records the first request line it gets. */
async function upstream(): Promise<{ server: TcpServer; port: number; lines: string[] }> {
  const lines: string[] = [];
  const server = createTcpServer((s) => {
    s.once('data', (d) => {
      lines.push(d.toString().split('\r\n')[0]);
      s.end('HTTP/1.1 101 Switching Protocols\r\n\r\n');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { server, port: (server.address() as AddressInfo).port, lines };
}

/** Core's HTTP server with only the upgrade passthrough, for /svc/net/. */
async function core(upPort: number): Promise<{ server: Server; port: number }> {
  const server = createServer((_req, res) => res.end());
  const mod = { svcPath: '/svc/net/', upstream: `http://127.0.0.1:${upPort}`, stripPrefix: true };
  const modules = { forPath: (p: string) => (p.startsWith('/svc/net/') ? mod : undefined) } as unknown as ModulesService;
  attachUpgrade(server, modules, () => true);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { server, port: (server.address() as AddressInfo).port };
}

/** Sends a raw request and returns the answer's status line. */
function send(port: number, request: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const s = connect(port, '127.0.0.1', () => s.write(request));
    let got = '';
    s.on('data', (d) => {
      got += d.toString();
      if (got.includes('\r\n')) {
        resolve(got.split('\r\n')[0]);
        s.destroy();
      }
    });
    s.on('error', reject);
    s.on('end', () => resolve(got.split('\r\n')[0]));
  });
}

test('upgrade passthrough: only a GET WebSocket upgrade reaches the module', async () => {
  const up = await upstream();
  const c = await core(up.port);
  try {
    const ws = await send(c.port, 'GET /svc/net/ws HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n');
    assert.match(ws, / 101 /);
    assert.deepEqual(up.lines, ['GET /ws HTTP/1.1']);

    // a write dressed up as an upgrade must not reach the container (read only)
    const post = await send(c.port, 'POST /svc/net/api/blocked HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: x\r\nContent-Length: 2\r\n\r\n{}');
    assert.match(post, / 405 /);
    const odd = await send(c.port, 'GET /svc/net/api HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: h2c\r\n\r\n');
    assert.match(odd, / 405 /);
    assert.equal(up.lines.length, 1);
  } finally {
    c.server.close();
    up.server.close();
  }
});

test('svcCsp: book pages run without scripts, kiwix\'s own pages keep theirs, other modules\' documents are sandboxed', () => {
  const lib = { id: 'knowledge', svcPath: '/svc/library/' };
  const html = 'text/html; charset=utf-8';
  for (const p of ['/svc/library/', '/svc/library/viewer', '/svc/library/search', '/svc/library/nojs']) assert.equal(svcCsp(lib, p, html), null, p);
  for (const p of [
    '/svc/library/content/wikipedia/A/Water',
    '/svc/library/raw/wikipedia/content/A/x',
    '/svc/library/%63ontent/wikipedia/A/x',
    '/svc/library/viewer/../content/x',
    '/svc/library//viewer',
    '/svc/library/Viewer',
    '/svc/library/skin/blank.html',
  ]) {
    assert.match(svcCsp(lib, p, html) ?? '', /script-src 'none'/, p);
  }
  assert.match(svcCsp(lib, '/svc/library/content/b/x.svg', 'image/svg+xml') ?? '', /script-src 'none'/);
  // not a document: nothing to restrict
  assert.equal(svcCsp(lib, '/svc/library/content/b/x.png', 'image/png'), null);
  assert.equal(svcCsp({ id: 'maps', svcPath: '/svc/maps/' }, '/svc/maps/x', 'text/html'), 'sandbox');
  assert.equal(svcCsp({ id: 'maps', svcPath: '/svc/maps/' }, '/svc/maps/0/0/0.pbf', 'application/x-protobuf'), null);
  process.env.KNOWLEDGE_BOOK_SCRIPTS = 'true';
  assert.equal(svcCsp(lib, '/svc/library/content/b/x', html), null);
  delete process.env.KNOWLEDGE_BOOK_SCRIPTS;
});

test('passthrough: no module cookie reaches the browser, the client\'s X-Forwarded-For is replaced', async () => {
  let seen: string | undefined;
  const up = createServer((req, res) => {
    seen = req.headers['x-forwarded-for'] as string | undefined;
    res.setHeader('Set-Cookie', 'outpost_session=evil; Path=/');
    res.setHeader('Content-Type', 'text/html');
    res.end('<p>hi</p>');
  });
  await new Promise<void>((r) => up.listen(0, '127.0.0.1', r));
  const mod = { id: 'maps', label: 'Maps', path: '/maps/', svcPath: '/svc/maps/', upstream: `http://127.0.0.1:${(up.address() as AddressInfo).port}`, stripPrefix: true };
  const app = express();
  app.use(gatewayMiddleware({ servedByCore: () => undefined, forPath: (p: string) => (p.startsWith('/svc/maps/') ? mod : undefined) } as unknown as ModulesService));
  const core = app.listen(0, '127.0.0.1');
  await new Promise<void>((r) => core.once('listening', r));
  try {
    const res = await fetch(`http://127.0.0.1:${(core.address() as AddressInfo).port}/svc/maps/page`, { headers: { 'X-Forwarded-For': '1.2.3.4' } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('set-cookie'), null);
    assert.equal(res.headers.get('content-security-policy'), 'sandbox');
    assert.equal(seen, '127.0.0.1');
  } finally {
    core.close();
    up.close();
  }
});

test('a module sees the scheme the browser used, so its absolute URLs (map styles) match the page', () => {
  const req = (encrypted: boolean) =>
    ({ headers: { host: '10.42.0.1:8080', cookie: 'outpost_session=x', 'x-forwarded-proto': 'https' }, socket: { remoteAddress: '10.42.0.5', encrypted } }) as never;
  const m = { svcPath: '/svc/maps/' };
  const tls = forwardedHeaders(m, req(true));
  assert.equal(tls['x-forwarded-proto'], 'https');
  assert.equal(tls['x-forwarded-host'], '10.42.0.1:8080');
  assert.equal(tls['x-forwarded-prefix'], '/svc/maps');
  assert.equal(tls.cookie, undefined);
  // plain http: what the client claims is ignored
  assert.equal(forwardedHeaders(m, req(false))['x-forwarded-proto'], 'http');
});
