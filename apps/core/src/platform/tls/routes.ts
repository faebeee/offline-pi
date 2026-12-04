import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { isLocalPeer } from '../auth/auth.service';
import type { TlsService } from './tls.service';

/** The certificate authority to install on a phone: GET /outpost-ca.crt. */
export const CA_PATH = '/outpost-ca.crt';

/**
 * GET /outpost-ca.crt: this outpost's certificate authority (public, like
 * any certificate: it holds no secret). Served as
 * application/x-x509-ca-cert, which phones offer to install. 404 with
 * HTTPS off.
 */
export function serveCaCert(app: NestExpressApplication, tls: TlsService): void {
  app.getHttpAdapter().getInstance().get(CA_PATH, (_req: Request, res: Response) => {
    const pem = tls.caPem();
    if (!pem) {
      res.status(404).type('text/plain').send('HTTPS is off on this outpost (TLS=false).');
      return;
    }
    res.setHeader('Content-Type', 'application/x-x509-ca-cert');
    res.setHeader('Content-Disposition', 'attachment; filename="outpost-ca.crt"');
    res.setHeader('Cache-Control', 'no-store');
    res.send(pem);
  });
}

/**
 * TLS_REDIRECT=true: a page load over plain HTTP (a browser asking for
 * HTML) goes to the same address over HTTPS. API calls, scripts on the Pi
 * (loopback), other outposts (/api/sync/peer/), the CA download and the
 * captive portal's welcome page stay on HTTP, so nothing that isn't a browser breaks.
 */
export function httpsRedirect(tls: TlsService) {
  const on = process.env.TLS_REDIRECT === 'true';
  return (req: Request, res: Response, next: NextFunction) => {
    if (!on || req.secure || !tls.cert() || (req.method !== 'GET' && req.method !== 'HEAD')) return next();
    // the captive portal's welcome page stays on HTTP: the phone's portal
    // sheet doesn't trust this outpost's certificate
    if (req.path === CA_PATH || req.path === '/welcome' || req.path.startsWith('/api/') || req.path.startsWith('/socket.io') || isLocalPeer(req.socket.remoteAddress)) return next();
    if (!req.accepts('html') || !/text\/html/.test(req.headers.accept ?? '')) return next();
    const host = req.headers.host ?? '';
    if (!/^[a-z0-9.\-]+(:\d+)?$|^\[[0-9a-f:.]+\](:\d+)?$/i.test(host)) return next();
    res.redirect(302, `https://${host}${req.originalUrl}`);
  };
}
