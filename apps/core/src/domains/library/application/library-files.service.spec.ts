import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ModulesService } from '../../../platform/modules/modules.service';
import { ContentDir, parseSelection, zimKey } from '../infrastructure/content-dir';
import type { CatalogRow, KiwixCatalog } from '../infrastructure/kiwix-catalog';
import { parseCatalog } from '../infrastructure/kiwix-catalog';
import { parseMetalink } from '../infrastructure/metalink';
import { LibraryFilesService } from './library-files.service';

const modules = {
  get: () => ({ id: 'knowledge', label: 'Library' }),
  isInstalled: () => true,
  isRunning: () => true,
} as unknown as ModulesService;

/** A service on a fresh content folder; kiwix-manage is `true` (library.xml stays empty). */
function setup(files: Record<string, string | Buffer> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'library-'));
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  const content = new ContentDir();
  content.root = root;
  const svc = new LibraryFilesService(content, modules);
  svc.kiwixManage = 'true';
  svc.retryWaitMs = 0;
  return { root, content, svc, ls: (d: string) => (existsSync(join(root, d)) ? readdirSync(join(root, d)).sort() : []) };
}

async function serveFile(body: Buffer): Promise<{ base: string; server: Server }> {
  const server = createServer((req, res) => {
    if (!req.url?.endsWith('.zim')) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-length': body.length }).end(body);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
}

async function until(cond: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}

test('zimKey and the selection file keep knowledge.sh rules', () => {
  assert.equal(zimKey('zim/wikipedia_en_all_maxi_2026-10.zim'), 'wikipedia_en_all_maxi');
  assert.equal(zimKey('ifixit_en_all_2026-09b.zim'), 'ifixit_en_all');
  assert.equal(zimKey('a_b_2026-10-22.zim'), 'a_b');
  assert.deepEqual(parseSelection('# comment\nfoo\n  bar # note\n\nfoo\nbad key!\n'), ['foo', 'bar']);
});

test('prepare: an install from before selections selects what is on disk and builds library.xml', async () => {
  const { svc, content, root } = setup({ 'zim/a_en_all_2026-01.zim': 'x', 'zim/b_en_all_2026-02.zim': 'y' });
  await svc.prepare();
  assert.deepEqual(await content.selection(), ['a_en_all', 'b_en_all']);
  assert.match(readFileSync(join(root, 'selection.txt'), 'utf8'), /^# Selected in the Library screen/);
  assert.ok(existsSync(join(root, 'library.xml')));
  assert.ok(!existsSync(join(root, 'library.xml.tmp')));
});

test('prune: old versions, unselected books and their partial downloads go; the newest selected stay', async () => {
  const { svc, ls } = setup({
    'selection.txt': 'a_en_all\nc_en_all\n',
    'zim/a_en_all_2026-01.zim': 'old',
    'zim/a_en_all_2026-03.zim': 'new',
    'zim/b_en_all_2026-02.zim': 'unselected',
    '.partial/b_en_all_2026-05.zim': 'p',
    '.partial/b_en_all_2026-05.zim.aria2': 'p',
    '.partial/c_en_all_2026-05.zim': 'kept',
  });
  const dry = await svc.prune(true);
  assert.deepEqual(dry.map((v) => v.path).sort(), [
    '.partial/b_en_all_2026-05.zim',
    '.partial/b_en_all_2026-05.zim.aria2',
    'zim/a_en_all_2026-01.zim',
    'zim/b_en_all_2026-02.zim',
  ]);
  assert.equal(ls('zim').length, 3); // dry run deleted nothing
  await svc.prune(false);
  assert.deepEqual(ls('zim'), ['a_en_all_2026-03.zim']);
  assert.deepEqual(ls('.partial'), ['c_en_all_2026-05.zim']);
  const list = await svc.files();
  assert.deepEqual(list.missing, ['c_en_all']);
  assert.deepEqual(list.files, [{ file: 'a_en_all_2026-03.zim', size: 3, served: true, selected: true }]);
});

test('apply: stores the selection, deletes what was dropped, rejects bad names', async () => {
  const { svc, content, ls } = setup({ 'selection.txt': 'a_en_all\nb_en_all\n', 'zim/a_en_all_2026-01.zim': 'a', 'zim/b_en_all_2026-01.zim': 'b' });
  svc.catalog = { rows: async () => new Map(), metalink: async () => assert.fail('no download') } as unknown as KiwixCatalog;
  await assert.rejects(svc.apply(['ok', '../etc']), /Not a Kiwix name/);
  await svc.apply(['a_en_all']);
  assert.deepEqual(await content.selection(), ['a_en_all']);
  assert.deepEqual(ls('zim'), ['a_en_all_2026-01.zim']);
  await svc.stopAll();
});

test('sync: downloads a missing book from the catalog, verified, into zim/', async () => {
  const body = randomBytes(50_000);
  const { base, server } = await serveFile(body);
  const { svc, ls } = setup({ 'selection.txt': 'x_en_all\nnot_there\n' });
  const row: CatalogRow = { key: 'x_en_all', file: 'x_en_all_2026-11.zim', size: 49_000, url: `${base}/x_en_all_2026-11.zim.meta4` };
  svc.catalog = {
    rows: async () => new Map([[row.key, row]]),
    metalink: async () => ({ name: row.file, size: body.length, hash: { algorithm: 'sha256', hex: createHash('sha256').update(body).digest('hex') }, urls: [`${base}/x_en_all_2026-11.zim`] }),
  } as unknown as KiwixCatalog;
  try {
    await svc.sync(false);
    assert.deepEqual(ls('zim'), ['x_en_all_2026-11.zim']);
    assert.deepEqual(ls('.partial'), []);
    const view = svc.syncView();
    assert.equal(view.state, 'idle');
    assert.equal(view.result, 'problems'); // not_there is not in the catalog
    assert.equal(view.failed, 1);
  } finally {
    server.close();
  }
});

test('sync: with everything installed it does not fetch the catalog', async () => {
  const { svc } = setup({ 'selection.txt': 'a_en_all\n', 'zim/a_en_all_2026-01.zim': 'a' });
  svc.catalog = { rows: async () => assert.fail('catalog fetched') } as unknown as KiwixCatalog;
  await svc.sync(false);
  assert.equal(svc.syncView().result, 'ok');
});

test('fetch: one book from a direct URL, selected and moved into zim/; a second fetch is refused meanwhile', async () => {
  const body = randomBytes(40_000);
  const { base, server } = await serveFile(body);
  const { svc, content, ls } = setup({ 'selection.txt': 'a_en_all\n' });
  try {
    await svc.fetch(`${base}/peer_en_all_2026-10.zim`, 'peer_en_all_2026-10.zim', body.length);
    await assert.rejects(svc.fetch(`${base}/x.zim`, 'x.zim', 1), /fetching another book/);
    await until(() => svc.fetchStatus()?.state !== 'running');
    assert.equal(svc.fetchStatus()?.state, 'done', svc.fetchStatus()?.error ?? '');
    assert.deepEqual(ls('zim'), ['peer_en_all_2026-10.zim']);
    assert.deepEqual(await content.selection(), ['a_en_all', 'peer_en_all']);
    await assert.rejects(svc.fetch('ftp://x', 'a.zim', 1), /http/);
    await assert.rejects(svc.fetch(`${base}/a.zim`, '../a.zim', 1), /ZIM file name/);
  } finally {
    server.close();
  }
});

test('fetch: the wrong size fails and says so', async () => {
  const body = randomBytes(1000);
  const { base, server } = await serveFile(body);
  const { svc, ls } = setup();
  try {
    await svc.fetch(`${base}/b.zim`, 'b.zim', 999);
    await until(() => svc.fetchStatus()?.state !== 'running');
    assert.equal(svc.fetchStatus()?.state, 'failed');
    assert.deepEqual(ls('zim'), []);
  } finally {
    server.close();
  }
});

test('a sync or fetch that was running when core stopped reads as interrupted / failed', async () => {
  const { svc, root } = setup({
    '.cache/sync.json': JSON.stringify({ state: 'running', phase: 'downloading', file: 'a.zim', size: 5, index: 1, count: 1, failed: 0, result: '', message: '', startedAt: 1, updatedAt: 2 }),
    '.cache/fetch.json': JSON.stringify({ file: 'b.zim', state: 'running', error: null, bytes: 9, startedAt: 1, finishedAt: null }),
  });
  await svc.loadStatus();
  assert.equal(svc.syncView().result, 'interrupted');
  assert.equal(svc.fetchStatus()?.state, 'failed');
  assert.equal(JSON.parse(readFileSync(join(root, '.cache', 'sync.json'), 'utf8')).state, 'idle');
});

test('catalog and .meta4 parsing', () => {
  const feed = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
    <entry><link type="text/html" href="x"/><link rel="http://opds-spec.org/acquisition/open-access" type="application/x-zim" href="https://d.k.org/zim/a/foo_en_all_2026-01.zim.meta4" length="100"/></entry>
    <entry><link type="application/x-zim" href="https://d.k.org/zim/a/foo_en_all_2026-03.zim.meta4" length="120"/></entry>
  </feed>`;
  const rows = parseCatalog(feed);
  assert.equal(rows.get('foo_en_all')?.file, 'foo_en_all_2026-03.zim');
  assert.equal(rows.get('foo_en_all')?.size, 120);
  const meta = parseMetalink(`<?xml version="1.0"?><metalink xmlns="urn:ietf:params:xml:ns:metalink"><file name="foo.zim"><size>123</size>
    <hash type="md5">070b4c04b9315429e9a2e27d1298006d</hash><hash type="sha-256">${'a'.repeat(64)}</hash>
    <pieces length="4" type="sha-1"><hash>${'b'.repeat(40)}</hash></pieces>
    <url location="fr" priority="2">https://two/foo.zim</url><url location="nl" priority="1">https://one/foo.zim</url></file></metalink>`);
  assert.deepEqual(meta, { name: 'foo.zim', size: 123, hash: { algorithm: 'sha256', hex: 'a'.repeat(64) }, urls: ['https://one/foo.zim', 'https://two/foo.zim'] });
});
