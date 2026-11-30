import { CanActivate, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { assertAdmin, assertCsrf } from './control-guard';

const NO_CSRF = 'outpost:no-csrf';
const ADMIN_ONLY = 'outpost:admin-only';

/**
 * The routes of this handler or controller are called by other programs,
 * not the web app, and check the caller themselves (other outposts' signed
 * requests, domain sync): no X-Pi-Monitor header. Never put it on a route
 * a browser session can reach.
 */
export const NoCsrf = () => SetMetadata(NO_CSRF, true);

/** Admins only (403 for users), reads included; a change also needs the CSRF header. */
export const AdminOnly = () => SetMetadata(ADMIN_ONLY, true);

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Core's checks on by default (a global guard, platform.module.ts), so a
 * route that forgets them is still safe:
 * - every state-changing call (not GET/HEAD/OPTIONS) needs the CSRF header
 *   X-Pi-Monitor: 1, unless marked @NoCsrf();
 * - @AdminOnly() on a handler or controller makes it admins only.
 * The login itself is authMiddleware's (it runs before). Calls of
 * assertCsrf/assertControl in handlers stay valid (and needed where the
 * rule depends on the request, e.g. a field that deletes).
 */
@Injectable()
export class SecurityGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    // Socket.IO gateways are checked in AuthIoAdapter
    if (ctx.getType() !== 'http') return true;
    const req = ctx.switchToHttp().getRequest<Request>();
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (!SAFE.has(req.method) && !this.reflector.getAllAndOverride<boolean>(NO_CSRF, targets)) {
      const h = req.headers['x-pi-monitor'];
      assertCsrf(Array.isArray(h) ? h[0] : h);
    }
    if (this.reflector.getAllAndOverride<boolean>(ADMIN_ONLY, targets)) assertAdmin(req.user);
    return true;
  }
}
