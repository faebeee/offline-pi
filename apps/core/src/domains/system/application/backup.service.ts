import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, PayloadTooLargeException, type OnModuleInit } from '@nestjs/common';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ActivityStore, type ActivitySource } from '../../../platform/activity/activity.store';
import type { SessionUser } from '../../../platform/auth/auth.service';
import { InstanceService } from '../../../platform/instance/instance.service';
import { canRestartItself, requestRestart } from '../../../platform/runtime/restart';
import { CORE_DATA_DIR } from '../../../platform/storage/json-file';
import { ZipWriter } from '../../../platform/storage/zip-writer';
import { FILES_ROOT } from '../../files/infrastructure/shared-folder';
import { PACKAGE_JSON } from '../../info/infrastructure/docs.reader';
import { onHost, projectDir } from '../../settings/infrastructure/env-files';
import type { BackupStatus, RestoreOutcome, RestoreStaged } from '../domain/backup.dto';
import {
  BACKUP_FORMAT,
  BackupError,
  backupDir,
  backupItems,
  inspectBackup,
  MANIFEST,
  manifestText,
  pendingMeta,
  pendingZip,
  restoreDir,
  resultFile,
  type PendingMeta,
  type RestoreResult,
} from './backup';

const OUT_DIR = backupDir(CORE_DATA_DIR);
const META = join(OUT_DIR, 'backup.json');
/** Room left on the disk after the backup or an upload, at the least. */
const MARGIN = 256 * 1024 * 1024;
/** Already compressed: stored as they are. */
const STORED = /\.(gz|tgz|zip|xz|br|zst|7z|png|jpe?g|webp|gif|heic|mp3|m4a|ogg|mp4|webm|mov|mkv|pdf|docx|xlsx|pptx)$/i;
/** How long the sizes shown on the System screen are reused. */
const SIZES_TTL = 60_000;

type Meta = { fileName: string; size: number; createdAt: number; files: boolean };

export async function outpostVersion(): Promise<string | null> {
  return readFile(PACKAGE_JSON, 'utf8')
    .then((t) => (JSON.parse(t) as { version?: string }).version ?? null)
    .catch(() => null);
}

/**
 * Backups (System screen, ./manage.sh backup): one zip at a time in
 * CORE_DATA_DIR/backup/, like the install package. Restores: the uploaded
 * zip is checked, kept as CORE_DATA_DIR/restore/pending.zip and applied at
 * core's next start (applyPendingRestore in main.ts); core restarts itself
 * when something will start it again. Admins only.
 */
@Injectable()
export class BackupService implements OnModuleInit {
  private readonly log = new Logger('backup');
  private state: BackupStatus['state'] = 'none';
  private progress: number | null = null;
  private error: string | null = null;
  private meta: Meta | null = null;
  private abort: AbortController | null = null;
  private sizes: { at: number; core: number; files: number } | null = null;
  private last: RestoreResult | null = null;
  private uploading = false;

