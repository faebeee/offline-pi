import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Controller, Get, HttpException, Post, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { SessionUser } from '../auth/auth.service';
import { AdminOnly, NoCsrf, SecurityGuard } from './security.guard';

@Controller('x')
class Plain {
  @Get() read() {}
  @Post() change() {}
  @AdminOnly() @Get('admin') adminRead() {}
  @AdminOnly() @Post('admin') adminChange() {}
}

@NoCsrf()
@Controller('peer')
class Peer {
  @Post() change() {}
}

const admin: SessionUser = { id: 'u1', username: 'admin', role: 'admin' };
const user: SessionUser = { id: 'u2', username: 'kim', role: 'user' };

function ctx(cls: object, handler: (...a: unknown[]) => unknown, method: string, headers: Record<string, string> = {}, who?: SessionUser): ExecutionContext {
  const req = { method, headers, user: who };
  return {
    getType: () => 'http',
    getHandler: () => handler,
    getClass: () => cls,
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

const status = (fn: () => unknown): number => {
  try {
    fn();
    return 200;
  } catch (err) {
    return (err as HttpException).getStatus();
  }
};

test('every change needs the CSRF header unless the controller is @NoCsrf; reads never do', () => {
  const g = new SecurityGuard(new Reflector());
  const p = Plain.prototype;
  assert.equal(status(() => g.canActivate(ctx(Plain, p.read, 'GET', {}, user))), 200);
  assert.equal(status(() => g.canActivate(ctx(Plain, p.change, 'POST', {}, user))), 400);
  assert.equal(status(() => g.canActivate(ctx(Plain, p.change, 'DELETE', { 'x-pi-monitor': '0' }, user))), 400);
  assert.equal(status(() => g.canActivate(ctx(Plain, p.change, 'POST', { 'x-pi-monitor': '1' }, user))), 200);
  assert.equal(status(() => g.canActivate(ctx(Peer, Peer.prototype.change, 'POST'))), 200);
});

test('@AdminOnly refuses users and anonymous callers, reads included', () => {
  const g = new SecurityGuard(new Reflector());
  const p = Plain.prototype;
  assert.equal(status(() => g.canActivate(ctx(Plain, p.adminRead, 'GET', {}, user))), 403);
  assert.equal(status(() => g.canActivate(ctx(Plain, p.adminRead, 'GET'))), 401);
  assert.equal(status(() => g.canActivate(ctx(Plain, p.adminRead, 'GET', {}, admin))), 200);
  assert.equal(status(() => g.canActivate(ctx(Plain, p.adminChange, 'POST', {}, admin))), 400);
  assert.equal(status(() => g.canActivate(ctx(Plain, p.adminChange, 'POST', { 'x-pi-monitor': '1' }, admin))), 200);
});
