import { HttpException, Injectable, Logger } from '@nestjs/common';
import type { SessionUser } from '../../../platform/auth/auth.service';
import type { AssistantChunk, AssistantDone, AssistantFailed, AssistantSource, AssistantState } from '../domain/assistant.dto';
import { OllamaClient } from '../infrastructure/ollama.client';
import { ContextService } from './context.service';

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_MESSAGES = 40;
const MAX_MESSAGE_CHARS = 16_000;
/** the conversation's share of the context; the system prompt (ContextService) gets about as much */
const MAX_TOTAL_CHARS = 12_000;
const MODELS_TTL_MS = 30_000;

export type ChatEvents = {
  state: (e: AssistantState) => void;
  chunk: (e: AssistantChunk) => void;
  done: (e: AssistantDone) => void;
  failed: (e: AssistantFailed) => void;
};

type Clean = { id: string; model: string; messages: { role: 'user' | 'assistant'; content: string }[] };

/** The words of an upstream error, for the screen. */
function message(err: unknown): string {
  if (err instanceof HttpException) {
    const r = err.getResponse() as { message?: unknown } | string;
    const m = typeof r === 'string' ? r : r.message;
    return typeof m === 'string' ? m : err.message;
  }
  return (err as Error).message || 'The assistant failed.';
}

/**
 * The chat: checks what a browser asks (only models that are on the Pi,
 * bounded conversation), puts a short system prompt in front and streams
 * Ollama's answer back as events. While another answer is being written,
 * the browser is told it waits (Ollama queues it, or runs it alongside if
 * it is set up for that). Every account may use it.
 */
@Injectable()
export class ChatService {
  private readonly log = new Logger('Assistant');
  private active = 0;
  private models: { at: number; names: Set<string> } | null = null;

  constructor(
    private readonly ollama: OllamaClient,
    private readonly context: ContextService,
  ) {}

  private async modelNames(): Promise<Set<string>> {
    if (this.models && Date.now() - this.models.at < MODELS_TTL_MS) return this.models.names;
    const names = new Set((await this.ollama.models()).map((m) => m.name));
    this.models = { at: Date.now(), names };
    return names;
  }

  /** The request, checked; a string when it can't be used. */
  async check(raw: unknown): Promise<Clean | { id: string; error: string }> {
    const r = (raw ?? {}) as { id?: unknown; model?: unknown; messages?: unknown };
    const id = typeof r.id === 'string' && ID.test(r.id) ? r.id : '';
    if (!id) return { id: '', error: 'Invalid request.' };
    if (typeof r.model !== 'string' || !(await this.modelNames()).has(r.model)) {
      this.models = null;
      return { id, error: 'That model is not on the Pi (any more). Choose another one.' };
    }
    const list = Array.isArray(r.messages) ? r.messages.slice(-MAX_MESSAGES) : [];
    const messages: Clean['messages'] = [];
    for (const m of list) {
      const x = m as { role?: unknown; content?: unknown };
      if ((x.role !== 'user' && x.role !== 'assistant') || typeof x.content !== 'string') continue;
      messages.push({ role: x.role, content: x.content.slice(0, MAX_MESSAGE_CHARS) });
    }
    // the newest messages that fit
    let total = 0;
    let from = messages.length;
    while (from > 0 && total + messages[from - 1]!.content.length <= MAX_TOTAL_CHARS) total += messages[--from]!.content.length;
    const kept = messages.slice(from);
    if (!kept.length || kept[kept.length - 1]!.role !== 'user' || !kept[kept.length - 1]!.content.trim()) return { id, error: 'Ask a question first.' };
    return { id, model: r.model, messages: kept };
  }

  /** Streams the answer to EMIT until it ends, fails or SIGNAL aborts. */
  async run(req: Clean, user: SessionUser | undefined, emit: <K extends keyof ChatEvents>(event: K, data: Parameters<ChatEvents[K]>[0]) => void, signal: AbortSignal): Promise<void> {
    const { id } = req;
    emit('state', { id, state: this.active > 0 ? 'waiting' : 'loading' });
    this.active += 1;
    const started = Date.now();
    let first = true;
    let sources: AssistantSource[] = [];
    try {
      // the question, and the one before it for follow-ups ("and how do I delete it?")
      const users = req.messages.filter((m) => m.role === 'user');
      const question = users[users.length - 1]?.content ?? '';
      const earlier = users[users.length - 2]?.content ?? '';
      const ctx = await this.context.build(user, question.slice(0, 2000), earlier.slice(0, 1000));
      sources = ctx.sources;
      for await (const line of this.ollama.chat(req.model, [{ role: 'system', content: ctx.system }, ...req.messages], signal)) {
        if (line.error) throw new Error(line.error);
        const text = line.message?.content ?? '';
        if (text) {
          if (first) {
            emit('state', { id, state: 'answering' });
            first = false;
          }
          emit('chunk', { id, text });
        }
        if (line.done) {
          const seconds = line.total_duration ? line.total_duration / 1e9 : (Date.now() - started) / 1000;
          const tps = line.eval_count && line.eval_duration ? line.eval_count / (line.eval_duration / 1e9) : null;
          emit('done', {
            id,
            sources,
            reason: line.done_reason ?? 'stop',
            tokens: line.eval_count ?? null,
            seconds: Math.round(seconds * 10) / 10,
            tokensPerSecond: tps === null ? null : Math.round(tps * 10) / 10,
          });
          return;
        }
      }
      emit('done', { id, sources, reason: 'stop', tokens: null, seconds: Math.round((Date.now() - started) / 100) / 10, tokensPerSecond: null });
    } catch (err) {
      if (signal.aborted) {
        emit('done', { id, sources, reason: 'cancelled', tokens: null, seconds: Math.round((Date.now() - started) / 100) / 10, tokensPerSecond: null });
        return;
      }
      const text = message(err);
      this.log.warn(`Answer failed: ${text}`);
      emit('failed', { id, message: text });
    } finally {
      this.active -= 1;
    }
  }
}
