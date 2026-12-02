import { BadGatewayException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { AssistantModel } from '../domain/assistant.dto';

type Tag = { name?: string; model?: string; size?: number; modified_at?: string; details?: { family?: string; parameter_size?: string; quantization_level?: string } };
export type ToolCall = { function: { name: string; arguments: Record<string, unknown> } };
export type ChatLine = { message?: { content?: string; tool_calls?: ToolCall[] }; done?: boolean; done_reason?: string; eval_count?: number; total_duration?: number; eval_duration?: number; error?: string };
/** A message to Ollama: the conversation, tool calls and their results. */
export type OllamaMessage = { role: 'system' | 'user' | 'assistant' | 'tool'; content: string; tool_calls?: ToolCall[]; tool_name?: string };

const TIMEOUT_MS = 10_000;

/**
 * The host's Ollama (or any Ollama the Pi can reach), at ASSISTANT_OLLAMA_URL,
 * set by install.sh when it finds one. Core runs with host networking, so
 * an Ollama on the Pi is at http://127.0.0.1:11434. Not a module container:
 * Outpost neither installs nor starts it, it only asks.
 */
@Injectable()
export class OllamaClient {
  /** model -> can it call tools (Ollama's capabilities), by name and modification time */
  private readonly caps = new Map<string, boolean>();

  /** "http://127.0.0.1:11434" (no trailing slash), or null when not set up */
  private base(): string {
    const url = (process.env.ASSISTANT_OLLAMA_URL ?? '').trim().replace(/\/+$/, '');
    if (!url) throw new NotFoundException({ statusCode: 404, message: 'The Assistant is not set up: run ./install.sh on the Pi.', module: 'assistant' });
    return url;
  }

  private async fetch(path: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
    const base = this.base();
    const timeout = AbortSignal.timeout(init.timeoutMs ?? TIMEOUT_MS);
    const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    let res: Response;
    try {
      res = await fetch(base + path, { ...init, signal });
    } catch (err) {
      if ((init.signal as AbortSignal | undefined)?.aborted) throw err;
      throw new ServiceUnavailableException(`Ollama does not answer at ${base}: is it running? (systemctl status ollama)`);
    }
    if (!res.ok) {
      let message = `Ollama answered ${res.status}`;
      try {
        const body = (await res.json()) as { error?: unknown };
        if (typeof body.error === 'string') message = `Ollama: ${body.error}`;
      } catch {
        // not JSON
      }
      throw new BadGatewayException(message);
    }
    return res;
  }

  private async json<T>(path: string): Promise<T> {
    return (await (await this.fetch(path)).json()) as T;
  }

  async version(): Promise<string | null> {
    const v = await this.json<{ version?: string }>('/api/version');
    return v?.version ?? null;
  }

  /** Whether MODEL can call tools (from /api/show; older Ollama without capabilities: no). */
  async canUseTools(model: string, modifiedAt: string | null = null): Promise<boolean> {
    const key = `${model}@${modifiedAt ?? ''}`;
    const known = this.caps.get(key);
    if (known !== undefined) return known;
    let tools = false;
    try {
      const res = await this.fetch('/api/show', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model }) });
      const show = (await res.json()) as { capabilities?: unknown };
      tools = Array.isArray(show.capabilities) && show.capabilities.includes('tools');
    } catch {
      return false;
    }
    this.caps.set(key, tools);
    return tools;
  }

  /** The models on the host, by name. */
  async models(): Promise<AssistantModel[]> {
    const r = await this.json<{ models?: Tag[] }>('/api/tags');
    const list = (r?.models ?? []).filter((m) => typeof m.name === 'string');
    const tools = await Promise.all(list.map((m) => this.canUseTools(m.name!, m.modified_at ?? null)));
    return list
      .map((m, i) => ({
        tools: tools[i]!,
        name: m.name!,
        size: m.size ?? 0,
        // Ollama sends "" for what it doesn't know
        family: m.details?.family || null,
        parameterSize: m.details?.parameter_size || null,
        quantization: m.details?.quantization_level || null,
        modifiedAt: m.modified_at || null,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** The model in memory now. */
  async loaded(): Promise<string | null> {
    const r = await this.json<{ models?: { name?: string }[] }>('/api/ps');
    return r?.models?.[0]?.name ?? null;
  }

  /** A streamed answer: Ollama's NDJSON lines, one at a time. */
  async *chat(model: string, messages: OllamaMessage[], signal: AbortSignal, tools?: unknown[]): AsyncGenerator<ChatLine> {
    const res = await this.fetch('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/x-ndjson' },
      body: JSON.stringify({
        model,
        messages,
        stream: true,
        ...(tools?.length ? { tools } : {}),
        // no long hidden reasoning (thinking models): a Pi needs the time for the answer
        think: false,
        keep_alive: process.env.ASSISTANT_KEEP_ALIVE || '10m',
        // room for the outpost's context (ContextService) and the conversation
        options: { num_ctx: Math.max(2048, Number(process.env.ASSISTANT_CONTEXT) || 8192) },
      }),
      signal,
      // a long answer on a Pi, including loading the model
      timeoutMs: 30 * 60_000,
    });
    if (!res.body) return;
    const decoder = new TextDecoder();
    let rest = '';
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      rest += decoder.decode(chunk, { stream: true });
      let nl: number;
      while ((nl = rest.indexOf('\n')) >= 0) {
        const line = rest.slice(0, nl).trim();
        rest = rest.slice(nl + 1);
        if (line) yield JSON.parse(line) as ChatLine;
      }
    }
    if (rest.trim()) yield JSON.parse(rest) as ChatLine;
  }
}
