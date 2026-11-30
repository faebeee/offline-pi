import { ConnectedSocket, MessageBody, OnGatewayDisconnect, SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';
import { randomUUID } from 'node:crypto';
import type { Socket } from 'socket.io';
import type { SessionUser } from '../../platform/auth/auth.service';
import { registerEventModels } from '../../platform/openapi/openapi';
import { socketOptions } from '../../platform/realtime/socket-options';
import { ChatService } from './application/chat.service';
import type { Plan } from './application/tools';
import {
  AssistantChatRequest,
  AssistantChunk,
  AssistantDone,
  AssistantExecuted,
  AssistantFailed,
  AssistantMessage,
  AssistantProposal,
  AssistantSource,
  AssistantState,
  AssistantTool,
} from './domain/assistant.dto';

registerEventModels(AssistantChatRequest, AssistantMessage, AssistantState, AssistantChunk, AssistantDone, AssistantFailed, AssistantSource, AssistantTool, AssistantProposal, AssistantExecuted);

/** One answer at a time per browser tab. */
const PER_SOCKET = 1;
/** A proposal can be confirmed this long. */
const PROPOSAL_TTL_MS = 30 * 60_000;

type Proposal = { plan: Plan; user: SessionUser | undefined; until: number };

/**
 * Socket.IO namespace /assistant (every account; the login is checked by
 * AuthIoAdapter). The browser sends `chat` (AssistantChatRequest) and
 * `stop` (the id); core answers that socket only with `state`, `chunk`,
 * `tool`, `proposal`, `done` and `failed`.
 *
 * A proposal (a change the Assistant suggests) is kept here, tied to this
 * socket and its account, with exactly the values shown: `confirm` (its id)
 * runs it as that account and answers `executed`; `reject` drops it. The
 * browser can't change what runs. Closing the tab drops them and stops the
 * answer.
 */
@WebSocketGateway(socketOptions('/assistant'))
export class AssistantEvents implements OnGatewayDisconnect {
  private readonly running = new Map<string, Map<string, AbortController>>();
  private readonly proposals = new Map<string, Map<string, Proposal>>();

  constructor(private readonly chat: ChatService) {}

  private user(client: Socket): SessionUser | undefined {
    return client.data.user as SessionUser | undefined;
  }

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
    const user = this.user(client);
    const propose = (plan: Plan) => {
      const id = randomUUID();
      const list = this.proposals.get(client.id) ?? new Map<string, Proposal>();
      const now = Date.now();
      for (const [k, p] of list) if (p.until < now) list.delete(k);
      list.set(id, { plan, user, until: now + PROPOSAL_TTL_MS });
      this.proposals.set(client.id, list);
      return id;
    };
    try {
      await this.chat.run(req, user, (event, data) => client.emit(event, data), ctl.signal, propose);
    } finally {
      mine.delete(req.id);
      if (!mine.size) this.running.delete(client.id);
    }
  }

  @SubscribeMessage('stop')
  onStop(@ConnectedSocket() client: Socket, @MessageBody() id: unknown) {
    if (typeof id === 'string') this.running.get(client.id)?.get(id)?.abort();
  }

  @SubscribeMessage('confirm')
  async onConfirm(@ConnectedSocket() client: Socket, @MessageBody() proposalId: unknown) {
    if (typeof proposalId !== 'string') return;
    const list = this.proposals.get(client.id);
    const p = list?.get(proposalId);
    // one use, checked again after nothing: it is taken out before it runs
    list?.delete(proposalId);
    if (!p || p.until < Date.now()) {
      client.emit('executed', { proposalId, ok: false, message: 'This suggestion has expired. Ask again.', path: null });
      return;
    }
    try {
      const r = await p.plan.run(p.user);
      client.emit('executed', { proposalId, ok: true, message: r.message, path: r.path });
    } catch (err) {
      const e = err as { getResponse?: () => unknown; message?: string };
      const resp = e.getResponse?.() as { message?: unknown } | string | undefined;
      const message = typeof resp === 'string' ? resp : Array.isArray(resp?.message) ? resp!.message.join('; ') : typeof resp?.message === 'string' ? resp.message : e.message ?? 'It did not work.';
      client.emit('executed', { proposalId, ok: false, message, path: null });
    }
  }

  @SubscribeMessage('reject')
  onReject(@ConnectedSocket() client: Socket, @MessageBody() proposalId: unknown) {
    if (typeof proposalId === 'string') this.proposals.get(client.id)?.delete(proposalId);
  }

  handleDisconnect(client: Socket) {
    for (const ctl of this.running.get(client.id)?.values() ?? []) ctl.abort();
    this.running.delete(client.id);
    this.proposals.delete(client.id);
  }
}
