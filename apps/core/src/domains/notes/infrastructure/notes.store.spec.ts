import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { SessionUser } from '../../../platform/auth/auth.service';
import { HybridClock } from '../../../platform/instance/hlc';
import type { InstanceService } from '../../../platform/instance/instance.service';
import { cleanDoc } from './note-doc';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'notes-'));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { NotesStore } = require('./notes.store') as typeof import('./notes.store');

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const admin: SessionUser = { id: 'u1', username: 'admin', role: 'admin' };
const user: SessionUser = { id: 'u2', username: 'kim', role: 'user' };
const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

function store(id: string, name: string) {
  const clock = new HybridClock(id, () => Date.now());
  return new NotesStore({ id, name, now: () => clock.now(), receive: (h: string) => clock.receive(h) } as unknown as InstanceService);
}
async function pull(from: InstanceType<typeof NotesStore>, to: InstanceType<typeof NotesStore>, since = 0) {
  for (;;) {
    const c = from.changes(since, 2);
    await to.applyRemote(c.notes, c.tombstones);
    since = c.next;
    if (!c.more) return since;
  }
}

test('checklists keep their items and only a true or false tick', () => {
  const item = (checked: unknown, text: string) => ({ type: 'taskItem', attrs: { checked, onclick: 'x' }, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
  const d = cleanDoc({ type: 'doc', content: [{ type: 'taskList', attrs: { x: 1 }, content: [item(true, 'water'), item('yes', 'fuel'), item(undefined, 'map')] }] });
  assert.deepEqual(d, {
    type: 'doc',
    content: [
      {
        type: 'taskList',
        content: [
          { type: 'taskItem', attrs: { checked: true }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'water' }] }] },
          { type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'fuel' }] }] },
          { type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'map' }] }] },
        ],
      },
    ],
  });
});

