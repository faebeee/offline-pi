import { HttpException, Injectable, Logger } from '@nestjs/common';
import type { SessionUser } from '../../../platform/auth/auth.service';
import type { AssistantChunk, AssistantDone, AssistantFailed, AssistantProposal, AssistantSource, AssistantState, AssistantTool } from '../domain/assistant.dto';
import { OllamaClient, type ChatLine, type OllamaMessage, type ToolCall } from '../infrastructure/ollama.client';
import { ContextService } from './context.service';
import { ToolRegistry, type Plan } from './tools';

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_MESSAGES = 40;
const MAX_MESSAGE_CHARS = 16_000;
/** the conversation's share of the context; the system prompt (ContextService) gets about as much */
const MAX_TOTAL_CHARS = 12_000;
const MODELS_TTL_MS = 30_000;
/** Whether TEXT is a JSON value (an object or a list), fences allowed. */
function isJson(text: string): boolean {
  try {
    const v = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim()) as unknown;
    return typeof v === 'object' && v !== null;
  } catch {
    return false;
  }
}

/** model calls with tools per question; the last one answers without */
const MAX_ROUNDS = 4;

/**
 * A tool call written out as text, as some models do instead of a real
 * tool call: {"name": ..., "arguments": {...}} (also several, in a list,
 * in ```json fences or <tool_call> tags). Empty when the text isn't one.
 */
