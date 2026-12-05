/**
 * Socket.IO namespaces of core and the events each one sends. The payload
 * types are core's DTOs (registered with registerEventModels() in each
 * domain's *.events.ts), generated into ./generated/model.
 *
 * Adding live events to a domain: emit them in its *.events.ts, register
 * the payload classes, run `npm run api:gen`, then add them here.
 */
import { io, type Socket } from "socket.io-client";
import type { AssistantChatRequest, AssistantChunk, AssistantDone, AssistantExecuted, AssistantFailed, AssistantProposal, AssistantState, AssistantTool, BoardChanged, Job, LogBatch, LogFollowError, MissionsChanged, NotesChanged, RunState, Snapshot, SuppliesChanged, SystemInit, UpdateStatus } from "./generated/model";

export interface ServerEvents {
  "/assistant": {
    /** waiting for another answer, loading the model, or answering */
    state: (data: AssistantState) => void;
    /** the next piece of the answer */
    chunk: (data: AssistantChunk) => void;
    done: (data: AssistantDone) => void;
    failed: (data: AssistantFailed) => void;
    /** a tool it uses to answer (reading notes, the board, supplies, missions) */
    tool: (data: AssistantTool) => void;
    /** a change it suggests; nothing happens until confirmed */
    proposal: (data: AssistantProposal) => void;
    /** the outcome of a confirmed proposal */
    executed: (data: AssistantExecuted) => void;
  };
  "/system": {
    init: (data: SystemInit) => void;
    snapshot: (data: Snapshot) => void;
    /** the update check has a new result (or started / finished a check) */
    update: (data: UpdateStatus) => void;
  };
  "/maps": {
    /** a watched job changed (until it is done, failed or cancelled) */
    job: (data: Job) => void;
  };
  "/logs": {
    /** new lines of a followed source, in batches */
    entries: (data: LogBatch) => void;
    /** a followed source's stream failed or ended (container stopped); follow again to resume */
    followError: (data: LogFollowError) => void;
  };
  "/sync": {
    /** the running sync, import or export changed (admins only) */
    run: (data: RunState) => void;
  };
  "/notes": {
    /** notes changed or were deleted (by someone else, or a sync) */
    changed: (data: NotesChanged) => void;
  };
  "/missions": {
    /** missions changed or were deleted (by someone else, or a sync) */
    changed: (data: MissionsChanged) => void;
  };
  "/board": {
    /** posts changed or were deleted (both lists empty: reload everything) */
    changed: (data: BoardChanged) => void;
  };
  "/supplies": {
    /** items or the settings changed (both lists empty: reload everything) */
    changed: (data: SuppliesChanged) => void;
  };
}

/** Events the browser sends, per namespace. */
export interface ClientEvents {
  "/assistant": {
    /** ask: the whole conversation so far, the last message the question */
    chat: (data: AssistantChatRequest) => void;
    /** stop the answer with this id */
    stop: (id: string) => void;
    /** run a proposal (its id), as this account */
    confirm: (proposalId: string) => void;
    /** drop a proposal */
    reject: (proposalId: string) => void;
  };
  "/system": Record<string, never>;
  "/maps": {
    watchJob: (jobId: string) => void;
    unwatchJob: (jobId: string) => void;
  };
  "/logs": {
    /** source = "core" or a module id */
    follow: (source: string) => void;
    unfollow: (source: string) => void;
  };
  "/sync": Record<string, never>;
  "/notes": Record<string, never>;
  "/missions": Record<string, never>;
  "/board": Record<string, never>;
  "/supplies": Record<string, never>;
}

export type Namespace = keyof ServerEvents;
export type NamespaceSocket<N extends Namespace> = Socket<ServerEvents[N], ClientEvents[N]>;

/** Connects to a namespace on core (same origin, /socket.io). */
export function connect<N extends Namespace>(namespace: N): NamespaceSocket<N> {
  return io(namespace, { path: "/socket.io", transports: ["websocket", "polling"] }) as NamespaceSocket<N>;
}
