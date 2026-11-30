import { ConnectedSocket, MessageBody, OnGatewayDisconnect, SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';
import type { Socket } from 'socket.io';
import { registerEventModels } from '../../platform/openapi/openapi';
import { socketOptions } from '../../platform/realtime/socket-options';
import type { SessionUser } from '../../platform/auth/auth.service';
import { ChatService } from './application/chat.service';
import { AssistantChatRequest, AssistantChunk, AssistantDone, AssistantFailed, AssistantMessage, AssistantSource, AssistantState } from './domain/assistant.dto';

registerEventModels(AssistantChatRequest, AssistantMessage, AssistantState, AssistantChunk, AssistantDone, AssistantFailed, AssistantSource);

/** One answer at a time per browser tab. */
const PER_SOCKET = 1;

/**
 * Socket.IO namespace /assistant (every account; the login is checked by
 * AuthIoAdapter). The browser sends `chat` (AssistantChatRequest) and
 * `stop` (the id); core answers that socket only with `state`, `chunk`,
 * `done` and `failed`. Closing the tab stops its answer.
 */
@WebSocketGateway(socketOptions('/assistant'))
export class AssistantEvents implements OnGatewayDisconnect {
  private readonly running = new Map<string, Map<string, AbortController>>();

  constructor(private readonly chat: ChatService) {}

  @SubscribeMessage('chat')
  async onChat(@ConnectedSocket() client: Socket, @MessageBody() body: unknown) {
    const req = await this.chat.check(body);
    if ('error' in req) {
      client.emit('failed', { id: req.id, message: req.error });
      return;
    }
    const mine = this.running.get(client.id) ?? new Map<string, AbortController>();
    if (mine.size >= PER_SOCKET) {
      client.emit('failed', { id: req.id, message: 'Wait for the current answer, or stop it.' });
      return;
    }
    const ctl = new AbortController();
    mine.set(req.id, ctl);
    this.running.set(client.id, mine);
    try {
      await this.chat.run(req, client.data.user as SessionUser | undefined, (event, data) => client.emit(event, data), ctl.signal);
    } finally {
      mine.delete(req.id);
      if (!mine.size) this.running.delete(client.id);
    }
  }

  @SubscribeMessage('stop')
  onStop(@ConnectedSocket() client: Socket, @MessageBody() id: unknown) {
    if (typeof id === 'string') this.running.get(client.id)?.get(id)?.abort();
  }

  handleDisconnect(client: Socket) {
    for (const ctl of this.running.get(client.id)?.values() ?? []) ctl.abort();
    this.running.delete(client.id);
  }
}
