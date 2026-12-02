import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const ok = spawnSync('git', ['--version']).status === 0 && spawnSync('unzip', ['-v']).status === 0;

// a checkout like a process-mode install, with what must stay out
const repo = mkdtempSync(join(tmpdir(), 'pkg-repo-'));
const data = mkdtempSync(join(tmpdir(), 'pkg-core-'));
process.env.DATA_DIR = data;
process.env.OUTPOST_DIR = repo;
process.env.HOST_ROOT = '/';
process.env.OUTPOST_RUNTIME = 'processes';
process.env.MAPS_ASSETS_PATH = join(repo, 'maps-assets-dir');

test('install package: tracked files, .git without credentials, the runtime; never .env, data or logs', { skip: !ok && 'needs git and unzip' }, async () => {
  const git = (...a: string[]) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
  git('init', '-q');
  git('config', 'user.email', 'x@y');
  git('config', 'user.name', 'x');
  git('remote', 'add', 'origin', 'https://someone:ghp_secret@github.com/x/outpost.git');
  mkdirSync(join(repo, 'apps/core/dist'), { recursive: true });
  mkdirSync(join(repo, 'lib'), { recursive: true });
  writeFileSync(join(repo, 'install.sh'), '#!/bin/sh\necho install\n', { mode: 0o755 });
  writeFileSync(join(repo, 'lib/run.sh'), 'x');
  writeFileSync(join(repo, '.env.example'), 'PORT=8080\n');
  writeFileSync(join(repo, '.gitignore'), '.env\ndata/\nnode_modules/\ndist/\n.runtime/\n');
  git('add', '-A');
  git('commit', '-qm', 'init');
  writeFileSync(join(repo, 'lib/run.sh'), 'changed locally');
  writeFileSync(join(repo, 'untracked.txt'), 'not in a clone');
  writeFileSync(join(repo, '.env'), 'SECRET=1\n');
  mkdirSync(join(repo, 'data/core'), { recursive: true });
  writeFileSync(join(repo, 'data/core/users.json'), '{}');
  writeFileSync(join(repo, 'apps/core/dist/main.js'), 'built');
  mkdirSync(join(repo, 'node_modules/.cache'), { recursive: true });
  writeFileSync(join(repo, 'node_modules/.cache/x'), 'cache');
  mkdirSync(join(repo, 'node_modules/@outpost'), { recursive: true });
  symlinkSync('../../apps/core', join(repo, 'node_modules/@outpost/core'));
  mkdirSync(join(repo, '.runtime/node/bin'), { recursive: true });
  mkdirSync(join(repo, '.runtime/bin'), { recursive: true });
  writeFileSync(join(repo, '.runtime/node/bin/node'), 'node', { mode: 0o755 });
  writeFileSync(join(repo, '.runtime/bin/pmtiles'), 'pm', { mode: 0o755 });
  writeFileSync(join(repo, '.runtime/build.stamp'), 'abc123\n');
  writeFileSync(join(repo, '.runtime/core.log'), 'log');
  mkdirSync(join(repo, 'maps-assets-dir/fonts'), { recursive: true });
  writeFileSync(join(repo, 'maps-assets-dir/fonts/a.pbf'), 'font');

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { PackageService } = require('./package.service') as typeof import('./package.service');
  const records: string[] = [];
  const svc = new PackageService(
    { containerImage: async () => null } as never,
    { record: (_s: unknown, a: string) => records.push(a) } as never,
    { isInstalled: (id: string) => id === 'maps' } as never,
  );
  await svc.onModuleInit();
  assert.equal((await svc.status()).runtime, 'processes');
  await svc.start(null);
  await assert.rejects(svc.start(null), /being made/);
  for (let i = 0; i < 200 && (await svc.status()).state === 'building'; i++) await new Promise((r) => setTimeout(r, 50));
  const st = await svc.status();
  assert.equal(st.state, 'ready', st.error ?? '');
  assert.equal(st.mapAssets, true);
  assert.deepEqual(records, ['system.package']);

  const zip = svc.file().path;
  const list = execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' }).trim().split('\n');
  for (const want of ['install.sh', 'lib/run.sh', '.env.example', '.gitignore', '.git/config', '.git/HEAD', 'apps/core/dist/main.js', 'node_modules/@outpost/core', '.runtime/node/bin/node', '.runtime/bin/pmtiles', '.runtime/build.stamp', 'offline/maps-assets/fonts/a.pbf', '.outpost-package', 'INSTALL-OFFLINE.txt']) {
    assert.ok(list.includes(want), `missing ${want}`);
  }
  for (const never of ['.env', 'untracked.txt', 'data/core/users.json', '.runtime/core.log', 'node_modules/.cache/x']) {
    assert.ok(!list.includes(never), `must not contain ${never}`);
  }
  const out = mkdtempSync(join(tmpdir(), 'pkg-out-'));
  execFileSync('unzip', ['-q', zip, '-d', out]);
  assert.equal(readFileSync(join(out, 'lib/run.sh'), 'utf8'), 'changed locally');
  const config = readFileSync(join(out, '.git/config'), 'utf8');
  assert.ok(config.includes('https://github.com/x/outpost.git') && !config.includes('ghp_secret'));
  assert.match(readFileSync(join(out, '.outpost-package'), 'utf8'), /RUNTIME=processes[\s\S]*BUILD_STAMP=abc123/);
  // the unpacked folder is a working checkout: same files, the local change shows
  assert.match(execFileSync('git', ['-C', out, 'status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8' }), /lib\/run\.sh/);

  await svc.remove();
  assert.equal((await svc.status()).state, 'none');
});