  constructor(
    private readonly activity: ActivityStore,
    private readonly instance: InstanceService,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      const meta = JSON.parse(await readFile(META, 'utf8')) as Meta;
      await stat(join(OUT_DIR, meta.fileName));
      this.meta = meta;
      this.state = 'ready';
    } catch {
      // none yet
    }
    for (const f of await readdir(OUT_DIR).catch(() => [] as string[])) {
      if (f.endsWith('.part')) await rm(join(OUT_DIR, f), { force: true });
    }
    await rm(join(restoreDir(CORE_DATA_DIR), 'upload.part'), { force: true });
    // the outcome of a restore applied at this start, into the (restored) activity log once
    try {
      const r = JSON.parse(await readFile(resultFile(CORE_DATA_DIR), 'utf8')) as RestoreResult;
      this.last = r;
      if (!r.recorded) {
        const what = r.created ? `backup of ${new Date(r.created).toISOString().slice(0, 16).replace('T', ' ')} UTC` : 'backup';
        this.activity.record(null, r.ok ? 'system.restore' : 'system.restore-failed', r.ok ? what : (r.error ?? what), r.by);
        r.recorded = true;
        await writeFile(resultFile(CORE_DATA_DIR), JSON.stringify(r), { mode: 0o600 });
      }
    } catch {
      // never restored
    }
  }

  async status(): Promise<BackupStatus> {
    const sizes = await this.currentSizes();
    return {
      state: this.state,
      progress: this.state === 'building' ? this.progress : null,
      fileName: this.meta?.fileName ?? null,
      size: this.meta?.size ?? null,
      createdAt: this.meta?.createdAt ?? null,
      files: this.meta?.files ?? false,
      error: this.error,
      coreBytes: sizes.core,
      filesBytes: sizes.files,
      canRestart: canRestartItself(),
      restorePending: !!(await stat(pendingZip(CORE_DATA_DIR)).catch(() => null)),
      lastRestore: this.last ? outcome(this.last) : null,
    };
  }

  file(): { path: string; name: string } {
    if (this.state !== 'ready' || !this.meta) throw new NotFoundException('No backup: make one first.');
    return { path: join(OUT_DIR, this.meta.fileName), name: this.meta.fileName };
  }

  /** Starts making a backup (the old one is replaced); progress through status(). */
  async start(src: ActivitySource, withFiles: boolean): Promise<BackupStatus> {
    if (this.state === 'building') throw new ConflictException('A backup is being made already.');
    this.state = 'building';
    this.progress = 0;
    this.error = null;
    const abort = new AbortController();
    this.abort = abort;
    void this.build(withFiles, abort.signal)
      .then((meta) => {
        this.meta = meta;
        this.state = 'ready';
        this.activity.record(src, 'system.backup', `${meta.fileName} (${mb(meta.size)})`);
      })
      .catch((err: Error) => {
        this.state = 'failed';
        this.error = abort.signal.aborted ? 'Cancelled.' : err.message;
        this.log.warn(`backup: ${this.error}`);
      })
      .finally(() => {
        this.abort = null;
        this.progress = null;
      });
    return this.status();
  }

  /** Cancels a backup being made, or deletes the finished one. */
  async remove(): Promise<void> {
    if (this.state === 'building') {
      this.abort?.abort();
      return;
    }
    await rm(OUT_DIR, { recursive: true, force: true });
    this.meta = null;
    this.state = 'none';
    this.error = null;
  }

  /**
   * Takes an uploaded backup: written to disk, checked, kept for the next
   * start; core then restarts when it can. A file that is not a usable
   * backup is refused (400) and nothing changes.
   */
  async stageRestore(body: Readable, length: number | null, user: SessionUser | undefined, ip: string | null): Promise<RestoreStaged> {
    if (this.uploading) throw new ConflictException('A backup is being uploaded already.');
    this.uploading = true;
    const dir = restoreDir(CORE_DATA_DIR);
    const part = join(dir, 'upload.part');
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const fs = await statfs(dir);
      const room = fs.bavail * fs.bsize - MARGIN;
      if (length !== null && length > room) throw new PayloadTooLargeException(`Not enough free space for this backup (${mb(length)}; ${mb(Math.max(0, room))} free).`);
      let got = 0;
      const out = createWriteStream(part, { mode: 0o600 });
      await pipeline(
        body,
        async function* (src: AsyncIterable<Buffer>) {
          for await (const chunk of src) {
            got += chunk.length;
            if (got > room) throw new PayloadTooLargeException('Not enough free space for this backup.');
            yield chunk;
          }
        },
        out,
      );
      const version = await outpostVersion();
      let info;
      try {
        const opened = await inspectBackup(part, version);
        info = opened.info;
        await opened.zip.close();
      } catch (err) {
        if (err instanceof BackupError) throw new BadRequestException(err.message);
        throw err;
      }
      await rename(part, pendingZip(CORE_DATA_DIR));
      const meta: PendingMeta = { at: Date.now(), by: user ? { id: user.id, username: user.username } : null, ip };
      await writeFile(pendingMeta(CORE_DATA_DIR), JSON.stringify(meta), { mode: 0o600 });
      this.log.log(`restore staged (backup of ${new Date(info.manifest.created).toISOString()}); applied at the next start`);
      const restarting = canRestartItself();
      // after the answer is out
      if (restarting) setTimeout(() => requestRestart(), 750).unref();
      return { created: info.manifest.created, version: info.manifest.version, instance: info.manifest.instance, files: info.files.length > 0, restarting };
    } finally {
      this.uploading = false;
      await rm(part, { force: true });
    }
  }

  /** Drops a staged restore (one waiting for a manual restart). */
  async cancelRestore(): Promise<void> {
    await rm(pendingZip(CORE_DATA_DIR), { force: true });
    await rm(pendingMeta(CORE_DATA_DIR), { force: true });
  }

  private async currentSizes(): Promise<{ core: number; files: number }> {
    if (this.sizes && Date.now() - this.sizes.at < SIZES_TTL) return this.sizes;
    const [core, files] = await Promise.all([backupItems(CORE_DATA_DIR, 'core'), backupItems(FILES_ROOT, 'files')]);
    const sum = (l: { size: number }[]) => l.reduce((n, i) => n + i.size, 0);
    this.sizes = { at: Date.now(), core: sum(core), files: sum(files) };
    return this.sizes;
  }

  private async build(withFiles: boolean, signal: AbortSignal): Promise<Meta> {
    const items = [...(await backupItems(CORE_DATA_DIR, 'core')), ...(withFiles ? await backupItems(FILES_ROOT, 'files') : [])];
    const total = items.reduce((n, i) => n + i.size, 0);
    await mkdir(OUT_DIR, { recursive: true, mode: 0o700 });
    const fs = await statfs(OUT_DIR);
    if (fs.bavail * fs.bsize < total + MARGIN) {
      throw new Error(`Not enough free space for the backup: it needs about ${mb(total + MARGIN)}, ${mb(fs.bavail * fs.bsize)} are free.`);
    }
    // the old backup goes first: two would need twice the room
    for (const f of await readdir(OUT_DIR)) if (f.endsWith('.zip')) await rm(join(OUT_DIR, f), { force: true });
    await rm(META, { force: true });
    this.meta = null;

    const created = Date.now();
    const instance = this.instance.name;
    const fileName = `outpost-backup-${slug(instance)}-${fileStamp(created)}.zip`;
    const part = join(OUT_DIR, `${fileName}.part`);
    let done = 0;
    const onBytes = (n: number) => {
      done += n;
      this.progress = total ? Math.min(0.99, done / total) : null;
    };
    const zip = await ZipWriter.create(part);
    try {
      const version = await outpostVersion();
      await zip.addBuffer(MANIFEST, Buffer.from(manifestText({ format: BACKUP_FORMAT, version, created, instance, files: withFiles })));
      await zip.addBuffer('README.txt', Buffer.from(readme(instance, created, withFiles)));
      const project = projectDir();
      const env = project ? await readFile(onHost(join(project, '.env')), 'utf8').catch(() => null) : null;
      if (env !== null) await zip.addBuffer('outpost.env', Buffer.from(env), { mode: 0o600 });
      for (const item of items) {
        if (signal.aborted) throw new Error('cancelled');
        // a file deleted meanwhile (a note's tmp, an upload) is simply not in it
        try {
          await zip.addFile(item.name, item.source, { mode: item.mode, mtime: item.mtime, compress: !STORED.test(item.name) }, signal, onBytes);
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
        }
      }
      await zip.close();
    } catch (err) {
      await zip.abort();
      await rm(part, { force: true });
      throw err;
    }
    const size = (await stat(part)).size;
    await rename(part, join(OUT_DIR, fileName));
    const meta: Meta = { fileName, size, createdAt: created, files: withFiles };
    await writeFile(META, JSON.stringify(meta), { mode: 0o600 });
    this.log.log(`backup ready: ${fileName} (${mb(size)})`);
    return meta;
  }
}

