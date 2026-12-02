import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readGitIndex } from './git-index';

const hasGit = spawnSync('git', ['--version']).status === 0;

for (const version of [2, 3, 4]) {
  test(`git index v${version}: the same files as git ls-files, with modes`, { skip: !hasGit && 'no git here' }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gitidx-'));
    const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
    git('init', '-q');
    mkdirSync(join(dir, 'apps/core/src'), { recursive: true });
    writeFileSync(join(dir, 'README.md'), 'x');
    writeFileSync(join(dir, 'apps/core/src/a-file-with-a-much-longer-name.ts'), 'x');
    writeFileSync(join(dir, 'apps/core/src/b.ts'), 'x');
    writeFileSync(join(dir, 'run.sh'), '#!/bin/sh\n', { mode: 0o755 });
    writeFileSync(join(dir, 'üñíçødé.txt'), 'x');
    symlinkSync('README.md', join(dir, 'link'));
    git('add', '-A');
    git('update-index', `--index-version=${version}`);
    const ours = await readGitIndex(join(dir, '.git/index'));
    const theirs = git('-c', 'core.quotepath=off', 'ls-files', '-s').trim().split('\n').map((l) => {
      const [meta, path] = l.split('\t');
      return { path, mode: parseInt(meta.split(' ')[0], 8) };
    });
    assert.deepEqual(ours, theirs);
    assert.equal(ours.find((e) => e.path === 'run.sh')!.mode, 0o100755);
    assert.equal(ours.find((e) => e.path === 'link')!.mode, 0o120000);
  });
}

test('git index: this repository reads like git ls-files', { skip: !hasGit && 'no git here' }, async () => {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const ours = (await readGitIndex(join(root, '.git/index'))).map((e) => e.path);
  const theirs = execFileSync('git', ['-C', root, '-c', 'core.quotepath=off', 'ls-files'], { encoding: 'utf8' }).trim().split('\n');
  assert.deepEqual(ours, theirs);
});
