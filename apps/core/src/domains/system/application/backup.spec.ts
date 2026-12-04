import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ZipWriter } from '../../../platform/storage/zip-writer';
import { applyPendingRestore, BACKUP_FORMAT, backupItems, MANIFEST, manifestText, pendingZip, resultFile, type RestoreResult } from './backup';

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'backup-'));
  const core = join(root, 'core');
  const files = join(root, 'files');
  mkdirSync(join(core, 'sync'), { recursive: true });
  mkdirSync(files, { recursive: true });
  return { root, core, files };
}

/** A backup zip the way BackupService makes one. */
async function makeBackup(path: string, entries: Record<string, string>, opts: { version?: string; format?: number; manifest?: boolean } = {}) {
  const w = await ZipWriter.create(path);
  if (opts.manifest !== false) {
    await w.addBuffer(
      MANIFEST,
      Buffer.from(manifestText({ format: opts.format ?? BACKUP_FORMAT, version: opts.version ?? '0.7.0', created: Date.UTC(2026, 11, 1), instance: 'pi', files: true })),
    );
  }
  for (const [name, text] of Object.entries(entries)) await w.addBuffer(name, Buffer.from(text));
  await w.close();
}

const result = (core: string) => JSON.parse(readFileSync(resultFile(core), 'utf8')) as RestoreResult;

test('backupItems: the data, without what is local to this device or half written', async () => {
  const { core, files } = setup();
  for (const f of ['users.json', 'notes.json', 'sync/peers.json', 'cli.token', 'setup.code', 'notes.json.ab12.tmp', 'board.json.broken-2026']) {
    writeFileSync(join(core, f), 'x');
  }
  mkdirSync(join(core, 'package'));
  writeFileSync(join(core, 'package', 'outpost.zip'), 'x');
  mkdirSync(join(core, 'before-restore-2026-01-01'));
  writeFileSync(join(core, 'before-restore-2026-01-01', 'users.json'), 'x');
  writeFileSync(join(files, 'doc.pdf'), 'x');
  writeFileSync(join(files, '.upload-123'), 'x');
  assert.deepEqual((await backupItems(core, 'core')).map((i) => i.name).sort(), ['core/notes.json', 'core/sync/peers.json', 'core/users.json']);
  assert.deepEqual((await backupItems(files, 'files')).map((i) => i.name), ['files/doc.pdf']);
});

test('restore: replaces the data, keeps the old aside, writes shared files over', async () => {
  const { core, files } = setup();
  writeFileSync(join(core, 'users.json'), 'old users');
  writeFileSync(join(core, 'board.json'), 'old board');
  writeFileSync(join(core, 'cli.token'), 'token');
  writeFileSync(join(files, 'keep.txt'), 'mine');
  writeFileSync(join(files, 'same.txt'), 'old');
  mkdirSync(join(core, 'restore'));
  await makeBackup(pendingZip(core), {
    'core/users.json': 'new users',
    'core/sync/peers.json': 'peers',
    'core/cli.token': 'never restored',
    'files/same.txt': 'new',
    'files/sub/added.txt': 'added',
    'outpost.env': 'PORT=8080',
  });

  await applyPendingRestore({ core, files, version: '0.7.0' });

  const r = result(core);
  assert.equal(r.ok, true, r.error ?? '');
  assert.equal(readFileSync(join(core, 'users.json'), 'utf8'), 'new users');
  assert.equal(readFileSync(join(core, 'sync/peers.json'), 'utf8'), 'peers');
  assert.equal(statSync(join(core, 'users.json')).mode & 0o777, 0o600);
  assert.ok(!existsSync(join(core, 'board.json')), 'the backup had no board');
  assert.equal(readFileSync(join(core, 'cli.token'), 'utf8'), 'token', 'local token stays');
  assert.equal(readFileSync(join(core, r.keptAs!, 'board.json'), 'utf8'), 'old board');
  assert.equal(readFileSync(join(files, 'keep.txt'), 'utf8'), 'mine');
  assert.equal(readFileSync(join(files, 'same.txt'), 'utf8'), 'new');
  assert.equal(readFileSync(join(files, 'sub/added.txt'), 'utf8'), 'added');
  assert.ok(!existsSync(pendingZip(core)), 'applied once');
});

test('restore: a backup that is not usable changes nothing', async () => {
  const cases: [string, Parameters<typeof makeBackup>[1], Parameters<typeof makeBackup>[2], RegExp][] = [
    ['no manifest', { 'core/users.json': 'x' }, { manifest: false }, /not an Outpost backup/],
    ['newer version', { 'core/users.json': 'x' }, { version: '9.0.0' }, /newer|Update this one/],
    ['newer format', { 'core/users.json': 'x' }, { format: BACKUP_FORMAT + 1 }, /newer Outpost/],
    ['no accounts', { 'core/notes.json': 'x' }, {}, /no accounts/],
    ['unsafe name', { 'core/users.json': 'x', 'core/../../evil': 'x' }, {}, /unsafe name/],
  ];
  for (const [label, entries, opts, error] of cases) {
    const { core, files } = setup();
    writeFileSync(join(core, 'users.json'), 'old users');
    mkdirSync(join(core, 'restore'));
    await makeBackup(pendingZip(core), entries, opts);
    await applyPendingRestore({ core, files, version: '0.7.0' });
    const r = result(core);
    assert.equal(r.ok, false, label);
    assert.match(r.error ?? '', error, label);
    assert.equal(readFileSync(join(core, 'users.json'), 'utf8'), 'old users', label);
    assert.ok(!readdirSync(core).some((n) => n.startsWith('before-restore-')), label);
    assert.ok(!existsSync(pendingZip(core)), label);
  }
});

test('restore: a damaged entry rolls everything back', async () => {
  const { core, files } = setup();
  writeFileSync(join(core, 'users.json'), 'old users');
  writeFileSync(join(core, 'notes.json'), 'old notes');
  mkdirSync(join(core, 'restore'));
  const zip = pendingZip(core);
  const w = await ZipWriter.create(zip);
  await w.addBuffer(MANIFEST, Buffer.from(manifestText({ format: BACKUP_FORMAT, version: '0.7.0', created: Date.now(), instance: null, files: false })));
  await w.addBuffer('core/users.json', Buffer.from('new users'), { compress: false });
  await w.addBuffer('core/notes.json', Buffer.from('new notes, quite a few of them'), { compress: false });
  await w.close();
  const bytes = readFileSync(zip);
  bytes[bytes.indexOf('quite')] = 'Q'.charCodeAt(0);
  writeFileSync(zip, bytes);

  await applyPendingRestore({ core, files, version: '0.7.0' });
  const r = result(core);
  assert.equal(r.ok, false);
  assert.match(r.error ?? '', /damaged/);
  assert.equal(readFileSync(join(core, 'users.json'), 'utf8'), 'old users');
  assert.equal(readFileSync(join(core, 'notes.json'), 'utf8'), 'old notes');
  assert.ok(!readdirSync(core).some((n) => n.startsWith('before-restore-')));
});

test('restore: nothing staged, nothing happens', async () => {
  const { core, files } = setup();
  writeFileSync(join(core, 'users.json'), 'x');
  await applyPendingRestore({ core, files, version: null });
  assert.ok(!existsSync(resultFile(core)));
});
