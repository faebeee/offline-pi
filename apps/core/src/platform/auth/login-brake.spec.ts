import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FREE_TRIES, LoginBrake } from './login-brake';

test('the brake allows FREE_TRIES attempts, then makes the address wait longer each time', () => {
  let now = 1000;
  const b = new LoginBrake(() => now);
  for (let i = 0; i < FREE_TRIES; i++) b.attempt('10.0.0.5');
  assert.throws(() => b.attempt('10.0.0.5'), /Try again in 30 seconds/);
  // another address is not affected
  b.attempt('10.0.0.6');
  now += 31;
  b.attempt('10.0.0.5');
  assert.throws(() => b.attempt('10.0.0.5'), /Try again in 60 seconds/);
  now += 3600;
  b.success('10.0.0.5');
  for (let i = 0; i < FREE_TRIES - 1; i++) b.attempt('10.0.0.5');
});
