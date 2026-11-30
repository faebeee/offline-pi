import { Injectable, OnModuleInit } from '@nestjs/common';
import { JsonFile } from '../../../platform/storage/json-file';

export const MAX_INSTRUCTIONS = 2000;

type Stored = { text: string; updatedAt: number | null; updatedBy: string | null };

/**
 * What admins tell the Assistant about this outpost (meeting points, who to
 * call, house rules): CORE_DATA_DIR/assistant.json, put in front of every
 * conversation.
 */
@Injectable()
export class InstructionsStore implements OnModuleInit {
  private readonly file = JsonFile.inDataDir<Partial<Stored>>('assistant.json', () => ({}));
  private data: Stored = { text: '', updatedAt: null, updatedBy: null };

  async onModuleInit(): Promise<void> {
    const raw = await this.file.load();
    this.data = {
      text: typeof raw.text === 'string' ? raw.text.slice(0, MAX_INSTRUCTIONS) : '',
      updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : null,
      updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : null,
    };
  }

  get(): Stored {
    return { ...this.data };
  }

  async set(text: string, by: string): Promise<Stored> {
    this.data = { text: text.trim().slice(0, MAX_INSTRUCTIONS), updatedAt: Math.floor(Date.now() / 1000), updatedBy: by };
    await this.file.save(this.data);
    return this.get();
  }
}
