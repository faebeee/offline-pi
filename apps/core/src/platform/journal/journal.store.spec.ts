import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'journal-'));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { JournalStore, COALESCE_S, MAX_JOURNAL } = require('./journal.store') as typeof import('./journal.store');

const anna = { user: { id: 'u2', username: 'anna', role: 'user' as const } };
const ben = { user: { id: 'u3', username: 'ben', role: 'user' as const } };

test('journal: who did what, newest first; the same change by the same person just now counts up', async () => {
  const s = new JournalStore();
  await s.onModuleInit();
  const t = 1_800_000_000_000;
  s.record(anna, { kind: 'note.updated', title: 'Plan', ref: 'note:1' }, undefined, t);
  s.record(anna, { kind: 'note.updated', title: 'Plan B', ref: 'note:1' }, undefined, t + 60_000);
  s.record(ben, { kind: 'note.updated', title: 'Plan B', ref: 'note:1' }, undefined, t + 120_000);
  s.record(ben, { kind: 'note.updated', title: 'Plan B', ref: 'note:1' }, undefined, t + 120_000 + (COALESCE_S + 1) * 1000);
  s.record(null, { kind: 'sync.received', title: 'Hill', detail: 'board:1:0:0' }, { id: 'outpost:x', name: 'Hill' }, t + 200_000_000);
  const list = s.list();
  assert.deepEqual(
    list.map((e) => [e.kind, e.by?.name ?? null, e.title, e.count]),
    [
      ['sync.received', 'Hill', 'Hill', 1],
      ['note.updated', 'ben', 'Plan B', 1],
      ['note.updated', 'ben', 'Plan B', 1],
      ['note.updated', 'anna', 'Plan B', 2],
    ],
  );
  assert.ok(s.since > 0);
  await s.onModuleDestroy();
  const saved = JSON.parse(readFileSync(join(process.env.DATA_DIR!, 'journal.json'), 'utf8')) as { since: number; entries: unknown[] };
  assert.equal(saved.entries.length, 4);
  assert.equal(saved.since, s.since);
});

test('journal: at most MAX_JOURNAL entries, the oldest go; texts are cut', async () => {
  const s = new JournalStore();
  await s.onModuleInit();
  const now = Date.now();
  for (let i = 0; i < MAX_JOURNAL + 10; i++) s.record(anna, { kind: 'board.posted', title: 'x'.repeat(500) }, undefined, now);
  assert.equal(s.list(MAX_JOURNAL + 100).length, MAX_JOURNAL);
  assert.equal(s.list(1)[0]?.title.length, 200);
  await s.onModuleDestroy();
});
