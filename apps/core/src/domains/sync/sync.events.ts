import { OnGatewayConnection, OnGatewayInit, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import { registerEventModels } from '../../platform/openapi/openapi';
import { socketOptions } from '../../platform/realtime/socket-options';
import { RunService } from './application/run.service';
import { RunState } from './domain/sync.dto';

registerEventModels(RunState);

/**
 * Socket.IO namespace /sync (admins only, like the screen): `run` with
 * the RunState on every change of the running sync, and to every new client
 * the current or last one.
 */
@WebSocketGateway(socketOptions('/sync'))
export class SyncEvents implements OnGatewayInit, OnGatewayConnection {
  @WebSocketServer()
  nsp!: Namespace;

  constructor(private readonly runs: RunService) {}

  afterInit() {
    this.runs.runs$.subscribe((run) => {
      if (this.nsp.sockets.size > 0) this.nsp.emit('run', run);
    });
  }

  handleConnection(client: Socket) {
    const run = this.runs.status();
    if (run) client.emit('run', run);
  }
}
