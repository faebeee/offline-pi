import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Logger } from '@nestjs/common';

/** Paths that are never the web app (API, sockets, design system, passthrough). */
const NOT_WEB = /^\/(api|svc|socket\.io|ui)(\/|$)/;

function webDir(): string | null {
  if (process.env.WEB_DIR) return process.env.WEB_DIR;
  try {
    return join(dirname(require.resolve('@outpost/web/package.json')), 'dist');
  } catch {
    return null;
  }
}

/** The hashes of index.html's inline scripts (the theme boot), for script-src. */
export function inlineScriptHashes(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi)) {
    if (/\ssrc\s*=/i.test(m[1] ?? '')) continue;
    out.push(`'sha256-${createHash('sha256').update(m[2], 'utf8').digest('base64')}'`);
  }
  return out;
}

/**
 * The web app's Content-Security-Policy: its own scripts only (plus the
 * inline theme boot by hash), no plugins, no framing by other sites, and
 * requests to this origin only. HOST (the Host header) adds the WebSocket
 * origin for Socket.IO, which some browsers don't count as 'self'.
 * Inline styles stay allowed: components set style attributes.
 */
export function webCsp(scriptHashes: readonly string[], host: string | undefined): string {
  const ws = host && /^[a-z0-9.\-]+(:\d+)?$|^\[[0-9a-f:.]+\](:\d+)?$/i.test(host) ? ` ws://${host} wss://${host}` : '';
  return [
    "default-src 'self'",
    `script-src 'self' ${scriptHashes.join(' ')}`.trim(),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "media-src 'self' blob:",
    `connect-src 'self'${ws}`,
    // maplibre's worker; a blob: worker in some browsers
    "worker-src 'self' blob:",
    "frame-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ].join('; ');
}

/**
 * Serves the web app (apps/web, @outpost/web) at /: its built files, and
 * index.html for every other page load (client-side routes such as /maps/
 * or /library/read), so deep links and reloads work.
 */
export function serveWeb(app: NestExpressApplication) {
  const dir = webDir();
  const index = dir && join(dir, 'index.html');
  if (!dir || !index || !existsSync(index)) {
    Logger.warn(`web app not built (${dir ?? '@outpost/web not found'}): run npm run build`, 'web');
    return;
  }
  const hashes = inlineScriptHashes(readFileSync(index, 'utf8'));
  app.useStaticAssets(dir, {
    index: false,
    redirect: false,
    maxAge: '1h',
    immutable: false,
    // an HTML file asked for by name (/index.html) gets the policy too
    setHeaders: (res, file) => {
      if (file.endsWith('.html')) res.setHeader('Content-Security-Policy', webCsp(hashes, (res as unknown as Response).req?.headers.host));
      // the service worker and the manifest: a new version is seen at once
      if (/[\\/](sw\.js|manifest\.webmanifest)$/.test(file)) res.setHeader('Cache-Control', 'no-cache');
    },
  });
  app.use((req: Request, res: Response, next: NextFunction) => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || NOT_WEB.test(req.path)) return next();
    if (!(req.headers.accept ?? '').includes('text/html')) return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Content-Security-Policy', webCsp(hashes, req.headers.host));
    res.sendFile(index);
  });
}
