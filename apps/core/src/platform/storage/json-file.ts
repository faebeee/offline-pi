import { Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

/** CORE_DATA_DIR inside core's container (/app/data), ./data in development. */
export const CORE_DATA_DIR = process.env.DATA_DIR ?? join(process.cwd(), 'data');

export interface JsonFileOptions {
  /** file mode, e.g. 0o600 for accounts and sessions (default 0o644) */
  mode?: number;
  /**
   * The file must never silently start over (accounts, this instance's id,
   * paired outposts): an unreadable one stops core with a message saying
   * what to do, instead of reopening the first-run setup or forgetting who
   * this outpost is.
   */
  critical?: boolean;
}

/**
 * A small JSON document core keeps in CORE_DATA_DIR (board.json,
 * supplies.json). Each save writes a temp file, flushes it to the disk,
 * renames it into place and flushes the folder, one save at a time, so a
 * power cut leaves the old or the new file, never half of one (or none).
 *
 * An unreadable file (not missing: broken) is moved aside as
 * `<name>.broken-<time>` and the store starts from the fallback, so the next
 * save can't overwrite what may still be rescued by hand. A critical file
 * stops core instead (see JsonFileOptions.critical).
 */
export class JsonFile<T> {
  private readonly logger: Logger;
  private writing: Promise<void> = Promise.resolve();
  private readonly mode: number;
  private readonly critical: boolean;

  constructor(
    readonly path: string,
    private readonly fallback: () => T,
    options: JsonFileOptions = {},
  ) {
    this.logger = new Logger(`JsonFile ${basename(path)}`);
    this.mode = options.mode ?? 0o644;
    this.critical = options.critical ?? false;
  }

  static inDataDir<T>(name: string, fallback: () => T, options?: JsonFileOptions): JsonFile<T> {
    return new JsonFile(join(CORE_DATA_DIR, name), fallback, options);
  }

  /** The stored document, or the fallback when there is none (or it was broken, see above). */
  async load(): Promise<T> {
    let text: string;
    try {
      text = await readFile(this.path, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return this.fallback();
      return this.broken(err as Error);
    }
    try {
      return JSON.parse(text) as T;
    } catch (err) {
      return this.broken(err as Error);
    }
  }

  private async broken(err: Error): Promise<T> {
    if (this.critical) {
      throw new Error(
        `${this.path} exists but can't be read (${err.message}). ` +
          'Core stops rather than start over without it. Restore it from a backup, ' +
          'or move it away to start over (accounts: the first-run setup opens again).',
      );
    }
    const aside = `${this.path}.broken-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    try {
      await rename(this.path, aside);
      this.logger.error(`${this.path} can't be read (${err.message}); moved it to ${aside} and started empty`);
    } catch (moveErr) {
      // can't move it (read-only, gone): still start empty, but say so
      this.logger.error(`${this.path} can't be read (${err.message}) nor moved aside (${(moveErr as Error).message}); starting empty`);
    }
    return this.fallback();
  }

  save(value: T): Promise<void> {
    const text = JSON.stringify(value);
    const write = async () => {
      const dir = dirname(this.path);
      await mkdir(dir, { recursive: true });
      const tmp = `${this.path}.${randomBytes(4).toString('hex')}.tmp`;
      try {
        const fh = await open(tmp, 'w', this.mode);
        try {
          await fh.writeFile(text, 'utf8');
          await fh.sync();
        } finally {
          await fh.close();
        }
        await rename(tmp, this.path);
      } catch (err) {
        await unlink(tmp).catch(() => undefined);
        throw err;
      }
      await syncDir(dir);
    };
    this.writing = this.writing.then(write, write);
    return this.writing;
  }
}

/** Flushes a folder's entries (the rename) to the disk; not every file system allows it. */
async function syncDir(dir: string): Promise<void> {
  try {
    const fh = await open(dir, 'r');
    try {
      await fh.sync();
    } finally {
      await fh.close();
    }
  } catch {
    // e.g. EISDIR/EINVAL on some file systems: the rename still happened
  }
}
