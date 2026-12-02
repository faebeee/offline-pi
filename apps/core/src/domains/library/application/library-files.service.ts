import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { execFile } from 'node:child_process';
import { rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ModulesService } from '../../../platform/modules/modules.service';
import { MODULE_BINS } from '../../../platform/storage/module-dirs';
import { moduleDown } from '../../../platform/upstream/upstream.service';
import type { LibraryFileList, LibrarySync, PrunableFile } from '../domain/library.dto';
import { ContentDir, KEY_PATTERN, writeAtomic, ZIM_FILE_PATTERN, zimKey } from '../infrastructure/content-dir';
import { download, DownloadError } from '../infrastructure/downloader';
import { KiwixCatalog } from '../infrastructure/kiwix-catalog';

/** The one fetch from another outpost (sync), as .cache/fetch.json keeps it. */
export type FetchStatus = {
  file: string;
  state: 'running' | 'done' | 'failed';
  error: string | null;
  /** The book's size in bytes. */
  bytes: number;
  /** Unix seconds. */
  startedAt: number | null;
  finishedAt: number | null;
  /** bytes on disk so far while running (not saved), null when unknown */
  downloadedBytes?: number | null;
};

/** .cache/sync.json, in the format knowledge.sh wrote. */
type SyncFile = {
  state: 'running' | 'idle';
  phase: '' | 'checking' | 'catalog' | 'downloading';
  file: string;
  size: number;
  index: number;
  count: number;
  failed: number;
  result: '' | 'ok' | 'problems' | 'interrupted';
  message: string;
  startedAt: number;
  updatedAt: number;
};

const now = () => Math.floor(Date.now() / 1000);

export function humanSize(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let b = bytes;
  let i = 0;
  while (b >= 1024 && i < units.length - 1) {
    b /= 1024;
    i++;
  }
  return `${b.toFixed(1)} ${units[i]}`;
}

/** One holder at a time; waiters queue. */
class Lock {
  private held = false;
  private waiters: (() => void)[] = [];

  tryAcquire(): boolean {
    if (this.held) return false;
    this.held = true;
    return true;
  }

  /** Waits up to timeoutMs; false when it didn't get the lock. */
  acquire(timeoutMs: number): Promise<boolean> {
    if (this.tryAcquire()) return Promise.resolve(true);
    return new Promise((resolve) => {
      const take = () => {
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== take);
        resolve(false);
      }, timeoutMs);
      this.waiters.push(take);
    });
  }

  release(): void {
    const next = this.waiters.shift();
    if (next) next(); // handed over: stays held
    else this.held = false;
  }
}

class Aborted extends Error {}

/**
 * The Library's books on disk (what knowledge.sh did in the knowledge
 * container): the selection, downloads from the Kiwix catalog with resume
 * and checksum, prune, library.xml for kiwix-serve, and the one fetch of a
 * book from another outpost (sync). One sync or prune at a time (the lock);
 * long work runs in the background and reports through syncView() and
 * fetchStatus(), which are also saved to .cache/ (a restart says
 * "interrupted").
 */
@Injectable()
export class LibraryFilesService implements OnModuleInit {
  private readonly logger = new Logger('library');
  private readonly lock = new Lock();
  private syncState: SyncFile | null = null;
  private syncAbort: AbortController | null = null;
  private syncRun: Promise<void> | null = null;
  private syncBytes: number | null = null;
  private fetchState: FetchStatus | null = null;
  private fetchAbort: AbortController | null = null;
  private fetchRun: Promise<void> | null = null;
  private building: Promise<void> = Promise.resolve();
  /** test seams */
  catalog: KiwixCatalog;
  retryWaitMs = 5_000;
  kiwixManage: string = MODULE_BINS.kiwixManage;

  constructor(
    private readonly content: ContentDir,
    private readonly modules: ModulesService,
  ) {
    this.catalog = new KiwixCatalog(() => this.content.cacheDir);
  }

