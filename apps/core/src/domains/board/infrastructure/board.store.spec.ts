import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { InstanceService } from '../../../platform/instance/instance.service';
import { HybridClock } from '../../../platform/instance/hlc';

// JsonFile reads DATA_DIR when it is loaded: set it first
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'board-'));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { BoardStore } = require('./board.store') as typeof import('./board.store');

function fakeInstance(id: string, name: string, wall: () => number): InstanceService {
  const clock = new HybridClock(id, wall);
  return { id, name, now: () => clock.now(), receive: (h: string) => clock.receive(h) } as unknown as InstanceService;
}

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';

async function pair() {
  let wallA = 1_000_000;
  let wallB = 1_000_000;
  const a = new BoardStore(fakeInstance(A, 'A', () => wallA));
  const b = new BoardStore(fakeInstance(B, 'B', () => wallB));
  // in memory only: no load, saves go to the temp dir
  return { a, b, tick: (ms = 10) => ((wallA += ms), (wallB += ms)) };
}

async function pull(from: InstanceType<typeof BoardStore>, to: InstanceType<typeof BoardStore>, since = 0) {
  let cursor = since;
  for (;;) {
    const c = from.changes(cursor, null, 2);
    await to.applyRemote(c.posts, c.tombstones);
    cursor = c.next;
    if (!c.more) return cursor;
  }
}

test('posts travel, keep their origin, and pinning stays local', async () => {
  const { a, b } = await pair();
  const p = await a.create({ kind: 'notice', title: 'Water at the school' });
  await a.update(p.id, { pinned: true });
  await a.create({ kind: 'need', title: 'Batteries' });
  await a.create({ kind: 'offer', title: 'Tent' });
  await pull(a, b);
  const got = b.list();
  assert.equal(got.length, 3);
  assert.ok(got.every((x) => x.origin?.name === 'A' && !x.pinned));
  assert.ok(a.list().every((x) => x.origin === null));
});

test('the later change wins, both ways, and echoes change nothing', async () => {
  const { a, b, tick } = await pair();
  const p = await a.create({ kind: 'need', title: 'Batteries' });
  const ca = await pull(a, b);
  tick();
  const onB = b.list()[0];
  await b.update(onB.id, { done: true });
  tick();
  const cb = await pull(b, a);
  assert.equal(a.list()[0].done, true);
  // A gets its own changes back from B: no-op
  const before = a.seq;
  await pull(b, a, cb - 1);
  assert.equal(a.seq, before);
  tick();
  await a.update(p.id, { title: 'AA batteries' });
  await pull(a, b, ca);
  assert.equal(b.list()[0].title, 'AA batteries');
  assert.equal(b.list()[0].done, true);
});

test('a deletion travels and is not brought back', async () => {
  const { a, b, tick } = await pair();
  const p = await a.create({ kind: 'notice', title: 'Old' });
  await pull(a, b);
  tick();
  await a.remove(p.id);
  await pull(a, b);
  assert.equal(b.list().length, 0);
  // B still had the post's old version queued: it must not come back
  await a.applyRemote([{ kind: 'notice', title: 'Old', body: '', author: null, done: false, createdAt: 1, updatedAt: 1, uid: (await (async () => b.changes(0, null).tombstones[0].uid)()), origin: A, originName: 'A', hlc: '0000000999999-0000-' + A }], []);
  assert.equal(a.list().length, 0);
});

test('kind filter and bad input', async () => {
  const { a, b } = await pair();
  await a.create({ kind: 'notice', title: 'n' });
  await a.create({ kind: 'checkin', title: 'c' });
  const c = a.changes(0, ['notice']);
  assert.equal(c.posts.length, 1);
  const r = await b.applyRemote([...c.posts, { kind: 'evil', title: 'x' }, null], [{ uid: 'no' }]);
  assert.deepEqual(r, { added: 1, updated: 0, deleted: 0, skipped: 3 });
});
