import { ConflictException, Injectable, Logger, NotFoundException, OnModuleDestroy } from '@nestjs/common';
import { Subject } from 'rxjs';
import type { Job } from '../domain/maps.dto';
import { JobCancelledError, JobRecord, type JobRunner } from './job.record';

/** Finished jobs kept so the screen can still show the last result. */
const KEEP_FINISHED = 20;
/** Live updates of one job at most this often (a progress bar redraws many times a second); state changes go at once. */
const EMIT_MS = 250;

/**
 * The maps jobs (setup, downloads, imports), in memory: a restart drops
 * them (an interrupted download stays resumable, PartialStore). One runs
 * at a time: extracts saturate the disk and the connection, two at once
 * only make both slower. Every change goes out on updates$, which
 * MapsEvents puts on Socket.IO /maps.
 */
@Injectable()
export class JobsService implements OnModuleDestroy {
  private readonly logger = new Logger('MapsJobs');
  private readonly records = new Map<string, JobRecord>();
  private readonly pending = new Map<string, { job: Job; timer: NodeJS.Timeout }>();
  private readonly lastState = new Map<string, Job['state']>();
  readonly updates$ = new Subject<Job>();

  onModuleDestroy(): void {
    for (const r of this.records.values()) r.cancel(r.job.type === 'download');
    for (const p of this.pending.values()) clearTimeout(p.timer);
  }

  list(): Job[] {
    return [...this.records.values()].map((r) => r.snapshot()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  get(id: string): Job {
    return this.record(id).snapshot();
  }

  /** The job running now, if any. */
  active(): Job | undefined {
    return [...this.records.values()].find((r) => !r.finished)?.snapshot();
  }

  start(type: Job['type'], stage: string, runner: JobRunner, region?: Job['region']): Job {
    const running = this.active();
    if (running) throw new ConflictException(`another job is already running (${running.type}: ${running.stage})`);
    const record = new JobRecord(type, stage, region, (job) => this.changed(job));
    this.records.set(record.job.id, record);
    this.prune();
    void this.run(record, runner);
    return record.snapshot();
  }

  confirm(id: string): Job {
    const record = this.record(id);
    if (!record.confirm()) throw new ConflictException(`job is ${record.job.state}, nothing to confirm`);
    return record.snapshot();
  }

  cancel(id: string): Job {
    const record = this.record(id);
    record.cancel();
    return record.snapshot();
  }

  /** Stops a running download but keeps what it fetched, for a resume. */
  pause(id: string): Job {
    const record = this.record(id);
    // running with an estimate = accepted and fetching (not still resolving the build)
    if (record.job.type !== 'download' || record.job.state !== 'running' || !record.job.estimate) {
      throw new ConflictException(`only a running download can be paused (this job is ${record.job.state})`);
    }
    record.cancel(true);
    return record.snapshot();
  }

  private async run(record: JobRecord, runner: JobRunner): Promise<void> {
    try {
      await runner(record.context());
      record.settle('done', 'done');
    } catch (err) {
      if (err instanceof JobCancelledError || record.abort.signal.aborted) {
        if (record.context().pausing()) record.settle('paused', 'paused');
        else record.settle('cancelled', 'cancelled');
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`${record.job.type} job failed: ${message}`);
      record.settle('failed', 'failed', message);
    }
  }

  /** At most one update per job every EMIT_MS, but every change of state at once. */
  private changed(job: Job): void {
    const urgent = this.lastState.get(job.id) !== job.state;
    this.lastState.set(job.id, job.state);
    const queued = this.pending.get(job.id);
    if (urgent) {
      if (queued) clearTimeout(queued.timer);
      this.pending.delete(job.id);
      this.updates$.next(job);
      return;
    }
    if (queued) {
      queued.job = job;
      return;
    }
    const timer = setTimeout(() => {
      const p = this.pending.get(job.id);
      this.pending.delete(job.id);
      if (p) this.updates$.next(p.job);
    }, EMIT_MS);
    this.pending.set(job.id, { job, timer });
  }

  private record(id: string): JobRecord {
    const record = this.records.get(id);
    if (!record) throw new NotFoundException(`unknown job "${id}"`);
    return record;
  }

  private prune(): void {
    const finished = [...this.records.values()].filter((r) => r.finished).sort((a, b) => a.job.createdAt.localeCompare(b.job.createdAt));
    for (const r of finished.slice(0, Math.max(0, finished.length - KEEP_FINISHED))) {
      this.records.delete(r.job.id);
      this.lastState.delete(r.job.id);
    }
  }
}
