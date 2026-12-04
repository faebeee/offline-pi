import { Logger } from '@nestjs/common';
import { lstat, mkdir, readdir, readFile, rename, rm, statfs, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { safeEntryPath, ZipError, ZipReader, type ZipEntry } from '../../../platform/storage/zip-reader';
import { compareVersions } from './semver';

/**
 * Backups: a zip of what can't be downloaded again (System screen,
 * `./manage.sh backup`), and restoring one. Layout of the zip:
 *
 *   .outpost-backup   KEY=VALUE: format, version, time, instance, files
 *   README.txt        what it is, how to restore
 *   core/...          CORE_DATA_DIR (accounts, notes, missions, places, ...)
 *   files/...         the shared folder (only when asked for)
 *   outpost.env       the settings file, for reference (never restored)
 *
 * A restore is applied while core starts, before any store reads its file
 * (main.ts: applyPendingRestore). The data it replaces is moved aside
 * (CORE_DATA_DIR/before-restore-<time>/), never deleted, and moved back if
 * the restore fails half way.
 */

export const BACKUP_FORMAT = 1;
export const MANIFEST = '.outpost-backup';

/** Folders in CORE_DATA_DIR a backup leaves out and a restore leaves alone. */
export const backupDir = (core: string) => join(core, 'backup');
export const restoreDir = (core: string) => join(core, 'restore');
export const pendingZip = (core: string) => join(restoreDir(core), 'pending.zip');
export const pendingMeta = (core: string) => join(restoreDir(core), 'pending.json');
export const resultFile = (core: string) => join(restoreDir(core), 'result.json');
const ASIDE = /^before-restore-/;
/** How many earlier data folders a restore keeps (older ones are deleted). */
const KEEP_ASIDE = 2;

/** Top-level names in CORE_DATA_DIR that are not data (or rebuilt by core). */
function coreLocal(top: string): boolean {
  return top === 'backup' || top === 'restore' || top === 'package' || ASIDE.test(top) || top === 'cli.token' || top === 'setup.code';
}
/** Never inside: half-written and broken files (Files' .upload-*), OS litter. */
const LITTER = /(^|\/)(\.DS_Store|Thumbs\.db|\.upload-[^/]*)$|\.(part|tmp)$|\.broken-[^/]*$/;

export type BackupManifest = {
  format: number;
  version: string | null;
  /** ms */
  created: number;
  instance: string | null;
  files: boolean;
};

export function manifestText(m: BackupManifest): string {
  return [
    '# Outpost backup (System screen or ./manage.sh backup).',
    `FORMAT=${m.format}`,
    `OUTPOST_VERSION=${m.version ?? ''}`,
    `CREATED=${new Date(m.created).toISOString()}`,
    `INSTANCE=${(m.instance ?? '').replace(/[\r\n]/g, ' ')}`,
    `FILES=${m.files ? 'yes' : 'no'}`,
    '',
  ].join('\n');
}

export function parseManifest(text: string): BackupManifest | null {
  const kv = new Map<string, string>();
  for (const line of text.split('\n')) {
    const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
    if (m) kv.set(m[1], m[2]);
  }
  const format = Number(kv.get('FORMAT'));
  const created = Date.parse(kv.get('CREATED') ?? '');
  if (!Number.isInteger(format) || Number.isNaN(created)) return null;
  return { format, version: kv.get('OUTPOST_VERSION') || null, created, instance: kv.get('INSTANCE') || null, files: kv.get('FILES') === 'yes' };
}

export type BackupItem = { name: string; source: string; size: number; mode: number; mtime: Date };

/** The regular files under ROOT, named PREFIX/<relative path>; symlinks and special files left out. */
export async function backupItems(root: string, prefix: 'core' | 'files'): Promise<BackupItem[]> {
  const out: BackupItem[] = [];
  const visit = async (rel: string) => {
    const entries = await readdir(join(root, rel), { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (prefix === 'core' && !rel && coreLocal(e.name)) continue;
      if (LITTER.test(r)) continue;
      if (e.isDirectory()) await visit(r);
      else if (e.isFile()) {
        const st = await lstat(join(root, r)).catch(() => null);
        if (st?.isFile()) out.push({ name: `${prefix}/${r}`, source: join(root, r), size: st.size, mode: st.mode & 0o777, mtime: st.mtime });
      }
    }
  };
  await visit('');
  return out;
}

export class BackupError extends Error {}

export type BackupInfo = {
  manifest: BackupManifest;
  /** the entries to restore, with their checked relative paths */
  core: { entry: ZipEntry; rel: string }[];
  files: { entry: ZipEntry; rel: string }[];
  /** bytes, unpacked */
  coreBytes: number;
  filesBytes: number;
};

/**
 * Opens and checks a backup: an Outpost backup of a format this version
 * reads, not from a newer Outpost, every name safe, accounts inside.
 * The caller closes the reader.
 */
export async function inspectBackup(path: string, running: string | null): Promise<{ zip: ZipReader; info: BackupInfo }> {
  let zip: ZipReader;
  try {
    zip = await ZipReader.open(path);
  } catch (err) {
    throw new BackupError(err instanceof ZipError ? `This is not a backup file: ${err.message}.` : `The file can't be read (${(err as Error).message}).`);
  }
  try {
    const head = zip.entries.find((e) => e.name === MANIFEST && e.kind === 'file');
    const manifest = head ? parseManifest((await zip.read(head, 64 * 1024)).toString('utf8')) : null;
    if (!manifest) throw new BackupError('This zip is not an Outpost backup (it has no .outpost-backup).');
    if (manifest.format > BACKUP_FORMAT) throw new BackupError('This backup was made by a newer Outpost. Update this one first (./update.sh).');
    if (manifest.version && running && compareVersions(manifest.version, running) > 0) {
      throw new BackupError(`This backup was made by Outpost ${manifest.version}, this one is ${running}. Update this one first (./update.sh).`);
    }
    const info: BackupInfo = { manifest, core: [], files: [], coreBytes: 0, filesBytes: 0 };
    for (const entry of zip.entries) {
      if (entry.kind !== 'file') continue; // folders come with their files; links and devices never
      const rel = safeEntryPath(entry.name);
      if (!rel) throw new BackupError(`The backup holds an unsafe name (${entry.name.slice(0, 80)}).`);
      const [top, ...rest] = rel.split('/');
      const sub = rest.join('/');
      if (!sub) continue;
      if (top === 'core') {
        if (coreLocal(rest[0]) || LITTER.test(sub)) continue;
        info.core.push({ entry, rel: sub });
        info.coreBytes += entry.size;
      } else if (top === 'files') {
        if (LITTER.test(sub)) continue;
        info.files.push({ entry, rel: sub });
        info.filesBytes += entry.size;
      }
    }
    if (!info.core.some((c) => c.rel === 'users.json')) throw new BackupError('The backup has no accounts (core/users.json): it is not complete.');
    return { zip, info };
  } catch (err) {
    await zip.close();
    throw err;
  }
}

/** Who asked for the restore, kept next to the staged zip. */
export type PendingMeta = { at: number; by: { id: string; username: string } | null; ip: string | null };

export type RestoreResult = {
  ok: boolean;
  /** ms, when it was applied (or failed) */
  at: number;
  error: string | null;
  /** files of the shared folder that could not be written (the rest was restored) */
  warning: string | null;
  /** from the backup's manifest */
  created: number | null;
  instance: string | null;
  files: boolean;
  /** where the replaced data was moved (CORE_DATA_DIR/<name>) */
  keptAs: string | null;
  by: PendingMeta['by'];
  /** written to the activity log already */
  recorded?: boolean;
};

const stamp = (t: number) => new Date(t).toISOString().replace(/\.\d+Z$/, 'Z').replace(/[:]/g, '-');

/**
 * Applies a staged restore (CORE_DATA_DIR/restore/pending.zip), if there is
 * one: run by main.ts before the app is created, so no store has its file
 * open. Never throws: the outcome goes to restore/result.json and the log.
 */
export async function applyPendingRestore(opts: { core: string; files: string; version: string | null }): Promise<void> {
  const log = new Logger('restore');
  const zipPath = pendingZip(opts.core);
  if (!(await lstat(zipPath).catch(() => null))?.isFile()) return;
  const meta = await readFile(pendingMeta(opts.core), 'utf8')
    .then((t) => JSON.parse(t) as PendingMeta)
    .catch(() => ({ at: Date.now(), by: null, ip: null }) as PendingMeta);
  const now = Date.now();
  const result: RestoreResult = { ok: false, at: now, error: null, warning: null, created: null, instance: null, files: false, keptAs: null, by: meta.by };
  let zip: ZipReader | null = null;
  try {
    const opened = await inspectBackup(zipPath, opts.version);
    zip = opened.zip;
    const { info } = opened;
    result.created = info.manifest.created;
    result.instance = info.manifest.instance;
    result.files = info.files.length > 0;
    await needSpace(opts.core, info.coreBytes);
    if (info.files.length) await needSpace(opts.files, info.filesBytes);

    // the data now in place goes aside, whole (renames: no copy)
    const aside = `before-restore-${stamp(now)}`;
    const asideDir = join(opts.core, aside);
    await mkdir(asideDir, { recursive: true, mode: 0o700 });
    const moved: string[] = [];
    for (const name of await readdir(opts.core)) {
      if (coreLocal(name)) continue;
      await rename(join(opts.core, name), join(asideDir, name));
      moved.push(name);
    }
    result.keptAs = aside;
    try {
      for (const { entry, rel } of info.core) {
        const target = join(opts.core, rel);
        await mkdir(dirname(target), { recursive: true, mode: 0o700 });
        // accounts, sessions, keys: only core's user reads any of it
        await zip.extract(entry, target, 0o600);
      }
    } catch (err) {
      // back to how it was: what was written goes, what was moved returns
      for (const name of await readdir(opts.core)) {
        if (!coreLocal(name)) await rm(join(opts.core, name), { recursive: true, force: true });
      }
      for (const name of moved) await rename(join(asideDir, name), join(opts.core, name));
      await rm(asideDir, { recursive: true, force: true });
      result.keptAs = null;
      throw err;
    }

    // the shared folder: the backup's files are written over, others stay
    let failed = 0;
    for (const { entry, rel } of info.files) {
      const target = join(opts.files, rel);
      const part = `${target}.restore.part`;
      try {
        await mkdir(dirname(target), { recursive: true });
        await zip.extract(entry, part, 0o644);
        await rename(part, target);
      } catch (err) {
        failed++;
        await rm(part, { force: true });
        if (failed <= 3) log.warn(`files/${rel}: ${(err as Error).message}`);
      }
    }
    if (failed) result.warning = `${failed} of ${info.files.length} shared files could not be restored.`;
    result.ok = true;
    log.log(`restored the backup of ${new Date(info.manifest.created).toISOString()}; the data it replaced is in ${aside}`);
    await pruneAside(opts.core);
  } catch (err) {
    result.error =
      err instanceof BackupError
        ? err.message
        : err instanceof ZipError
          ? `The backup file is broken: ${err.message}.`
          : `The restore failed: ${(err as Error).message}.`;
    log.error(`${result.error} Nothing was changed.`);
  } finally {
    await zip?.close();
    await rm(zipPath, { force: true });
    await rm(pendingMeta(opts.core), { force: true });
    await writeFile(resultFile(opts.core), JSON.stringify(result), { mode: 0o600 }).catch(() => undefined);
  }
}

async function needSpace(dir: string, bytes: number): Promise<void> {
  const fs = await statfs(dir).catch(() => null);
  if (!fs) return;
  const free = fs.bavail * fs.bsize;
  if (free < bytes + 64 * 1024 * 1024) {
    throw new BackupError(`Not enough free space to restore: it needs about ${Math.ceil(bytes / 1e6) + 64} MB, ${Math.floor(free / 1e6)} MB are free.`);
  }
}

/** Keeps the newest KEEP_ASIDE before-restore folders. */
async function pruneAside(core: string): Promise<void> {
  const all = (await readdir(core)).filter((n) => ASIDE.test(n)).sort();
  for (const old of all.slice(0, Math.max(0, all.length - KEEP_ASIDE))) await rm(join(core, old), { recursive: true, force: true });
}