  async onModuleInit(): Promise<void> {
    await this.loadStatus();
  }

  // ---------------------------------------------------------- status ----

  /** Reads the saved status; a sync or fetch that was running when core stopped is over. */
  async loadStatus(): Promise<void> {
    const sync = this.parse<SyncFile>(await this.content.readText('.cache', 'sync.json'));
    if (sync && typeof sync === 'object') {
      this.syncState = sync;
      if (sync.state === 'running') {
        this.syncState = { ...this.idle(sync, 'interrupted', 'The last sync stopped before it finished.') };
        await this.saveSync().catch(() => undefined);
      }
    }
    const fetch = this.parseFetch(await this.content.readText('.cache', 'fetch.json'));
    this.fetchState = fetch;
    if (fetch?.state === 'running') {
      this.fetchState = { ...fetch, state: 'failed', error: 'The fetch stopped before it finished (restart); the next try resumes it.', finishedAt: now() };
      await this.saveFetch().catch(() => undefined);
    }
  }

  private parse<T>(text: string | null): T | null {
    if (!text) return null;
    try {
      return JSON.parse(text) as T;
    } catch {
      return null;
    }
  }

  private parseFetch(text: string | null): FetchStatus | null {
    const raw = this.parse<Record<string, unknown>>(text);
    if (!raw || typeof raw !== 'object') return null;
    const time = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
    const state = raw.state;
    if (typeof raw.file !== 'string' || !ZIM_FILE_PATTERN.test(raw.file)) return null;
    if (state !== 'running' && state !== 'done' && state !== 'failed') return null;
    return {
      file: raw.file,
      state,
      error: typeof raw.error === 'string' && raw.error ? raw.error : null,
      bytes: typeof raw.bytes === 'number' && Number.isFinite(raw.bytes) && raw.bytes > 0 ? raw.bytes : 0,
      startedAt: time(raw.startedAt),
      finishedAt: time(raw.finishedAt),
    };
  }

  private idle(base: Partial<SyncFile>, result: SyncFile['result'], message: string, extra: Partial<SyncFile> = {}): SyncFile {
    return {
      state: 'idle',
      phase: '',
      file: '',
      size: 0,
      index: 0,
      count: base.count ?? 0,
      failed: 0,
      result,
      message,
      startedAt: base.startedAt ?? 0,
      updatedAt: now(),
      ...extra,
    };
  }

  private async setSync(next: SyncFile): Promise<void> {
    this.syncState = { ...next, updatedAt: now() };
    await this.saveSync().catch((err) => this.logger.warn(`Could not save the sync status: ${(err as Error).message}`));
  }

  private async saveSync(): Promise<void> {
    await this.content.ensure();
    await writeAtomic(join(this.content.cacheDir, 'sync.json'), JSON.stringify(this.syncState) + '\n');
  }

  private async saveFetch(): Promise<void> {
    if (!this.fetchState) return;
    const { downloadedBytes: _d, ...saved } = this.fetchState;
    await this.content.ensure();
    await writeAtomic(join(this.content.cacheDir, 'fetch.json'), JSON.stringify(saved) + '\n');
  }

  /** What the background sync is doing (GET /api/library/sync). */
  syncView(): LibrarySync {
    const raw = this.syncState;
    if (!raw) {
      return { state: 'unknown', phase: null, file: null, size: null, downloadedBytes: null, index: 0, count: 0, failed: 0, result: null, message: null, startedAt: null, updatedAt: null };
    }
    const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    const state = raw.state === 'running' ? 'running' : 'idle';
    const file = state === 'running' ? str(raw.file) : null;
    return {
      state,
      phase: state === 'running' ? (str(raw.phase) as LibrarySync['phase']) : null,
      file,
      size: file ? num(raw.size) || null : null,
      downloadedBytes: file && raw.phase === 'downloading' ? this.syncBytes : null,
      index: num(raw.index),
      count: num(raw.count),
      failed: num(raw.failed),
      result: state === 'idle' ? (str(raw.result) as LibrarySync['result']) : null,
      message: str(raw.message),
      startedAt: num(raw.startedAt) || null,
      updatedAt: num(raw.updatedAt) || null,
    };
  }

