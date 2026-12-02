import { ConflictException, Injectable, Logger, NotFoundException, type OnModuleInit } from '@nestjs/common';
import { lstat, mkdir, readdir, readFile, readlink, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { ActivityStore, type ActivitySource } from '../../../platform/activity/activity.store';
import { ModulesService } from '../../../platform/modules/modules.service';
import { PodmanService } from '../../../platform/modules/podman.service';
import { CORE_DATA_DIR } from '../../../platform/storage/json-file';
import { MODULE_DIRS } from '../../../platform/storage/module-dirs';
import { ZipWriter } from '../../../platform/storage/zip-writer';
import { PACKAGE_JSON } from '../../info/infrastructure/docs.reader';
import { onHost, projectDir } from '../../settings/infrastructure/env-files';
import { InstallPackageStatus } from '../domain/package.dto';
import { readGitIndex } from '../infrastructure/git-index';

/** Where the package is written (one at a time; a new one replaces it). */
const OUT_DIR = join(CORE_DATA_DIR, 'package');
const META = join(OUT_DIR, 'package.json');
/** Room left on the disk after the package, at the least. */
const MARGIN = 512 * 1024 * 1024;
/** Already compressed: stored as they are. */
const STORED = /\.(gz|tgz|zip|xz|br|zst|png|jpe?g|webp|gif|woff2?|pmtiles|zim|mp4|webm)$/i;
/** Never inside the package, whatever else says so. */
const NEVER = /(^|\/)(\.env(\..*)?|.*\.log|\.DS_Store|core\.pid|cli\.token)$/;
const NEVER_KEEP = /(^|\/)\.env\.example$/;

type Item = { name: string; source: string; kind: 'file' | 'symlink'; mode: number; size: number; mtime: Date; compress: boolean };
type Meta = {
  fileName: string;
  size: number;
  createdAt: number;
  version: string | null;
  runtime: InstallPackageStatus['runtime'];
  arch: string;
  mapAssets: boolean | null;
};

/**
 * The install package: this Outpost's project files without any data, plus
 * whatever the new device's installer would otherwise download, so a device
 * without internet installs it from a USB stick or a download:
 *
 * - the files git tracks (read from .git/index, so exactly what a clone has,
 *   local changes included) and .git itself, so ./update.sh works there
 *   later; credentials in the remote's URL are removed;
 * - containers: the core image (`podman load` by install.sh, lib/images.sh);
 *   processes: .runtime's Node and tools, node_modules and the built app;
 * - the map fonts and sprites (offline/maps-assets, copied by maps_configure);
 * - .outpost-package (version, runtime, image tag, build stamp) and
 *   INSTALL-OFFLINE.txt.
 *
 * Never: .env, the data folders, accounts, certificates, logs.
 */
@Injectable()
export class PackageService implements OnModuleInit {
  private readonly log = new Logger('package');
  private state: InstallPackageStatus['state'] = 'none';
  private progress: number | null = null;
  private estimate: number | null = null;
  private error: string | null = null;
  private meta: Meta | null = null;
  private abort: AbortController | null = null;

  constructor(
    private readonly podman: PodmanService,
    private readonly activity: ActivityStore,
    private readonly modules: ModulesService,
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
    // a build cut off by a restart leaves a part file
    for (const f of await readdir(OUT_DIR).catch(() => [] as string[])) {
      if (f.endsWith('.part')) await rm(join(OUT_DIR, f), { force: true });
    }
  }

  async status(): Promise<InstallPackageStatus> {
    const ready = !!this.meta && this.state === 'ready';
    const runtime = ready ? this.meta!.runtime : await this.runtime();
    const mapAssets = ready ? (this.meta!.mapAssets ?? null) : await this.mapAssets();
    return {
      state: this.state,
      progress: this.state === 'building' ? this.progress : null,
      fileName: this.meta?.fileName ?? null,
      size: this.state === 'building' ? this.estimate : (this.meta?.size ?? null),
      createdAt: this.meta?.createdAt ?? null,
      version: this.meta?.version ?? null,
      runtime,
      arch: this.meta?.arch ?? process.arch,
      mapAssets,
      error: this.error,
    };
  }

  /** The finished zip, for the download. */
  file(): { path: string; name: string } {
    if (this.state !== 'ready' || !this.meta) throw new NotFoundException('No install package: create one first.');
    return { path: join(OUT_DIR, this.meta.fileName), name: this.meta.fileName };
  }

  /** Starts building a new package (the old one is replaced). */
  async start(src: ActivitySource): Promise<InstallPackageStatus> {
    if (this.state === 'building') throw new ConflictException('An install package is being made already.');
    const root = this.root();
    if (!root) throw new ConflictException('The project folder is unknown (OUTPOST_DIR): run ./start.sh.');
    this.state = 'building';
    this.progress = 0;
    this.error = null;
    this.estimate = null;
    const abort = new AbortController();
    this.abort = abort;
    void this.build(root, abort.signal)
      .then((meta) => {
        this.meta = meta;
        this.state = 'ready';
        this.activity.record(src, 'system.package', `${meta.fileName} (${Math.round(meta.size / 1e6)} MB)`);
      })
      .catch((err: Error) => {
        this.state = 'failed';
        this.error = abort.signal.aborted ? 'Cancelled.' : err.message;
        this.log.warn(`install package: ${this.error}`);
      })
      .finally(() => {
        this.abort = null;
        this.progress = null;
      });
    return this.status();
  }

  /** Cancels a build, or deletes the finished package. */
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

  /** The project folder as core sees it (through /hostfs in the container). */
  private root(): string | null {
    const dir = projectDir();
    return dir ? onHost(dir) : null;
  }

  /** Maps is installed here and has its fonts (null without Maps). */
  private async mapAssets(): Promise<boolean | null> {
    if (!this.modules.isInstalled('maps')) return null;
    return !!(await stat(join(MODULE_DIRS.mapsAssets, 'fonts')).catch(() => null))?.isDirectory();
  }

  private async runtime(): Promise<InstallPackageStatus['runtime']> {
    if (process.env.OUTPOST_RUNTIME === 'processes') return 'processes';
    const image = await this.podman.containerImage('outpost-core').catch(() => null);
    return image ? 'containers' : 'source';
  }

  private async build(root: string, signal: AbortSignal): Promise<Meta> {
    const runtime = await this.runtime();
    const version = await readFile(PACKAGE_JSON, 'utf8')
      .then((t) => (JSON.parse(t) as { version?: string }).version ?? null)
      .catch(() => null);
    const arch = process.arch;

    // what goes in
    const items = await this.projectItems(root);
    if (runtime === 'processes') {
      for (const dir of ['.runtime/node', '.runtime/bin']) items.push(...(await walk(root, dir)));
      const stamp = await fileItem(root, '.runtime/build.stamp');
      if (stamp) items.push(stamp);
      for (const dir of await builtDirs(root)) items.push(...(await walk(root, dir)));
    }
    const assets = await walk(MODULE_DIRS.mapsAssets, '.', 'offline/maps-assets').catch(() => [] as Item[]);
    items.push(...assets.filter((i) => /^offline\/maps-assets\/(fonts|sprites)\//.test(i.name)));
    const image = runtime === 'containers' ? await this.podman.containerImage('outpost-core') : null;
    const imageTag = image ? image.name.slice(image.name.lastIndexOf(':') + 1) : '';
    const buildStamp = runtime === 'processes' ? (await readFile(join(root, '.runtime/build.stamp'), 'utf8').catch(() => '')).trim() : '';

    const total = items.reduce((n, i) => n + i.size, 0) + (image?.size ?? 0);
    this.estimate = total;
    await mkdir(OUT_DIR, { recursive: true });
    const fs = await statfs(OUT_DIR);
    if (fs.bavail * fs.bsize < total + MARGIN) {
      throw new Error(`Not enough free space for the package: it needs about ${gb(total + MARGIN)} next to the data, ${gb(fs.bavail * fs.bsize)} are free.`);
    }

    const fileName = `outpost-${version ?? 'dev'}-${runtime}-${arch}.zip`;
    const part = join(OUT_DIR, `${fileName}.part`);
    // the old package goes first: two would need twice the room
    for (const f of await readdir(OUT_DIR)) if (f.endsWith('.zip')) await rm(join(OUT_DIR, f), { force: true });
    await rm(META, { force: true });
    this.meta = null;

    let done = 0;
    const onBytes = (n: number) => {
      done += n;
      this.progress = total ? Math.min(0.99, done / total) : null;
    };
    const zip = await ZipWriter.create(part);
    try {
      const manifest = [
        '# Outpost install package (System screen, "Install on another device").',
        `OUTPOST_VERSION=${version ?? ''}`,
        `CREATED=${new Date().toISOString()}`,
        `RUNTIME=${runtime}`,
        `ARCH=${arch}`,
        `OUTPOST_TAG=${imageTag}`,
        `BUILD_STAMP=${buildStamp}`,
        '',
      ].join('\n');
      await zip.addBuffer('.outpost-package', Buffer.from(manifest));
      await zip.addBuffer('INSTALL-OFFLINE.txt', Buffer.from(installText(runtime, arch, version)));
      for (const item of items) {
        if (signal.aborted) throw new Error('cancelled');
        if (item.kind === 'symlink') {
          await zip.addSymlink(item.name, item.source, item.mtime);
        } else if (item.name === '.git/config') {
          await zip.addBuffer(item.name, Buffer.from(sanitizeGitConfig(await readFile(item.source, 'utf8'))), { mode: 0o644 });
          onBytes(item.size);
        } else {
          await zip.addFile(item.name, item.source, { mode: item.mode, compress: item.compress, mtime: item.mtime }, signal, onBytes);
        }
      }
      if (image) {
        // the core image as `podman load` reads it (install.sh, lib/images.sh)
        const stream = await this.podman.exportImage(image.name);
        await zip.addStream('images/outpost-core.tar', stream, { compress: true }, signal, onBytes);
      }
      await zip.close();
    } catch (err) {
      await zip.abort();
      await rm(part, { force: true });
      throw err;
    }
    const size = (await stat(part)).size;
    await rename(part, join(OUT_DIR, fileName));
    const mapAssets = this.modules.isInstalled('maps') ? assets.some((i) => i.name.startsWith('offline/maps-assets/fonts/')) : null;
    const meta: Meta = { fileName, size, createdAt: Date.now(), version, runtime, arch, mapAssets };
    await writeFile(META, JSON.stringify(meta), { mode: 0o600 });
    this.log.log(`install package ready: ${fileName} (${gb(size)})`);
    return meta;
  }

  /** The tracked files (local changes included) and .git, credentials out. */
  private async projectItems(root: string): Promise<Item[]> {
    let tracked;
    try {
      tracked = await readGitIndex(join(root, '.git/index'));
    } catch (err) {
      throw new Error(`The project folder is not a git checkout Outpost can read (${(err as Error).message}).`);
    }
    const items: Item[] = [];
    for (const e of tracked) {
      if (e.mode === 0o160000) continue; // submodule
      if (NEVER.test(e.path) && !NEVER_KEEP.test(e.path)) continue;
      const item = await fileItem(root, e.path);
      if (item) items.push(item);
    }
    const git = await walk(root, '.git');
    for (const i of git) {
      if (/\.lock$/.test(i.name)) continue;
      // git's objects are zlib-compressed already
      if (i.name.startsWith('.git/objects/')) i.compress = false;
      items.push(i);
    }
    return items;
  }
}

function gb(n: number): string {
  return n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`;
}

/** One file or symlink under ROOT by its relative path; null if missing. */
async function fileItem(root: string, rel: string, as = rel): Promise<Item | null> {
  const source = join(root, rel);
  const st = await lstat(source).catch(() => null);
  if (!st) return null;
  if (st.isSymbolicLink()) return { name: as, source: await readlink(source), kind: 'symlink', mode: 0o777, size: 0, mtime: st.mtime, compress: false };
  if (!st.isFile()) return null;
  return { name: as, source, kind: 'file', mode: st.mode & 0o777, size: st.size, mtime: st.mtime, compress: !STORED.test(rel) };
}

/** Every file and symlink under ROOT/DIR (symlinks kept, not followed), named under PREFIX. */
async function walk(root: string, dir: string, prefix = dir): Promise<Item[]> {
  const out: Item[] = [];
  const base = join(root, dir);
  const visit = async (abs: string) => {
    const entries = await readdir(abs, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const full = join(abs, e.name);
      const rel = relative(base, full).split('\\').join('/');
      const name = prefix === '.' ? rel : `${prefix}/${rel}`;
      if (e.isDirectory()) {
        // caches the new device rebuilds itself
        if (e.name === '.cache' || e.name === '.turbo') continue;
        await visit(full);
      } else {
        if (NEVER.test(name) && !NEVER_KEEP.test(name)) continue;
        const item = await fileItem(base, rel, name);
        if (item) out.push(item);
      }
    }
  };
  await visit(base);
  return out;
}

/** Process mode: node_modules and the built output of every workspace. */
async function builtDirs(root: string): Promise<string[]> {
  const dirs = ['node_modules'];
  for (const group of ['apps', 'packages']) {
    for (const ws of await readdir(join(root, group), { withFileTypes: true }).catch(() => [])) {
      if (!ws.isDirectory()) continue;
      for (const sub of ['node_modules', 'dist']) {
        const st = await lstat(join(root, group, ws.name, sub)).catch(() => null);
        if (st?.isDirectory()) dirs.push(`${group}/${ws.name}/${sub}`);
      }
    }
  }
  return dirs;
}

/** .git/config without credentials: user:token@ in URLs, extraheader lines. */
export function sanitizeGitConfig(text: string): string {
  return text
    .split('\n')
    .filter((line) => !/^\s*extraheader\s*=/i.test(line))
    .map((line) => line.replace(/([a-z][a-z0-9+.-]*:\/\/)[^@/\s]+@/gi, '$1'))
    .join('\n');
}

function installText(runtime: InstallPackageStatus['runtime'], arch: string, version: string | null): string {
  const device = arch === 'arm64' ? 'a 64-bit ARM device (Raspberry Pi 4 or 5 with 64-bit Raspberry Pi OS)' : 'a 64-bit x86 Linux machine';
  const how =
    runtime === 'containers'
      ? `It runs in containers, like the device it was made on: Podman must be installed on the new device
(sudo apt-get install podman podman-compose, which needs internet once), or install it without
containers: ./install.sh --processes (that needs internet to download Node.js and build).`
      : runtime === 'processes'
        ? `It runs without containers, like the device it was made on: Node.js, the tools and the built app
are inside, nothing has to be downloaded. Network (the hotspot) also needs the packages iw and
ieee-data (sudo apt-get install iw ieee-data).`
        : `It holds the project files only: the installer downloads the images or builds them (needs internet).`;
  return `Outpost ${version ?? ''} install package
==============================

This is a copy of an Outpost installation without its data: no accounts, notes, maps, books or
files. It is made for ${device}.

${how}

To install, as your normal user (not root):

    unzip outpost-*.zip -d ~/outpost     (or copy the unpacked folder there)
    cd ~/outpost
    ./install.sh

The installer asks which modules to install and where the data goes, like on any new install.
Then open the address it prints and create the admin account with the setup code it shows.
Map regions and books are not inside: download them in Maps and Library, or bring them over with
Sync (pair the two outposts, or use a USB bundle).

More: docs/02-installation/01-install.md ("From an install package").
`;
}
