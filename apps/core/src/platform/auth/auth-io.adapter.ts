import type { INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import type { Namespace, Server, ServerOptions, Socket } from 'socket.io';
import { access } from './auth.middleware';
import { AuthService } from './auth.service';

/**
 * Socket.IO behind the login: every namespace (/system, /maps, /logs)
 * refuses a connection without a valid session cookie, and the namespace of
 * an admin-only module (/<id> for "admin": true: /system, /logs) one that
 * is not an admin's. The main namespace "/" too, although no gateway uses
 * it: 'new_namespace' does not fire for it, so it gets the check directly.
 * The rule is authMiddleware's (access()), namespace /<id> as /api/<id>.
 */
export class AuthIoAdapter extends IoAdapter {
  constructor(
    app: INestApplicationContext,
    private readonly auth: AuthService,
    private readonly adminIds: () => readonly string[],
  ) {
    super(app);
  }

  createIOServer(port: number, options?: ServerOptions): Server {
    const server = super.createIOServer(port, options) as Server;
    const check = (nsp: Namespace) => (socket: Socket, next: (err?: Error) => void) => {
      const h = socket.handshake.headers;
      const user = this.auth.resolve(h.cookie, h.authorization, socket.conn.remoteAddress);
      // every namespace needs a login, whatever the HTTP rule says about its path
      if (!user) return next(new Error('Log in first.'));
      if (access(`/api${nsp.name}`, user, this.adminIds()) !== 'ok') return next(new Error('Only an admin can open this.'));
      // the account, for gateways that answer per user (Assistant: what this account may open)
      socket.data.user = user;
      next();
    };
    server.use(check(server.of('/')));
    server.on('new_namespace', (nsp: Namespace) => nsp.use(check(nsp)));
    return server;
  }
}
