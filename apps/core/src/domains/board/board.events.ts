import { OnGatewayInit, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { Namespace } from 'socket.io';
import { registerEventModels } from '../../platform/openapi/openapi';
import { socketOptions } from '../../platform/realtime/socket-options';
import { BoardChanged } from './domain/board.dto';
import { BoardStore } from './infrastructure/board.store';

registerEventModels(BoardChanged);

/** Socket.IO namespace /board: `changed` (BoardChanged) after every change, so open screens reload. */
@WebSocketGateway(socketOptions('/board'))
export class BoardEvents implements OnGatewayInit {
  @WebSocketServer()
  nsp!: Namespace;

  constructor(private readonly store: BoardStore) {}

  afterInit() {
    this.store.changes$.subscribe((c) => {
      if (this.nsp.sockets.size > 0) this.nsp.emit('changed', c);
    });
  }
}
