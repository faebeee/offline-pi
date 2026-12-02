import { randomUUID } from 'node:crypto';
import type { DownloadEstimate, Job, JobProgress } from '../domain/maps.dto';

/** Raised when a job is cancelled; it ends in the `cancelled` state. */
export class JobCancelledError extends Error {
  constructor() {
    super('cancelled');
  }
}

/** What a running job reports back through. */
export type JobContext = {
  readonly signal: AbortSignal;
  log(line: string): void;
  setStage(stage: string, state?: Job['state']): void;
  setEstimate(estimate: DownloadEstimate): void;
  setProgress(progress: JobProgress | undefined): void;
  /** Marks a download whose fetched data is kept for a resume. */
  setResumable(resumable: boolean): void;
  /** True once the job was stopped with `pause` rather than `cancel`. */
  pausing(): boolean;
  /** Parks the job in `awaiting-confirmation` until confirmed or cancelled. */
  awaitConfirmation(): Promise<void>;
};

export type JobRunner = (ctx: JobContext) => Promise<void>;

const MAX_LOG_LINES = 200;

/**
 * One tracked job: the snapshot handed to clients, and the plumbing to
 * update and cancel it. Every change goes to ON_CHANGE (JobsService, which
 * puts it on Socket.IO /maps).
 */
export class JobRecord {
  readonly job: Job;
  readonly abort = new AbortController();
  private confirmation?: { resolve: () => void; reject: (err: Error) => void };
  /** stopped by `pause`: the runner keeps what it fetched */
  private paused = false;

  constructor(
    type: Job['type'],
    stage: string,
    region: Job['region'] | undefined,
    private readonly onChange: (job: Job) => void,
  ) {
    const now = new Date().toISOString();
    this.job = { id: randomUUID(), type, state: 'running', stage, createdAt: now, updatedAt: now, region, log: [] };
  }

  get finished(): boolean {
    const { state } = this.job;
    return state === 'done' || state === 'failed' || state === 'cancelled' || state === 'paused';
  }

  /** A copy for clients. */
  snapshot(): Job {
    return { ...this.job, log: [...this.job.log] };
  }

  context(): JobContext {
    return {
      signal: this.abort.signal,
      log: (line) => this.appendLog(line),
      setStage: (stage, state) => {
        this.job.stage = stage;
        if (state) this.job.state = state;
        this.touch();
      },
      setEstimate: (estimate) => {
        this.job.estimate = estimate;
        this.touch();
      },
      setProgress: (progress) => {
        this.job.progress = progress;
        this.touch();
      },
      setResumable: (resumable) => {
        this.job.resumable = resumable;
        this.touch();
      },
      pausing: () => this.paused,
      awaitConfirmation: () =>
        new Promise<void>((resolve, reject) => {
          if (this.abort.signal.aborted) return reject(new JobCancelledError());
          this.confirmation = { resolve, reject };
          this.job.state = 'awaiting-confirmation';
          this.job.stage = 'waiting for confirmation';
          this.touch();
        }),
    };
  }

  confirm(): boolean {
    if (this.job.state !== 'awaiting-confirmation' || !this.confirmation) return false;
    const { resolve } = this.confirmation;
    this.confirmation = undefined;
    this.job.state = 'running';
    this.touch();
    resolve();
    return true;
  }

  /** Stops the job. `pause`: the runner keeps its data so it can be resumed. */
  cancel(pause = false): void {
    if (this.finished) return;
    this.paused = pause;
    this.abort.abort();
    const pending = this.confirmation;
    this.confirmation = undefined;
    pending?.reject(new JobCancelledError());
  }

  settle(state: 'done' | 'failed' | 'cancelled' | 'paused', stage: string, error?: string): void {
    this.job.state = state;
    this.job.stage = stage;
    if (error) this.job.error = error;
    if (state === 'done' && this.job.progress) this.job.progress = { ...this.job.progress, percent: 100 };
    this.touch();
  }

  private appendLog(line: string): void {
    for (const part of line.split('\n')) {
      // a progress bar redraws with \r: keep its last state
      const text = part.split('\r').filter((s) => s.trim()).pop()?.trimEnd();
      if (text) this.job.log.push(text);
    }
    if (this.job.log.length > MAX_LOG_LINES) this.job.log.splice(0, this.job.log.length - MAX_LOG_LINES);
    this.touch();
  }

  private touch(): void {
    this.job.updatedAt = new Date().toISOString();
    this.onChange(this.snapshot());
  }
}
