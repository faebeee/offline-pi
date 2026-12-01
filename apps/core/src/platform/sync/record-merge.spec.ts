import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ByteBudget } from '../storage/byte-budget';
import { pruneTombstones, remoteDeletedAt } from './record-merge';

test('remoteDeletedAt: never in the future, junk is now', () => {
  assert.equal(remoteDeletedAt(100, 1000), 100);
  assert.equal(remoteDeletedAt(99_999_999_999, 1000), 1000);
  assert.equal(remoteDeletedAt('x', 1000), 1000);
  assert.equal(remoteDeletedAt(-5, 1000), 1000);
});

test('pruneTombstones: drops old ones and keeps at most MAX, the newest', () => {
  const now = 1_000_000_000;
  const tombs = [
    { uid: 'old', deletedAt: now - 400 * 86_400 },
    ...Array.from({ length: 10 }, (_, i) => ({ uid: `t${i}`, deletedAt: now - i })),
  ];
  const kept = pruneTombstones(tombs, now, 4);
  assert.deepEqual(kept.map((t) => t.uid), ['t0', 't1', 't2', 't3']);
  assert.equal(pruneTombstones(tombs, now).length, 10);
});

test('ByteBudget: growth only within the limit, shrinking always', () => {
  const b = new ByteBudget(100);
  assert.ok(b.fits('a', 60));
  b.set('a', 60);
  assert.ok(!b.fits('b', 50));
  assert.ok(b.fits('b', 40));
  assert.ok(b.fits('a', 90));
  b.set('b', 40);
  assert.ok(!b.fits('a', 61));
  assert.ok(b.fits('a', 10));
  b.delete('a');
  assert.equal(b.total, 40);
});
