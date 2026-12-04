import type { NextFunction, Request, Response } from 'express';
import { AuthService, type SessionUser } from './auth.service';

declare module 'express-serve-static-core' {
  interface Request {
    /** set by authMiddleware when the request is logged in */
    user?: SessionUser;
  }
}

/**
 * Open without a login: what the login and first-run screens need, the
 * captive portal's welcome page (a phone that just joined the hotspot),
 * and core's health check. Everything else under /api/ and /svc/ needs one; the
 * web app's own files (/, /assets/, /ui/) are public so the login screen can
 * load. Socket.IO is checked in AuthIoAdapter.
 */
const PUBLIC_API = new Set(['/api/auth/state', '/api/auth/login', '/api/auth/setup', '/api/auth/logout', '/api/system/status', '/api/sync/pair', '/api/connect/portal', '/api/connect/portal/accept']);

/**
 * Other outposts (domain sync): no session, every route there checks the
 * caller itself (request signature, signed link or loopback token; see
 * domains/sync/api/peer.controller.ts). Never put a route there that
 * doesn't.
 */
const PEER_API = '/api/sync/peer/';

/** A peer route, spelled plainly: no dot segments or encoded slashes that could lead elsewhere. */
function isPeerPath(path: string): boolean {
  return path.startsWith(PEER_API) && !/(^|\/)\.{1,2}(\/|$)|%2e|%2f|%5c|\\/i.test(path);
}
const PROTECTED = /^\/(api|svc)(\/|$)/;

/** Admin only although no module's: the API documentation (it lists every admin endpoint). */
const ADMIN_PATHS = ['/api/docs', '/api/openapi.json'];

/** Open to every account although their module is admin only: the status strip's values. */
const ANY_ACCOUNT = new Set(['/api/system/vitals']);

/**
 * Whether a path belongs to an admin-only screen: /api/<id> and below for
 * every module whose manifest says "admin": true (System, Logs, Settings,
 * Diagnostics, Users). ADMIN_IDS comes from the module registry.
 */
export function adminOnlyPath(path: string, adminIds: readonly string[]): boolean {
  if (PUBLIC_API.has(path) || ANY_ACCOUNT.has(path) || isPeerPath(path)) return false;
  if (ADMIN_PATHS.some((p) => path === p || path.startsWith(`${p}/`) || path.startsWith(`${p}-`))) return true;
  return adminIds.some((id) => path === `/api/${id}` || path.startsWith(`/api/${id}/`));
}

/**
 * The path the rules compare: lower case, without repeated slashes. Routing
 * is case-sensitive too (main.ts), but the rules must never depend on how a
 * request spells a path: "/API/users" or "/api//users" are the same here.
 */
export function rulePath(path: string): string {
  return path.toLowerCase().replace(/\/{2,}/g, '/');
}

/**
 * The one login rule, for HTTP (authMiddleware), the passthrough's
 * WebSocket upgrades and Socket.IO (AuthIoAdapter): 'ok', 'login' (no
 * session where one is needed: 401) or 'admin' (an admin-only path and a
 * user: 403). PATH is the raw request path; it is normalized here.
 * ADMIN_IDS: asked per request, since the manifests load when core starts
 * listening.
 */
export function access(rawPath: string, user: SessionUser | null | undefined, adminIds: readonly string[]): 'ok' | 'login' | 'admin' {
  const path = rulePath(rawPath);
  if (user && user.role !== 'admin' && adminOnlyPath(path, adminIds)) return 'admin';
  if (user || !PROTECTED.test(path) || PUBLIC_API.has(path) || isPeerPath(path)) return 'ok';
  return 'login';
}

/**
 * Headers on every answer: no framing by other sites (clickjacking), no MIME
 * sniffing, no referrer to other sites; the login API is never cached.
 */
function securityHeaders(req: Request, res: Response): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  const path = rulePath(req.path);
  if (path.startsWith('/api/auth/') || path === '/api/users' || path.startsWith('/api/users/')) res.setHeader('Cache-Control', 'no-store');
}

export function authMiddleware(auth: AuthService, adminIds: () => readonly string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    securityHeaders(req, res);
    const path = rulePath(req.path);
    const user = auth.resolve(req.headers.cookie, req.headers.authorization, req.socket.remoteAddress);
    if (user) req.user = user;
    const verdict = access(req.path, user, adminIds());
    if (verdict === 'admin') {
      res.status(403).json({ statusCode: 403, message: 'Only an admin can open this.' });
      return;
    }
    if (verdict === 'ok') return next();
    // a page load of a module's raw file (e.g. an article opened in a new
    // tab): the web app, which shows the login
    if (req.method === 'GET' && (req.headers.accept ?? '').includes('text/html') && path.startsWith('/svc/')) {
      res.redirect(302, '/');
      return;
    }
    res.status(401).json({ statusCode: 401, message: auth.users.needsSetup ? 'Create the admin account first.' : 'Log in first.' });
  };
}
