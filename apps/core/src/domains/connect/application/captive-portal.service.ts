import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { join } from 'node:path';
import { HOST_ROOT, readText } from '../../../platform/host/host';
import { InstanceService } from '../../../platform/instance/instance.service';
import { hotspotName } from '../../../platform/tls/tls.service';
import { InternetService } from '../../system/application/internet.service';
import type { PortalInfo } from '../domain/connect.dto';
import {
  AcceptedClients,
  hostOnly,
  hostPort,
  parsePortalMode,
  portalDecision,
  probeAnswer,
  urlHost,
  WELCOME_PATH,
  type PortalMode,
} from './captive-portal';

/** How long the mode read from the host helper's settings is kept. */
const MODE_TTL_MS = 10_000;

/**
 * The captive portal on the Pi's hotspot (host/hotspot-name, PORTAL= in
 * /etc/outpost-hotspot-name.env): answers the phones' connectivity checks
 * (middleware(), before anything else in main.ts) and keeps which phones
 * went through the welcome page.
 */
@Injectable()
export class CaptivePortalService implements OnModuleInit {
  private readonly log = new Logger('Portal');
  private readonly accepted = new AcceptedClients();
  private current: PortalMode = 'off';
  private readAt = 0;
  private reading?: Promise<void>;

  constructor(
    private readonly internet: InternetService,
    private readonly instance: InstanceService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.refresh();
    if (this.current !== 'off') this.log.log(`Captive portal on the hotspot: ${this.current}`);
  }

  /** The mode now; re-read in the background once it is older than MODE_TTL_MS. */
  mode(): PortalMode {
    if (Date.now() - this.readAt > MODE_TTL_MS) void this.refresh();
    return this.current;
  }

  private refresh(): Promise<void> {
    this.reading ??= readText(join(HOST_ROOT, 'etc/outpost-hotspot-name.env'))
      .then((text) => {
        this.current = parsePortalMode(text);
        this.readAt = Date.now();
      })
      .finally(() => (this.reading = undefined));
    return this.reading;
  }

  private online(): boolean {
    return this.internet.state.state === 'online';
  }

  /**
   * Connectivity checks (a Host that is one of PROBE_HOSTS): "online" or a
   * redirect to the welcome page, see portalDecision. Everything else goes
   * on. A check reaches core only through the host helper (its names point
   * at the Pi), so the redirect names the address it came in on, without a
   * port when the check came to port 80.
   */
  middleware() {
    return (req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      const answer = probeAnswer(hostOnly(req.headers.host), req.path);
      if (!answer) return next();
      const client = clientAddress(req);
      const decision = portalDecision(this.mode(), this.online(), !!client && this.accepted.has(client));
      if (decision === 'pass') return next();
      res.setHeader('Cache-Control', 'no-store');
      if (decision === 'portal') {
        const here = urlHost(req.socket.localAddress);
        if (!here) return next();
        const port = hostPort(req.headers.host);
        res.redirect(302, `http://${here}${port && port !== 80 ? `:${port}` : ''}${WELCOME_PATH}`);
        return;
      }
      for (const [k, v] of Object.entries(answer.headers ?? {})) res.setHeader(k, v);
      res.status(answer.status);
      if (answer.type) res.type(answer.type);
      res.end(answer.status === 204 || req.method === 'HEAD' ? undefined : answer.body);
    };
  }

  /** What the welcome page shows. */
  async info(req: Request): Promise<PortalInfo> {
    const mode = this.mode();
    const name = await hotspotName();
    const port = Number(process.env.PORT) || 8080;
    // with the portal on, the helper sends port 80 of the hotspot to core
    const address = name ? `http://${name}.local${mode !== 'off' || port === 80 ? '' : `:${port}`}` : null;
    const client = clientAddress(req);
    return {
      name: this.instance.name,
      address,
      mode,
      accepted: !!client && this.accepted.has(client),
      online: this.online(),
    };
  }

  /** The phone went through the welcome page: its next check counts as online. */
  async accept(req: Request): Promise<PortalInfo> {
    const client = clientAddress(req);
    if (client) this.accepted.add(client);
    return this.info(req);
  }
}

/** The phone's address (never X-Forwarded-For: anyone can send that). */
function clientAddress(req: Request): string | null {
  const a = req.socket.remoteAddress;
  return a ? a.replace(/^::ffff:/, '') : null;
}