test('the document is reduced to what the editor knows', () => {
  const d = cleanDoc({
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 2, onclick: 'x' }, content: [{ type: 'text', text: 'Hi', marks: [{ type: 'bold' }, { type: 'evil' }] }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'link', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }, { type: 'link', attrs: { href: 'https://x.org', target: '_blank' } }] }] },
      { type: 'iframe', attrs: { src: 'x' } },
    ],
  });
  assert.deepEqual(d, {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Hi', marks: [{ type: 'bold' }] }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'link', marks: [{ type: 'link', attrs: { href: 'https://x.org' } }] }] },
    ],
  });
  assert.equal(cleanDoc({ type: 'p' }), null);
  assert.equal(cleanDoc({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x'.repeat(300_000) }] }] }), null);
});

test('nesting: children inherit sharing, no cycles, delete takes the subtree', async () => {
  const a = store(A, 'A');
  const top = await a.create({ title: 'Plans', sync: true }, admin);
  const child = await a.create({ title: 'Route', parentId: top.id }, user);
  const grand = await a.create({ title: 'Stops', parentId: child.id }, user);
  assert.equal(child.sync, true);
  await assert.rejects(a.update(top.id, { parentId: grand.id }, admin), /into itself/);
  await assert.rejects(a.remove(top.id, user), /Only an admin/);
  await a.remove(child.id, user);
  assert.deepEqual(a.list().map((n) => n.title), ['Plans']);
});

test('only shared notes travel, both ways, and a note with sharing off takes nothing', async () => {
  const a = store(A, 'A');
  const b = store(B, 'B');
  const shared = await a.create({ title: 'Shared', content: doc('v1'), sync: true }, admin);
  await a.create({ title: 'Private', content: doc('secret') }, admin);
  const ca = await pull(a, b);
  assert.deepEqual(b.list().map((n) => n.title), ['Shared']);
  assert.equal(b.list()[0].origin?.name, 'A');
  await b.update(shared.id, { content: doc('v2 from B') }, admin);
  await pull(b, a);
  assert.equal(a.get(shared.id, admin).excerpt, 'v2 from B');
  // sharing switched off on A: B's next change doesn't come in
  await a.update(shared.id, { sync: false }, admin);
  await b.update(shared.id, { title: 'Renamed on B' }, admin);
  await pull(b, a);
  assert.equal(a.get(shared.id, admin).title, 'Shared');
  // and A's changes no longer go out
  const c = a.changes(ca, 100);
  assert.equal(c.notes.length, 0);
});

test('deleting a shared note travels; a child whose parent is missing shows at the top', async () => {
  const a = store(A, 'A');
  const b = store(B, 'B');
  const top = await a.create({ title: 'Top', sync: true }, admin);
  await a.create({ title: 'Child', parentId: top.id }, admin);
  const cursor = await pull(a, b);
  assert.equal(b.list().find((n) => n.title === 'Child')?.parentId, top.id);
  await a.remove(top.id, admin);
  await pull(a, b, cursor);
  assert.equal(b.list().length, 0);
  // a bundle with only the child: no parent here, shown at the top
  const c = store(B, 'C');
  await c.applyRemote([{ id: '00000000-0000-4000-8000-0000000000cc', parentId: top.id, title: 'Orphan', content: doc('x'), createdAt: 1, updatedAt: 1, origin: A, originName: 'A', hlc: `${String(Date.now()).padStart(13, '0')}-0000-${A}` }], []);
  assert.equal(c.list()[0].parentId, null);
});

test('a user deletes only what they wrote: moving others\' notes under one\'s own does not let them delete those', async () => {
  const s = store(A, 'A');
  const sam: SessionUser = { id: 'u3', username: 'sam', role: 'user' };
  const mine = await s.create({ title: 'Mine' }, sam);
  const theirs = await s.create({ title: 'Theirs' }, user);
  // moving stays open (organising the tree), deleting the subtree does not
  await s.update(theirs.id, { parentId: mine.id }, sam);
  assert.equal(s.get(mine.id, sam).canDelete, false);
  await assert.rejects(s.remove(mine.id, sam), /contains notes by others/);
  assert.equal(s.list().length, 2);
  // the writer of the inner note, or an admin, can
  await assert.rejects(s.remove(mine.id, user), /Only an admin or whoever wrote it/);
  assert.equal(await s.remove(mine.id, admin), 2);
});

test('only whoever wrote a note or an admin changes its sharing; anyone edits the text', async () => {
  const s = store(A, 'A');
  const sam: SessionUser = { id: 'u3', username: 'sam', role: 'user' };
  const n = await s.create({ title: 'Private' }, user);
  assert.equal(s.get(n.id, sam).canShare, false);
  await assert.rejects(s.update(n.id, { sync: true }, sam), /change who this note is shared with/);
  assert.equal(s.get(n.id, sam).sync, false);
  // sending the unchanged value along with an edit is fine
  assert.equal((await s.update(n.id, { title: 'Edited', sync: false }, sam)).title, 'Edited');
  assert.equal((await s.update(n.id, { sync: true }, user)).sync, true);
  assert.equal((await s.update(n.id, { sync: false }, admin)).sync, false);
});

test('notes: all together stay within NOTES_MAX_MB', async () => {
  process.env.NOTES_MAX_MB = '1';
  const s = store(A, 'alpha');
  delete process.env.NOTES_MAX_MB;
  const big = doc('x'.repeat(150_000));
  const made = [];
  for (let i = 0; i < 3; i++) made.push(await s.create({ title: `n${i}`, content: big }, admin));
  await assert.rejects(s.create({ title: 'one more', content: big }, admin), /notes are full/);
  // shrinking is always allowed, and makes room
  await s.update(made[0].id, { content: doc('short') }, admin);
  await s.create({ title: 'fits now', content: big }, admin);
  // another outpost's notes are skipped once full, not refused as a whole
  const other = store(B, 'bravo');
  await other.create({ title: 'remote', content: big, sync: true }, admin);
  const c = other.changes(0);
  const r = await s.applyRemote(c.notes, c.tombstones);
  assert.equal(r.skipped, 1);
});
