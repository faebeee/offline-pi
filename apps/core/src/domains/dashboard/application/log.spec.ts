import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BoardPost } from '../../board/domain/board.dto';
import { buildLog, type LogInput } from './log';

const none: LogInput = { board: null, missions: null, notes: null, supplies: null, places: null, power: null, activity: null };

const post = (id: number, f: Partial<BoardPost>): BoardPost =>
  ({ id, kind: 'need', title: `Post ${id}`, body: '', author: null, createdBy: 'anna', canEdit: false, pinned: false, done: false, createdAt: 1000, updatedAt: 1000, origin: null, ...f }) as BoardPost;

test('log: a record gives its creation, and its latest change only when it came later', () => {
  const log = buildLog({ ...none, board: [post(1, {}), post(2, { createdAt: 2000, updatedAt: 2030 }), post(3, { createdAt: 3000, updatedAt: 5000, done: true })] });
  assert.deepEqual(
    log.map((e) => [e.id, e.kind, e.at]),
    [
      ['post:3:u', 'board.done', 5000],
      ['post:3:c', 'board.posted', 3000],
      ['post:2:c', 'board.posted', 2000],
      ['post:1:c', 'board.posted', 1000],
    ],
  );
  assert.equal(log[1]?.by, 'anna');
  assert.equal(log[1]?.link, '/board?post=3');
  assert.equal(log[0]?.tone, 'ok');
});

test('log: missions carry their status, places their ISO times, power events in seconds', () => {
  const log = buildLog({
    ...none,
    missions: [{ id: 'm', title: 'Run', status: 'active', createdAt: 100, updatedAt: 900, by: 'ben' }],
    places: [{ id: 'p', name: 'Well', emoji: '', lat: 0, lon: 0, createdAt: new Date(500_000).toISOString(), updatedAt: new Date(500_000).toISOString() }],
    power: [{ t: 700_000, kind: 'under-voltage', active: true }],
  });
  assert.deepEqual(
    log.map((e) => [e.kind, e.at, e.detail, e.tone]),
    [
      ['mission.status', 900, 'active', 'cau'],
      ['power', 700, 'under-voltage:on', 'crit'],
      ['place.added', 500, null, 'info'],
      ['mission.created', 100, null, 'info'],
    ],
  );
});

test('log: the activity log without logins and logouts, failed logins stand out; at most MAX lines', () => {
  const entry = (seq: number, action: string) => ({ seq, at: seq * 1000, actor: { id: 'a', name: 'admin' }, action, target: 'x', ip: null, count: 1 });
  const log = buildLog({ ...none, activity: [entry(1, 'auth.login'), entry(2, 'files.delete'), entry(3, 'auth.login-failed'), entry(4, 'auth.logout')] });
  assert.deepEqual(
    log.map((e) => [e.detail, e.tone]),
    [
      ['auth.login-failed', 'cau'],
      ['files.delete', 'info'],
    ],
  );
  const many = buildLog({ ...none, board: Array.from({ length: 50 }, (_, i) => post(i + 1, { createdAt: i, updatedAt: i })) }, 10);
  assert.equal(many.length, 10);
  assert.equal(many[0]?.id, 'post:50:c');
});

test('log: with a journal, records tell only what came before it began; the journal the rest', () => {
  const j = (seq: number, at: number, kind: string, f: Partial<import('../../../platform/journal/journal.store').JournalEntry> = {}) => ({
    seq, at, kind, title: `T${seq}`, by: { id: 'u', name: 'anna' }, detail: null, ref: null, link: null, tone: 'info' as const, count: 1, ...f,
  });
  const log = buildLog({
    ...none,
    board: [post(1, { createdAt: 1000, updatedAt: 1000 }), post(2, { createdAt: 3000, updatedAt: 3000 })],
    places: null,
    activity: [{ seq: 1, at: 4_000_000, actor: { id: 'a', name: 'admin' }, action: 'board.delete', target: 'x', ip: null, count: 1 }],
    journal: {
      since: 2000,
      entries: [
        j(3, 4000, 'board.deleted'),
        j(2, 3000, 'board.posted', { detail: 'need', count: 1 }),
        j(1, 2500, 'place.added'),
      ],
    },
  });
  assert.deepEqual(
    log.map((e) => [e.id, e.kind, e.by]),
    [
      ['journal:3', 'board.deleted', 'anna'],
      ['journal:2', 'board.posted', 'anna'],
      ['post:1:c', 'board.posted', 'anna'],
    ],
  );
});
