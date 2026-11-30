import { IsString, MaxLength } from 'class-validator';
// The assistant domain's contract: the language models of the host's
// Ollama (ASSISTANT_OLLAMA_URL) and the chat. The chat runs over Socket.IO
// (/assistant: the browser sends "chat", core streams "state", "chunk",
// "done" or "failed" back), because an answer on a Pi takes a while and
// should show word by word.

/** A model that is on the Pi (only those are listed). */
export class AssistantModel {
  /** it can use tools: read and (after confirming) add to notes, the board, supplies and missions */
  tools!: boolean;
  /** what to ask for, e.g. "qwen2.5:1.5b" */
  name!: string;
  /** bytes on disk */
  size!: number;
  /** e.g. "qwen2", "llama" */
  family!: string | null;
  /** e.g. "1.5B" */
  parameterSize!: string | null;
  /** e.g. "Q4_K_M" */
  quantization!: string | null;
  /** ISO time it was downloaded or updated */
  modifiedAt!: string | null;
}

export class AssistantStatus {
  /** Ollama's version */
  version!: string | null;
  /** models on the Pi */
  models!: number;
  /** the model in memory now, or null */
  loaded!: string | null;
}

/** Browser -> core: ask a question (the whole conversation so far). */
export class AssistantChatRequest {
  /** chosen by the browser, echoed in every answer event */
  id!: string;
  model!: string;
  messages!: AssistantMessage[];
}

export class AssistantMessage {
  role!: 'user' | 'assistant';
  content!: string;
}

/** waiting: another answer is being written; loading: the model is loading into memory; answering: words come */
export class AssistantState {
  id!: string;
  state!: 'waiting' | 'loading' | 'answering';
}

export class AssistantChunk {
  id!: string;
  /** the next piece of the answer */
  text!: string;
}

/** A page of the manual an answer drew on. */
export class AssistantSource {
  title!: string;
  /** the page in the app, e.g. /info/03-modules/02-maps */
  path!: string;
}

/** What admins tell the Assistant about this outpost. */
export class AssistantInstructions {
  text!: string;
  /** unix seconds, null: never set */
  updatedAt!: number | null;
  updatedBy!: string | null;
}

export class UpdateInstructionsRequest {
  /** meeting points, who to call, house rules (at most 2000 characters) */
  @IsString()
  @MaxLength(2000)
  text!: string;
}

export class AssistantDone {
  id!: string;
  /** the manual's pages it was given for this question */
  sources!: AssistantSource[];
  /** the model's own words for why it stopped: "stop" (finished), "length" (too long), or "cancelled" */
  reason!: string;
  /** tokens written */
  tokens!: number | null;
  /** seconds for the whole answer, loading included */
  seconds!: number | null;
  tokensPerSecond!: number | null;
}

/** A tool the Assistant used to answer (reading notes, the board, supplies, missions). */
export class AssistantTool {
  id!: string;
  /** e.g. "search_notes" */
  name!: string;
  /** e.g. 'Searching notes for "water"' */
  label!: string;
  state!: 'running' | 'done' | 'failed';
  /** e.g. "3 notes found", or why it failed */
  summary!: string | null;
}

/** A change the Assistant proposes; nothing happens until the person confirms. */
export class AssistantProposal {
  id!: string;
  proposalId!: string;
  /** e.g. "Add to supplies: Water filter, 2 pcs" */
  label!: string;
  details!: string[];
}

/** The outcome of a confirmed proposal. */
export class AssistantExecuted {
  proposalId!: string;
  ok!: boolean;
  message!: string;
  /** where to see it, e.g. /supplies */
  path!: string | null;
}

export class AssistantFailed {
  id!: string;
  message!: string;
}