export function textToolCalls(text: string): ToolCall[] {
  const body = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```$/, '')
    .replace(/<\/?tool_call>/g, '')
    .trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    // several objects on their own lines
    try {
      parsed = body.split(/\n+/).filter(Boolean).map((l) => JSON.parse(l) as unknown);
    } catch {
      return [];
    }
  }
  const list = Array.isArray(parsed) ? parsed : [parsed];
  const calls: ToolCall[] = [];
  for (const c of list) {
    const o = c as { name?: unknown; arguments?: unknown; parameters?: unknown };
    if (!o || typeof o.name !== 'string') return [];
    const args = (o.arguments ?? o.parameters ?? {}) as unknown;
    calls.push({ function: { name: o.name, arguments: args && typeof args === 'object' ? (args as Record<string, unknown>) : {} } });
  }
  return calls;
}

export type ChatEvents = {
  state: (e: AssistantState) => void;
  chunk: (e: AssistantChunk) => void;
  done: (e: AssistantDone) => void;
  failed: (e: AssistantFailed) => void;
  tool: (e: AssistantTool) => void;
  proposal: (e: AssistantProposal) => void;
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
    private readonly registry: ToolRegistry,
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

  /**
   * Answers REQ: up to MAX_ROUNDS times the model either answers (streamed)
   * or calls tools. Read tools run at once (as USER) and their results go
   * back to the model; write tools become proposals (PROPOSE) the person
   * confirms on the screen, and the answer ends there. Models that can't use
   * tools just answer.
   */
  async run(
    req: Clean,
    user: SessionUser | undefined,
    emit: <K extends keyof ChatEvents>(event: K, data: Parameters<ChatEvents[K]>[0]) => void,
    signal: AbortSignal,
    propose: (plan: Plan) => string,
  ): Promise<void> {
    const { id } = req;
    emit('state', { id, state: this.active > 0 ? 'waiting' : 'loading' });
    this.active += 1;
    const started = Date.now();
    let sources: AssistantSource[] = [];
    let answered = false;
    const say = (text: string) => {
      if (!text) return;
      if (!answered) emit('state', { id, state: 'answering' });
      answered = true;
      emit('chunk', { id, text });
    };
    try {
      const tools = (await this.ollama.canUseTools(req.model)) ? this.registry.specs() : undefined;
      // the question, and the one before it for follow-ups ("and how do I delete it?")
      const users = req.messages.filter((m) => m.role === 'user');
      const question = users[users.length - 1]?.content ?? '';
      const earlier = users[users.length - 2]?.content ?? '';
      const ctx = await this.context.build(user, question.slice(0, 2000), earlier.slice(0, 1000), !!tools);
      sources = ctx.sources;
      const messages: OllamaMessage[] = [{ role: 'system', content: ctx.system }, ...req.messages];
      let last: ChatLine | null = null;
      let nudged = false;
      let repeated = false;
      // tool calls already made for this answer (small models like to repeat them)
      const seen = new Set<string>();
      for (let round = 0; ; round++) {
        const useTools = tools && round < MAX_ROUNDS && !repeated ? tools : undefined;
        const out = await this.round(req.model, messages, useTools, signal, say, !nudged);
        last = out.last;
        if (out.json && !nudged) {
          // a small model echoed data instead of answering: ask once more, in words
          nudged = true;
          messages.push({ role: 'assistant', content: out.text }, { role: 'user', content: 'Please answer my question in plain words, not JSON.' });
          continue;
        }
        if (!out.calls.length) break;
        messages.push({ role: 'assistant', content: out.text, tool_calls: out.calls });
        let proposed = false;
        let fresh = 0;
        for (const call of out.calls) {
          const name = call.function.name;
          const args = (call.function.arguments ?? {}) as Record<string, unknown>;
          const key = `${name}:${JSON.stringify(args)}`;
          if (seen.has(key)) {
            messages.push({ role: 'tool', tool_name: name, content: 'You already have this result above. Answer the question now.' });
            continue;
          }
          seen.add(key);
          fresh += 1;
          const tool = this.registry.tools[name];
          if (!tool) {
            messages.push({ role: 'tool', tool_name: name, content: `There is no tool "${name}".` });
            continue;
          }
          if (tool.kind === 'read') {
            const label = tool.label(args);
            emit('tool', { id, name, label, state: 'running', summary: null });
            try {
              const r = await tool.run(args, user, question);
              messages.push({ role: 'tool', tool_name: name, content: ToolRegistry.resultText(r.result) });
              emit('tool', { id, name, label, state: 'done', summary: r.summary });
            } catch (err) {
              messages.push({ role: 'tool', tool_name: name, content: `Error: ${message(err)}` });
              emit('tool', { id, name, label, state: 'failed', summary: message(err) });
            }
            continue;
          }
          try {
            const plan = await tool.plan(args, user);
            const proposalId = propose(plan);
            emit('proposal', { id, proposalId, label: plan.label, details: plan.details });
            proposed = true;
          } catch (err) {
            messages.push({ role: 'tool', tool_name: name, content: `Error: ${message(err)} Fix the values and call it again.` });
          }
        }
        if (proposed) {
          // the person decides; the answer ends here
          if (!out.text.trim()) say('Please check and confirm below.');
          break;
        }
        // only repeats: one last round without tools, so it answers
        if (!fresh) repeated = true;
      }
      const tps = last?.eval_count && last.eval_duration ? last.eval_count / (last.eval_duration / 1e9) : null;
      emit('done', {
        id,
        sources,
        reason: last?.done_reason ?? 'stop',
        tokens: last?.eval_count ?? null,
        // the whole answer, tool rounds included
        seconds: Math.round((Date.now() - started) / 100) / 10,
        tokensPerSecond: tps === null ? null : Math.round(tps * 10) / 10,
      });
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

  /**
   * One call to the model, streamed to SAY. Text that may be a tool call
   * written out as JSON (models whose template doesn't produce real tool
   * calls) is held back until the end: if it is one, it never shows.
   */
  private async round(
    model: string,
    messages: OllamaMessage[],
    tools: unknown[] | undefined,
    signal: AbortSignal,
    say: (text: string) => void,
    /** held JSON that is no tool call: don't show it, the caller asks again */
    hideJson = false,
  ): Promise<{ text: string; calls: ToolCall[]; last: ChatLine | null; json?: boolean }> {
    let text = '';
    let held = '';
    let holding: boolean | null = null;
    const calls: ToolCall[] = [];
    let last: ChatLine | null = null;
    for await (const line of this.ollama.chat(model, messages, signal, tools)) {
      if (line.error) throw new Error(line.error);
      last = line;
      if (line.message?.tool_calls?.length) calls.push(...line.message.tool_calls);
      const piece = line.message?.content ?? '';
      if (piece) {
        text += piece;
        if (holding === null) {
          const start = text.trimStart();
          if (start) holding = !!tools && /^(\{|\[|```|<tool_call>)/.test(start);
        }
        if (holding) held += piece;
        else if (holding === false) say(piece);
      }
      if (line.done) break;
    }
    if (holding) {
      const parsed = tools && !calls.length ? textToolCalls(held) : [];
      if (parsed.length) return { text: '', calls: parsed, last };
      if (tools) this.log.debug(`Held text was not a tool call: ${held.slice(0, 300)}`);
      if (hideJson && isJson(held)) return { text: held, calls: [], last, json: true };
      say(held);
    }
    return { text, calls, last };
  }
}