function outcome(r: RestoreResult): RestoreOutcome {
  return {
    ok: r.ok,
    at: r.at,
    error: r.error,
    warning: r.warning,
    created: r.created,
    instance: r.instance,
    files: r.files,
    keptAs: r.keptAs,
    by: r.by?.username ?? null,
  };
}

function mb(n: number): string {
  return n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`;
}

/** "Outpost Pi #2" -> "outpost-pi-2" */
function slug(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'outpost'
  );
}

function fileStamp(t: number): string {
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

function readme(instance: string, created: number, files: boolean): string {
  return `Outpost backup
==============

Outpost "${instance}", ${new Date(created).toISOString()}.

Inside: the accounts, notes, missions, places, board, supplies, sync pairings,
the HTTPS certificate authority and the other settings Outpost keeps (core/)${files ? ',\nand the shared files (files/)' : ''}. outpost.env is the settings file, for reference.
Not inside: map regions and Library books (download them again or bring them
over with Sync).

Keep this file private: it holds password hashes, the pairing secrets of other
outposts, the Wi-Fi password of Connect and the certificate authority's key.

To restore it, on an installed Outpost (as an admin):

    System screen > Backup > Restore a backup

or on the device itself, in the project folder:

    ./manage.sh restore outpost-backup-....zip

More: docs/04-operations/03-backup-and-restore.md
`;
}