  /** The last fetch from another outpost, or null when there was none. */
  fetchStatus(): FetchStatus | null {
    return this.fetchState ? { ...this.fetchState } : null;
  }

  /** 404 while the Library is not installed, 503 while it is switched off (as when it was a container). */
  assertAvailable(): void {
    const m = this.modules.get('knowledge');
    if (!m || !this.modules.isInstalled('knowledge')) {
      throw new NotFoundException({ statusCode: 404, message: 'Library is not installed: run ./install.sh.', module: 'knowledge' });
    }
    if (!this.modules.isRunning('knowledge')) throw moduleDown(m);
  }

  // ------------------------------------------------------- lifecycle ----

  /**
   * Before kiwix-serve starts: the folders, the selection of an install
   * from before selections (what is on disk), and library.xml from zim/.
   */
  async prepare(): Promise<void> {
    await this.content.ensure();
    if (!(await this.content.hasSelection())) {
      const keys = [...(await this.content.installed()).keys()];
      await this.content.writeSelection(keys);
      if (keys.length) this.logger.log(`Selected the ${keys.length} book(s) already on disk.`);
    }
    await this.buildLibrary();
  }

  /** KNOWLEDGE_AUTO_SYNC (default true): resume downloads of selected books when the Library starts. */
  async autoSync(): Promise<void> {
    if ((process.env.KNOWLEDGE_AUTO_SYNC ?? 'true').trim().toLowerCase() === 'false') return;
    if ((await this.content.selection()).length) this.syncInBackground(false);
  }

  /** Stops the sync and the fetch (partial files stay and resume later) and waits for them. */
  async stopAll(): Promise<void> {
    this.syncAbort?.abort();
    this.fetchAbort?.abort();
    await Promise.all([this.syncRun, this.fetchRun].map((p) => p?.catch(() => undefined)));
  }

  // --------------------------------------------------------- library ----

  /**
   * library.xml with the newest file of every key in zim/, built with
   * kiwix-manage into a temp file and renamed into place, so kiwix-serve
   * (--monitorLibrary) only ever reads a whole one. One build at a time.
   */
  buildLibrary(): Promise<void> {
    const run = this.building.then(() => this.build());
    this.building = run.catch(() => undefined);
    return run;
  }

