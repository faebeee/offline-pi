import { Injectable } from '@nestjs/common';
import { mkdir, open, readFile, readdir, rename, stat, statfs, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { MODULE_DIRS } from '../../../platform/storage/module-dirs';

/** A Kiwix name: the ZIM file name without date suffix and ".zim". */
export const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** A ZIM file name (no path). */
export const ZIM_FILE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*\.zim$/;

/** The first line of selection.txt (the format knowledge.sh wrote, kept for existing installs). */
const SELECTION_HEADER = '# Selected in the Library screen of the web app; one Kiwix name per line.';

/** "wikipedia_en_all_maxi_2026-10.zim" -> "wikipedia_en_all_maxi" (the rule knowledge.sh used). */
export function zimKey(file: string): string {
  return file
    .replace(/^.*\//, '')
    .replace(/\.zim$/, '')
    .replace(/_\d{4}-\d{2}(-\d{2})?[a-z]?$/, '');
}

/** The keys of a selection.txt text: comments and blanks stripped, each once, in order. */
export function parseSelection(text: string): string[] {
  const keys = text
    .split('\n')
    .map((l) => l.replace(/#.*/, '').replace(/\s+/g, ''))
    .filter((k) => KEY_PATTERN.test(k));
  return [...new Set(keys)];
}

/** Writes FILE atomically: a temp file, flushed, renamed into place. */
export async function writeAtomic(file: string, text: string): Promise<void> {
  const tmp = `${file}.tmp`;
  const fh = await open(tmp, 'w', 0o644);
  try {
    await fh.writeFile(text);
    await fh.sync();
  } finally {
    await fh.close();
  }
  await rename(tmp, file);
}

/**
 * KNOWLEDGE_CONTENT_DIR (MODULE_DIRS.knowledge), the layout knowledge.sh
 * kept, so existing installs keep their books and selection:
 *
 *   selection.txt  the selected keys, one per line
 *   zim/           complete, verified ZIM files (what kiwix-serve may serve)
 *   .partial/      downloads in progress (resumable)
 *   .cache/        the Kiwix catalog, sync.json and fetch.json (status)
 *   library.xml    what kiwix-serve serves (--monitorLibrary)
 */
@Injectable()
export class ContentDir {
  /** The folder; tests point it elsewhere. */
  root: string = MODULE_DIRS.knowledge;

  path(): string {
    return this.root;
  }

  get zimDir() {
    return join(this.root, 'zim');
  }
  get partialDir() {
    return join(this.root, '.partial');
  }
  get cacheDir() {
    return join(this.root, '.cache');
  }
  get libraryFile() {
    return join(this.root, 'library.xml');
  }
  get selectionFile() {
    return join(this.root, 'selection.txt');
  }

  async ensure(): Promise<void> {
    for (const d of [this.zimDir, this.partialDir, this.cacheDir]) await mkdir(d, { recursive: true });
  }

  async readText(...parts: string[]): Promise<string | null> {
    try {
      return await readFile(join(this.root, ...parts), 'utf8');
    } catch {
      return null;
    }
  }

  /** Whether selection.txt exists (a first start selects what is on disk). */
  async hasSelection(): Promise<boolean> {
    return stat(this.selectionFile).then(() => true, () => false);
  }

  /** The selected keys (selection.txt), in order. */
  async selection(): Promise<string[]> {
    const text = await this.readText('selection.txt');
    return text ? parseSelection(text) : [];
  }

  /** Replaces the selection (atomically, in knowledge.sh's format). */
  async writeSelection(keys: string[]): Promise<void> {
    await mkdir(this.root, { recursive: true });
    await writeAtomic(this.selectionFile, [SELECTION_HEADER, ...keys].join('\n') + '\n');
  }

  /** Every ZIM in zim/, sorted by name (a later file of a key is newer). */
  async zimFiles(): Promise<string[]> {
    try {
      return (await readdir(this.zimDir)).filter((f) => ZIM_FILE_PATTERN.test(f)).sort();
    } catch {
      return [];
    }
  }

  /** Every file in .partial/. */
  async partialFiles(): Promise<string[]> {
    try {
      return (await readdir(this.partialDir)).sort();
    } catch {
      return [];
    }
  }

  /** Installed ZIMs by key: the newest file of each and its size. */
  async installed(): Promise<Map<string, { file: string; size: number }>> {
    const out = new Map<string, { file: string; size: number }>();
    for (const file of await this.zimFiles()) {
      try {
        out.set(zimKey(file), { file, size: (await stat(join(this.zimDir, file))).size });
      } catch {
        // vanished meanwhile
      }
    }
    return out;
  }

  /** Size of a file under the folder, or null when it isn't there. */
  async size(...parts: string[]): Promise<number | null> {
    try {
      const st = await stat(join(this.root, ...parts));
      return st.isFile() ? st.size : null;
    } catch {
      return null;
    }
  }

  /** Whether zim/ has exactly this file (a plain ZIM file name, no path). */
  async hasZim(file: string): Promise<boolean> {
    return ZIM_FILE_PATTERN.test(file) && (await this.size('zim', file)) !== null;
  }

  async remove(...parts: string[]): Promise<void> {
    await unlink(join(this.root, ...parts)).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'ENOENT') throw err;
    });
  }

  /** Bytes free for downloads, or null when unknown. */
  async freeBytes(): Promise<number | null> {
    try {
      const fs = await statfs(this.root);
      return fs.bavail * fs.bsize;
    } catch {
      return null;
    }
  }
}
