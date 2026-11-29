import { OnGatewayInit, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { Namespace } from 'socket.io';
import { registerEventModels } from '../../platform/openapi/openapi';
import { socketOptions } from '../../platform/realtime/socket-options';
import { MissionsChanged } from './domain/missions.dto';
import { MissionsStore } from './infrastructure/missions.store';

registerEventModels(MissionsChanged);

/** Socket.IO namespace /missions: `changed` (MissionsChanged) after every change. */
@WebSocketGateway(socketOptions('/missions'))
export class MissionsEvents implements OnGatewayInit {
  @WebSocketServer()
  nsp!: Namespace;

  constructor(private readonly missions: MissionsStore) {}

  afterInit() {
    this.missions.changes$.subscribe((c) => {
      if (this.nsp.sockets.size > 0) this.nsp.emit('changed', c);
    });
  }
}
