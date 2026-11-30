import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { connect, createServer as createTcpServer, type AddressInfo, type Server as TcpServer } from 'node:net';
import { test } from 'node:test';
import type { ModulesService } from '../modules/modules.service';
import { attachUpgrade } from './passthrough';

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
