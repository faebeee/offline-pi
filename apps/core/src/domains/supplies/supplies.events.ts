import { OnGatewayInit, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { Namespace } from 'socket.io';
import { registerEventModels } from '../../platform/openapi/openapi';
import { socketOptions } from '../../platform/realtime/socket-options';
import { SuppliesChanged } from './domain/supplies.dto';
import { SuppliesStore } from './infrastructure/supplies.store';

registerEventModels(SuppliesChanged);

/** Socket.IO namespace /supplies: `changed` (SuppliesChanged) after every change, so open screens reload. */
@WebSocketGateway(socketOptions('/supplies'))
export class SuppliesEvents implements OnGatewayInit {
  @WebSocketServer()
  nsp!: Namespace;

  constructor(private readonly store: SuppliesStore) {}

  afterInit() {
    this.store.changes$.subscribe((c) => {
      if (this.nsp.sockets.size > 0) this.nsp.emit('changed', c);
    });
  }
}
