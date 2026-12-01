import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { JsonFile } from '../storage/json-file';
import { HybridClock, type Hlc } from './hlc';

type Stored = { id: string; name: string };

const NAME_MAX = 40;

/** A display name from the host name: "basecamp-pi" -> "basecamp-pi". */
function defaultName(): string {
  const h = (process.env.HOSTNAME_DISPLAY || hostname() || 'outpost').split('.')[0];
  return h.slice(0, NAME_MAX) || 'outpost';
}

/**
 * This instance of outpost: a random id (CORE_DATA_DIR/instance.json,
 * created once) and a display name other instances see when they sync
 * with it, plus the hybrid logical clock every syncable change is stamped
 * with (see hlc.ts). Before sync existed nothing had an id, so the first
 * start after an update creates one.
 */
@Injectable()
export class InstanceService implements OnModuleInit {
  private readonly log = new Logger('Instance');
  private readonly file = JsonFile.inDataDir<Partial<Stored>>('instance.json', () => ({}), { critical: true });
  private data: Stored = { id: randomUUID(), name: defaultName() };
  private clock = new HybridClock(this.data.id);

  async onModuleInit(): Promise<void> {
    const raw = await this.file.load();
    if (typeof raw.id === 'string' && /^[0-9a-f-]{36}$/.test(raw.id)) {
      this.data = { id: raw.id, name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, NAME_MAX) : defaultName() };
    } else {
      await this.file.save(this.data);
      this.log.log(`New instance id ${this.data.id} (${this.data.name})`);
    }
    this.clock = new HybridClock(this.data.id);
  }

  get id(): string {
    return this.data.id;
  }

  get name(): string {
    return this.data.name;
  }

  async rename(name: string): Promise<void> {
    this.data = { ...this.data, name: name.trim().slice(0, NAME_MAX) || defaultName() };
    await this.file.save(this.data);
  }

  /** A timestamp for a local change. */
  now(): Hlc {
    return this.clock.now();
  }

  /** Merges a remote timestamp, so later local changes sort after it. */
  receive(hlc: Hlc): void {
    this.clock.receive(hlc);
  }
}
