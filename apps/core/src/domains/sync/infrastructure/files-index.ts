import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { JsonFile } from '../../../platform/storage/json-file';
import { SharedFolder } from '../../files/infrastructure/shared-folder';
import type { FileEntryWire } from '../domain/wire';
import { SYNC_DIR } from './peers.store';

type Cached = { size: number; mtimeMs: number; sha256: string };

/** Bundles inside Files (Sync/outpost-sync-*) are never synced as files. */
export const BUNDLE_DIR = /^outpost-sync-/;

export function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    createReadStream(path)
      .on('data', (c) => h.update(c))
      .on('error', reject)
      .on('end', () => resolve(h.digest('hex')));
  });
}

/** Whether PATH is in one of FOLDERS (null = everything). */
export function inFolders(path: string, folders: readonly string[] | null): boolean {
  return !folders || folders.some((f) => path === f || path.startsWith(`${f.replace(/\/+$/, '')}/`));
}

/**
 * Every file in the shared folder with its SHA-256 (what a sync compares).
 * Hashes are cached in CORE_DATA_DIR/sync/files-index.json by path, size
 * and modification time, so only new or changed files are read again.
 * Hidden names (uploads in progress, sync's own temp files) and bundle
 * folders are left out.
 */
@Injectable()
export class FilesIndex {
  private readonly file = new JsonFile<Record<string, Cached>>(join(SYNC_DIR, 'files-index.json'), () => ({}));
  private running: Promise<FileEntryWire[]> | null = null;

  constructor(private readonly folder: SharedFolder) {}

  list(folders: readonly string[] | null = null): Promise<FileEntryWire[]> {
    // one walk at a time; callers share it
    this.running ??= this.walk().finally(() => (this.running = null));
    return this.running.then((all) => all.filter((f) => inFolders(f.path, folders)));
  }

  private async walk(): Promise<FileEntryWire[]> {
    const cache = await this.file.load();
    const next: Record<string, Cached> = {};
    const out: FileEntryWire[] = [];
    const visit = async (dir: string, rel: string): Promise<void> => {
      for (const d of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        if (d.name.startsWith('.')) continue;
        const full = join(dir, d.name);
        const path = rel ? `${rel}/${d.name}` : d.name;
        if (d.isDirectory()) {
          if (!BUNDLE_DIR.test(d.name)) await visit(full, path);
          continue;
        }
        if (!d.isFile()) continue;
        const st = await stat(full).catch(() => null);
        if (!st) continue;
        let c = cache[path];
        if (!c || c.size !== st.size || c.mtimeMs !== st.mtimeMs) {
          const sha256 = await sha256File(full).catch(() => null);
          if (!sha256) continue;
          c = { size: st.size, mtimeMs: st.mtimeMs, sha256 };
        }
        next[path] = c;
        out.push({ path, size: c.size, mtime: Math.floor(c.mtimeMs / 1000), sha256: c.sha256 });
      }
    };
    await visit(this.folder.root, '');
    await this.file.save(next);
    return out;
  }
}
