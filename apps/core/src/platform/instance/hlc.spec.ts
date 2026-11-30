import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareHlc, formatHlc, HybridClock, hlcFromSeconds, MAX_REMOTE_AHEAD_MS, parseHlc, plausibleHlc } from './hlc';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';

test('now() is strictly increasing, also within one millisecond', () => {
  const clock = new HybridClock(A, () => 1000);
  const a = clock.now();
  const b = clock.now();
  assert.ok(compareHlc(a, b) < 0);
  assert.deepEqual(parseHlc(b), { ms: 1000, counter: 1, node: A });
});

test('a wall clock that goes back does not reorder', () => {
  let wall = 5000;
  const clock = new HybridClock(A, () => wall);
  const a = clock.now();
  wall = 1000;
  assert.ok(compareHlc(a, clock.now()) < 0);
});

test('receive() moves the clock past a remote change', () => {
  const clock = new HybridClock(A, () => 1000);
  const remote = formatHlc(9000, 3, B);
  clock.receive(remote);
  assert.ok(compareHlc(remote, clock.now()) < 0);
});

test('receive() caps a remote clock far in the future at one day', () => {
  const clock = new HybridClock(A, () => 1000);
  clock.receive(formatHlc(1000 + 10 * 86_400_000, 0, B));
  assert.ok(parseHlc(clock.now())!.ms <= 1000 + 86_400_000);
});

test('plausibleHlc() refuses malformed HLCs and ones too far in the future', () => {
  const wall = 1_700_000_000_000;
  assert.ok(plausibleHlc(formatHlc(wall, 0, B), wall));
  assert.ok(plausibleHlc(formatHlc(wall + MAX_REMOTE_AHEAD_MS, 0, B), wall));
  assert.ok(!plausibleHlc(formatHlc(wall + MAX_REMOTE_AHEAD_MS + 1, 0, B), wall));
  assert.ok(!plausibleHlc('9999999999999-0000-' + B, wall));
  assert.ok(!plausibleHlc('not-an-hlc', wall));
  assert.ok(!plausibleHlc(42, wall));
});

test('string order is time, then counter, then instance', () => {
  assert.ok(compareHlc(formatHlc(1, 5, B), formatHlc(2, 0, A)) < 0);
  assert.ok(compareHlc(formatHlc(2, 0, A), formatHlc(2, 1, A)) < 0);
  assert.ok(compareHlc(formatHlc(2, 1, A), formatHlc(2, 1, B)) < 0);
  assert.equal(hlcFromSeconds(3, A), formatHlc(3000, 0, A));
});
