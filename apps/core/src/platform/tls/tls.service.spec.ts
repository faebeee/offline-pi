import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { createServer, get as httpGet, type IncomingMessage } from 'node:http';
import { get as httpsGet } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TLSSocket } from 'node:tls';
import { X509Certificate } from 'node:crypto';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'tls-'));
process.env.HOST_ROOT = mkdtempSync(join(tmpdir(), 'host-'));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { TlsService, permittedIp, permittedName } = require('./tls.service') as typeof import('./tls.service');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { polyglotServer } = require('./polyglot') as typeof import('./polyglot');

const body = (res: IncomingMessage) =>
  new Promise<string>((resolve) => {
    let s = '';
    res.on('data', (d) => (s += d));
    res.on('end', () => resolve(s));
  });

test('only local addresses and names are covered', () => {
  for (const ip of ['10.42.0.1', '192.168.1.20', '172.16.5.5', '127.0.0.1', '100.100.1.1']) assert.ok(permittedIp(ip), ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '192.169.0.1', '1.1.1.1', 'nope']) assert.ok(!permittedIp(ip), ip);
  assert.ok(permittedName('basecamp.local', []));
  assert.ok(permittedName('localhost', []));
  assert.ok(!permittedName('example.com', []));
  assert.ok(!permittedName('evil-local', []));
  assert.ok(permittedName('outpost.lan', ['outpost.lan']));
});

test('HTTP and HTTPS on one port, with a certificate signed by the outpost authority', async () => {
  const tls = new TlsService();
  await tls.onModuleInit();
  const ca = tls.caPem()!;
  assert.ok(ca.includes('BEGIN CERTIFICATE'));
  assert.match(tls.caFingerprint()!, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  assert.equal(statSync(join(process.env.DATA_DIR!, 'tls', 'ca.key')).mode & 0o777, 0o600);
  // the authority may only vouch for local names (name constraints, critical)
  const caCert = new X509Certificate(ca);
  assert.ok(caCert.ca);

  const app = createServer((req, res) => res.end((req.socket as TLSSocket).encrypted ? 'secure' : 'plain'));
  const poly = polyglotServer(app, tls.cert());
  await new Promise<void>((r) => poly.server.listen(0, '127.0.0.1', r));
  const port = (poly.server.address() as AddressInfo).port;
  try {
    const plain = await new Promise<IncomingMessage>((resolve, reject) => httpGet(`http://127.0.0.1:${port}/`, resolve).on('error', reject));
    assert.equal(await body(plain), 'plain');
    // trusted through the authority, by IP (no SNI) and by name
    for (const host of ['127.0.0.1', 'localhost']) {
      const res = await new Promise<IncomingMessage>((resolve, reject) => httpsGet({ host, port, path: '/', ca }, resolve).on('error', reject));
      assert.equal(await body(res), 'secure', host);
    }
    // without the authority: refused like in a browser before trusting it
    await assert.rejects(
      new Promise((resolve, reject) => httpsGet({ host: '127.0.0.1', port, path: '/' }, resolve).on('error', reject)),
      /self[- ]signed|unable to verify|unable to get local issuer/i,
    );
  } finally {
    poly.server.close();
  }

  // a restart keeps the same server certificate (a phone that accepted it isn't asked again)
  const before = readFileSync(join(process.env.DATA_DIR!, 'tls', 'server.crt'), 'utf8');
  const again = new TlsService();
  await again.onModuleInit();
  again.onModuleDestroy();
  tls.onModuleDestroy();
  assert.equal(readFileSync(join(process.env.DATA_DIR!, 'tls', 'server.crt'), 'utf8'), before);
  assert.equal(again.caPem(), ca);
});
