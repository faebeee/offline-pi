import { OnGatewayInit, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { Namespace } from 'socket.io';
import { registerEventModels } from '../../platform/openapi/openapi';
import { socketOptions } from '../../platform/realtime/socket-options';
import { NotesChanged } from './domain/notes.dto';
import { NotesStore } from './infrastructure/notes.store';

registerEventModels(NotesChanged);

/** Socket.IO namespace /notes: `changed` (NotesChanged) after every change, so open screens reload. */
@WebSocketGateway(socketOptions('/notes'))
export class NotesEvents implements OnGatewayInit {
  @WebSocketServer()
  nsp!: Namespace;

  constructor(private readonly notes: NotesStore) {}

  afterInit() {
    this.notes.changes$.subscribe((c) => {
      if (this.nsp.sockets.size > 0) this.nsp.emit('changed', c);
    });
  }
}
