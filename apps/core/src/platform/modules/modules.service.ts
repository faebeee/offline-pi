import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PodmanService } from './podman.service';
import { ModuleStatus } from './module-status.dto';
import { loadModules, Module } from './registry';
import { RuntimeService } from '../runtime/runtime.service';

const DATA_DIR = process.env.DATA_DIR ?? join(process.cwd(), 'data');
const STATE_FILE = join(DATA_DIR, 'modules.json');

/**
 * What a domain tells about a module core serves itself (inCore): the state
 * of the process it runs for it (kiwix-serve), and how to start and stop it
 * from the dashboard. Without start/stop the module is always on while
 * installed.
 */
export interface InCoreModule {
  state(): { state: string; health: string | null };
  start?(): Promise<void>;
  stop?(): Promise<void>;
}

function installedIds(): Set<string> {
  const list = (process.env.MODULES ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return new Set(list);
}


/**
 * The desired/actual state of every module: which are installed, switched on
 * or off (persisted to CORE_DATA_DIR/modules.json so a reboot doesn't start
 * something the user stopped), and their container's live state (from
 * RuntimeService). Starts and stops go through PodmanService, by container
 * name (outpost-<service>).
 */
@Injectable()
export class ModulesService implements OnModuleInit {
  private readonly logger = new Logger(ModulesService.name);
  /** every manifest, core included, nav order */
  modules: Module[] = [];
  private installed = new Set<string>();
  private off = new Set<string>();
  private busy = new Map<string, 'start' | 'stop'>();
  private errors = new Map<string, string>();
  private inCore = new Map<string, InCoreModule>();

  constructor(
    private readonly podman: PodmanService,
    private readonly runtime: RuntimeService,
  ) {}

  async onModuleInit() {
    this.modules = await loadModules();
    this.installed = installedIds();
    this.off = await this.loadOff();
    void this.reconcile();
  }

  /**
   * A domain serving module ID inside core says how its process is doing
   * and how to start and stop it (see InCoreModule). Brought into its
   * desired state at once.
   */
  attach(id: string, handler: InCoreModule): void {
    this.inCore.set(id, handler);
    const m = this.get(id);
    if (m && this.installed.has(id) && this.modules.length) void this.apply(m).catch((err) => this.logger.warn(`${id}: ${(err as Error).message}`));
  }

  /** The /svc/<path> of an installed module core serves itself without a process behind it (Maps): its domain answers. */
  servedByCore(path: string): Module | undefined {
    return this.modules.find(
      (m) => m.inCore && !m.upstream && this.installedModule(m) && (path === m.svcPath.slice(0, -1) || path.startsWith(m.svcPath)),
    );
  }

  /** Module whose passthrough path (/svc/<path>) owns this request (installed and proxied, core excluded). */
  forPath(path: string): Module | undefined {
    return this.modules.find(
      (m) => this.installed.has(m.id) && m.upstream && (path === m.svcPath.slice(0, -1) || path.startsWith(m.svcPath)),
    );
  }

  get(id: string): Module | undefined {
    return this.modules.find((m) => m.id === id);
  }

  isInstalled(id: string): boolean {
    const m = this.get(id);
    return !!m && this.installedModule(m);
  }

  /**
   * An optional module: chosen in install.sh (MODULES). A screen core serves
   * itself: always, unless its manifest `requires` settings that are unset
   * (e.g. the Assistant without ASSISTANT_OLLAMA_URL): then it is hidden.
   */
  private installedModule(m: Module): boolean {
    return m.optional ? this.installed.has(m.id) : this.missing(m).length === 0;
  }

  /** The module's container runs (core itself, and its screens, always do). */
  isRunning(id: string): boolean {
    const m = this.get(id);
    if (!m) return false;
    if (!m.optional) return this.isInstalled(id);
    return this.isInstalled(id) && !this.off.has(m.id) && this.containerState(m).state === 'running';
  }

  /** requires[] entries that are still unset: a module can't start without them. */
  missing(m: Module): string[] {
    return m.requires.filter((key) => !process.env[key]);
  }

  private containerState(m: Module): { state: string; health: string | null } {
    if (m.inCore) {
      if (!this.installedModule(m)) return { state: 'missing', health: null };
      const h = this.inCore.get(m.id);
      if (h) return h.state();
      // a domain without a process of its own: running with core
      return { state: this.off.has(m.id) ? 'exited' : 'running', health: null };
    }
    const c = this.runtime.containers.list.find((x) => x.service === m.service || x.name === m.containerName);
    if (!c) return { state: 'missing', health: null };
    return { state: c.state, health: c.health };
  }

  list(): ModuleStatus[] {
    return this.modules.map((m) => {
      const installed = this.installedModule(m);
      const { state, health } = this.containerState(m);
      return {
        id: m.id,
        num: m.num,
        label: m.label,
        icon: m.icon,
        description: m.description,
        path: m.path,
        optional: m.optional,
        nav: m.nav,
        adminOnly: m.adminOnly,
        container: m.inCore ? 'outpost-core' : m.containerName,
        inCore: m.inCore,
        controllable: m.optional && (!m.inCore || !!(this.inCore.get(m.id)?.start && this.inCore.get(m.id)?.stop)),
        installed,
        enabled: installed && !this.off.has(m.id),
        busy: this.busy.get(m.id) ?? null,
        missing: this.missing(m),
        state,
        health,
        error: this.errors.get(m.id) ?? null,
      };
    });
  }

  async start(id: string): Promise<ModuleStatus> {
    return this.act(id, 'start');
  }

  async stop(id: string): Promise<ModuleStatus> {
    return this.act(id, 'stop');
  }

  private async act(id: string, action: 'start' | 'stop'): Promise<ModuleStatus> {
    const m = this.modules.find((x) => x.id === id);
    if (!m) throw new Error(`unknown module "${id}"`);
    if (!m.optional) throw new Error(`${m.label} is always on`);
    if (!this.installed.has(m.id)) throw new Error(`${m.label} is not installed: run ./install.sh`);
    const handler = this.inCore.get(m.id);
    if (m.inCore && !handler?.[action]) throw new Error(`${m.label} is part of core and always on`);
    if (action === 'start') {
      const missing = this.missing(m);
      if (missing.length) throw new Error(`${m.label} is not configured (${missing.join(', ')}): run ./install.sh`);
    }

    action === 'start' ? this.off.delete(m.id) : this.off.add(m.id);
    await this.saveOff();

    this.busy.set(m.id, action);
    this.errors.delete(m.id);
    try {
      if (m.inCore) await handler![action]!();
      else {
        await this.podman.run(m.containerName, action);
        await this.runtime.refresh();
      }
    } catch (err) {
      const message = (err as Error).message;
      this.errors.set(m.id, message);
      this.busy.delete(m.id);
      throw new Error(message);
    }
    this.busy.delete(m.id);
    return this.list().find((x) => x.id === m.id)!;
  }

  /**
   * Brings every installed module to its desired (switched on/off) state,
   * dependsOn first, so a module never comes up before one it needs.
   */
  async reconcile(): Promise<void> {
    await this.podman.ready;
    const order = this.dependencyOrder();
    for (const m of order) {
      if (!this.installed.has(m.id)) continue;
      try {
        await this.apply(m);
      } catch (err) {
        this.logger.warn(`${m.id}: ${(err as Error).message}`);
      }
    }
    await this.runtime.refresh();
  }

  /** One installed module into its desired state: its container, or the process its domain runs. */
  private async apply(m: Module): Promise<void> {
    const wantOn = !this.off.has(m.id) && !this.missing(m).length;
    if (m.inCore) {
      const h = this.inCore.get(m.id);
      if (wantOn) await h?.start?.();
      else await h?.stop?.();
      return;
    }
    if (wantOn) await this.podman.run(m.containerName, 'start');
    else if (this.off.has(m.id)) await this.podman.run(m.containerName, 'stop');
  }

  private dependencyOrder(): Module[] {
    const byId = new Map(this.modules.map((m) => [m.id, m]));
    const seen = new Set<string>();
    const order: Module[] = [];
    const visit = (m: Module) => {
      if (seen.has(m.id)) return;
      seen.add(m.id);
      for (const dep of m.dependsOn) {
        const d = byId.get(dep);
        if (d) visit(d);
      }
      order.push(m);
    };
    for (const m of this.modules) visit(m);
    return order;
  }

  private async loadOff(): Promise<Set<string>> {
    try {
      const raw = await readFile(STATE_FILE, 'utf8');
      const json = JSON.parse(raw) as { off?: string[] };
      return new Set(json.off ?? []);
    } catch {
      return new Set();
    }
  }

  private async saveOff(): Promise<void> {
    try {
      await mkdir(DATA_DIR, { recursive: true });
      await writeFile(STATE_FILE, JSON.stringify({ off: [...this.off] }), 'utf8');
    } catch (err) {
      this.logger.warn(`could not save ${STATE_FILE}: ${(err as Error).message}`);
    }
  }
}