  private async build(): Promise<void> {
    await this.content.ensure();
    const newest = new Map<string, string>();
    for (const f of await this.content.zimFiles()) newest.set(zimKey(f), f); // sorted: the last is the newest
    const tmp = `${this.content.libraryFile}.tmp`;
    await writeFile(tmp, '<library version="20110515"></library>\n');
    for (const file of newest.values()) {
      try {
        await new Promise<void>((resolve, reject) =>
          execFile(this.kiwixManage, [tmp, 'add', join(this.content.zimDir, file)], { timeout: 10 * 60_000 }, (err) => (err ? reject(err) : resolve())),
        );
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          // without the tool an empty library.xml would hide every book: keep the old one
          this.logger.error(`kiwix-manage not found (${this.kiwixManage}); library.xml was not rebuilt.`);
          await this.content.remove('library.xml.tmp');
          return;
        }
        this.logger.warn(`Skipping unreadable ZIM: ${file}`);
      }
    }
    await rename(tmp, this.content.libraryFile);
  }

  // ------------------------------------------------------------ sync ----

  /** Starts a sync in the background (no-op while one runs). */
  syncInBackground(update: boolean): void {
    void this.sync(update).catch((err) => this.logger.error(`Sync failed: ${(err as Error).message}`));
  }

  /**
   * Downloads the selected books that are missing (update: also newer
   * versions; the old file stays, no longer served, until prune). Gives up
   * at once when another sync or prune runs.
   */
  async sync(update = false): Promise<void> {
    if (!this.lock.tryAcquire()) {
      this.logger.warn('Another sync or prune is running; try again later.');
      return;
    }
    const abort = new AbortController();
    this.syncAbort = abort;
    let resolveRun!: () => void;
    this.syncRun = new Promise((r) => (resolveRun = r));
    const startedAt = now();
    let count = 0;
    // set at once, so a caller reading the status right after sees it running
    this.syncState = { state: 'running', phase: 'checking', file: '', size: 0, index: 0, count: 0, failed: 0, result: '', message: '', startedAt, updatedAt: startedAt };
    try {
      await this.content.ensure();
      await this.setSync(this.syncState);
      const keys = await this.content.selection();
      count = keys.length;
      if (!keys.length) {
        this.logger.log('No books selected; nothing to download.');
        await this.setSync(this.idle({ startedAt }, 'ok', 'No books selected.'));
        return;
      }
      let installed = await this.content.installed();
      const missing = keys.filter((k) => !installed.has(k)).length;
      if (!missing && !update) {
        this.logger.log(`All ${count} selected book(s) are installed.`);
        await this.setSync(this.idle({ startedAt, count }, 'ok', `All ${count} books are installed.`));
        return;
      }

      await this.setSync({ ...this.syncState!, phase: 'catalog', count });
      let catalog;
      try {
        catalog = await this.catalog.rows(abort.signal);
      } catch (err) {
        if (abort.signal.aborted) throw new Aborted();
        await this.setSync(this.idle({ startedAt, count }, 'problems', (err as Error).message, { failed: missing }));
        return;
      }

      let failed = 0;
      for (const [i, key] of keys.entries()) {
        if (abort.signal.aborted) throw new Aborted();
        installed = await this.content.installed();
        const have = installed.get(key);
        if (have && !update) continue;
        if (!have && this.fetchingKey() === key) {
          this.logger.log(`'${key}' is being fetched from another outpost; skipping.`);
          continue;
        }
        const row = catalog.get(key);
        if (!row) {
          this.logger.warn(`'${key}' is not in the Kiwix catalog; check the name.`);
          failed++;
          continue;
        }
        if (have && !(row.file > have.file)) {
          this.logger.log(`Up to date: ${have.file}`);
          continue;
        }
        await this.setSync({ ...this.syncState!, phase: 'downloading', file: row.file, size: row.size, index: i + 1, count, failed });
        try {
          await this.downloadBook(row.file, row.size, row.url, abort.signal);
          await this.buildLibrary();
        } catch (err) {
          if (abort.signal.aborted) throw new Aborted();
          this.logger.error(`Download of ${row.file} failed: ${(err as Error).message}`);
          failed++;
        }
      }
      if (failed) {
        this.logger.warn(`Sync finished with ${failed} problem(s).`);
        await this.setSync(this.idle({ startedAt, count }, 'problems', `Sync finished with ${failed} problem(s); see the Logs screen.`, { failed }));
      } else {
        this.logger.log('Sync complete.');
        await this.setSync(this.idle({ startedAt, count }, 'ok', 'All books are up to date.'));
      }
    } catch (err) {
      const message = err instanceof Aborted || abort.signal.aborted
        ? 'The sync stopped before it finished; it resumes on the next start.'
        : `The sync failed: ${(err as Error).message}`;
      if (!(err instanceof Aborted)) this.logger.error(message);
      await this.setSync(this.idle({ startedAt, count }, 'interrupted', message));
    } finally {
      this.syncBytes = null;
      if (this.syncAbort === abort) this.syncAbort = null;
      this.lock.release();
      resolveRun();
    }
  }

  /** One book from the Kiwix catalog: its .meta4 (mirrors, size, checksum), then the file into .partial/ and, verified, into zim/. */
  private async downloadBook(file: string, approxSize: number, meta4Url: string, signal: AbortSignal): Promise<void> {
    const meta = await this.catalog.metalink(meta4Url, signal);
    const size = meta.size ?? approxSize;
    if (meta.size && this.syncState?.file === file) this.syncState = { ...this.syncState, size };
    const direct = meta4Url.replace(/\.meta4$/, '');
    const urls = [...meta.urls, ...(meta.urls.includes(direct) ? [] : [direct])];
    await this.checkSpace(file, size);
    this.logger.log(`Downloading ${file} (${humanSize(size)})...`);
    await download({
      urls,
      partial: join(this.content.partialDir, file),
      size,
      hash: meta.hash,
      signal,
      retryWaitMs: this.retryWaitMs,
      onProgress: (b) => (this.syncBytes = b),
    });
    await rename(join(this.content.partialDir, file), join(this.content.zimDir, file));
    this.logger.log(`Installed ${file}`);
  }

  /** Enough room for the rest of FILE plus 5 %, or an error. */
  private async checkSpace(file: string, size: number): Promise<void> {
    const have = (await this.content.size('.partial', file)) ?? 0;
    const need = Math.max(0, size - have) + Math.floor(size / 20);
    const free = await this.content.freeBytes();
    if (free !== null && free < need) {
      throw new Error(`Not enough space for ${file}: need ~${humanSize(need)}, ${humanSize(free)} free.`);
    }
  }

  /**
   * A new selection (PUT /api/library/selection): stop a running sync, store
   * the selection, delete what is no longer selected, then download the
   * rest in the background. An empty list deselects (and deletes) everything.
   */
  async apply(keys: string[]): Promise<void> {
    for (const k of keys) if (!KEY_PATTERN.test(k)) throw new BadRequestException(`Not a Kiwix name: '${k}'`);
    await this.content.ensure();
    this.syncAbort?.abort();
    if (!(await this.lock.acquire(60_000))) throw new ConflictException('Another sync or prune is still running; try again.');
    try {
      await this.content.writeSelection([...new Set(keys)]);
      this.logger.log(`Selection: ${keys.length} book(s).`);
      await this.pruneLocked(false);
    } finally {
      this.lock.release();
    }
    this.syncInBackground(false);
  }

  // ----------------------------------------------------------- prune ----

  /**
   * Files kiwix-serve no longer serves: older versions of a key and keys
   * that are not selected, plus partial downloads of keys no longer
   * selected. dryRun: only lists them.
   */
  async prune(dryRun: boolean): Promise<PrunableFile[]> {
    if (dryRun) return this.pruneLocked(true);
    if (!(await this.lock.acquire(60_000))) throw new ConflictException('A sync is running; try again when it is done.');
    try {
      return await this.pruneLocked(false);
    } finally {
      this.lock.release();
    }
  }

  private async pruneLocked(dryRun: boolean): Promise<PrunableFile[]> {
    const wanted = new Set(await this.content.selection());
    const installed = await this.content.installed();
    const victims: PrunableFile[] = [];
    for (const f of await this.content.zimFiles()) {
      const key = zimKey(f);
      if (!wanted.has(key) || installed.get(key)?.file !== f) victims.push({ path: `zim/${f}`, size: (await this.content.size('zim', f)) ?? 0 });
    }
    for (const f of await this.content.partialFiles()) {
      if (!wanted.has(zimKey(f.replace(/\.aria2$/, '')))) victims.push({ path: `.partial/${f}`, size: (await this.content.size('.partial', f)) ?? 0 });
    }
    if (dryRun || !victims.length) {
      if (!dryRun) this.logger.log('Nothing to prune.');
      return victims;
    }
    for (const v of victims) {
      await this.content.remove(...v.path.split('/'));
      this.logger.log(`Deleted ${v.path}`);
    }
    await this.buildLibrary();
    return victims;
  }

  /** Installed files, which are served and selected, what is still missing, and what prune would delete. */
  async files(): Promise<LibraryFileList> {
    const [selection, installed, prunable] = await Promise.all([this.content.selection(), this.content.installed(), this.pruneLocked(true)]);
    const wanted = new Set(selection);
    const files = [];
    for (const f of await this.content.zimFiles()) {
      const key = zimKey(f);
      files.push({ file: f, size: (await this.content.size('zim', f)) ?? 0, served: installed.get(key)?.file === f, selected: wanted.has(key) });
    }
    return { files, missing: selection.filter((k) => !installed.has(k)), prunable };
  }

  // ----------------------------------------------------------- fetch ----

  /** The key of the running fetch, so the sync doesn't download the same book into the same partial file. */
  private fetchingKey(): string | null {
    return this.fetchState?.state === 'running' && this.fetchRun ? zimKey(this.fetchState.file) : null;
  }

  /**
   * Downloads one ZIM from a direct URL (another outpost's blob, or a book
   * core staged on loopback) in the background, and selects it. Progress
   * and result: fetchStatus(). 409 while another fetch is running.
   */
  async fetch(url: string, file: string, size: number): Promise<void> {
    if (!/^https?:\/\//.test(url)) throw new BadRequestException('Not an http(s) URL.');
    if (!ZIM_FILE_PATTERN.test(file)) throw new BadRequestException(`Not a ZIM file name: '${file}'`);
    if (!Number.isSafeInteger(size) || size <= 0) throw new BadRequestException(`Not a size in bytes: '${size}'`);
    if (this.fetchRun) throw new ConflictException('The library is fetching another book; try again when it is done.');
    if (this.syncState?.state === 'running' && this.syncState.file === file) {
      throw new ConflictException('The library is downloading this book from Kiwix right now.');
    }
    const abort = new AbortController();
    this.fetchAbort = abort;
    this.fetchState = { file, state: 'running', error: null, bytes: size, startedAt: now(), finishedAt: null, downloadedBytes: null };
    this.fetchRun = this.runFetch(url, file, size, abort.signal).finally(() => {
      this.fetchRun = null;
      if (this.fetchAbort === abort) this.fetchAbort = null;
    });
    await this.saveFetch().catch(() => undefined);
  }

  private async runFetch(url: string, file: string, size: number, signal: AbortSignal): Promise<void> {
    const finish = async (state: 'done' | 'failed', error: string | null) => {
      this.fetchState = { ...this.fetchState!, state, error, finishedAt: now(), downloadedBytes: null };
      await this.saveFetch().catch(() => undefined);
    };
    try {
      await this.content.ensure();
      await this.selectKey(zimKey(file));
      if ((await this.content.size('zim', file)) === size) {
        this.logger.log(`Already installed: ${file}`);
      } else {
        await this.checkSpace(file, size);
        this.logger.log(`Fetching ${file} (${humanSize(size)})...`);
        await download({
          urls: [url],
          partial: join(this.content.partialDir, file),
          size,
          signal,
          retryWaitMs: this.retryWaitMs,
          onProgress: (b) => {
            if (this.fetchState) this.fetchState.downloadedBytes = b;
          },
        });
        await rename(join(this.content.partialDir, file), join(this.content.zimDir, file));
      }
      await this.buildLibrary();
      this.logger.log(`Installed ${file}`);
      await finish('done', null);
    } catch (err) {
      const message = signal.aborted
        ? 'The fetch stopped before it finished; the next try resumes it.'
        : err instanceof DownloadError || err instanceof Error
          ? (err as Error).message
          : String(err);
      this.logger.error(`Fetch of ${file} failed: ${message}`);
      await finish('failed', message);
    }
  }

  /** Adds KEY to the selection if missing, so prune and apply keep the book. */
  private async selectKey(key: string): Promise<void> {
    const keys = await this.content.selection();
    if (keys.includes(key)) return;
    await this.content.writeSelection([...keys, key]);
    this.logger.log(`Selected '${key}'.`);
  }
}
