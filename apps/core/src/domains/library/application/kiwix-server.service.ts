import { BeforeApplicationShutdown, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { join } from 'node:path';
import { ModulesService } from '../../../platform/modules/modules.service';
import { MODULE_BINS } from '../../../platform/storage/module-dirs';
import { ContentDir } from '../infrastructure/content-dir';
import { ProcessSupervisor } from '../infrastructure/process-supervisor';
import { LibraryFilesService } from './library-files.service';

/**
 * kiwix-serve as a child process of core: what the knowledge container
 * used to run. Attached to the module "knowledge", so the dashboard's
 * start/stop and modules.json (switched-off modules) apply to it, and the
 * module counts as running while kiwix-serve runs. Starting it prepares
 * the content folder (library.xml) and resumes the downloads of selected
 * books (KNOWLEDGE_AUTO_SYNC); stopping it stops them too.
 *
 * It listens on MODULES_BIND_ADDRESS (127.0.0.1) at the manifest's port
 * (KNOWLEDGE_PORT), with its URL root at /svc/library, so core's
 * passthrough and KiwixClient reach it as they reached the container.
 */
@Injectable()
export class KiwixServer implements OnModuleInit, BeforeApplicationShutdown {
  private readonly logger = new Logger('library');
  readonly supervisor: ProcessSupervisor;
  private starting: Promise<void> | null = null;

  constructor(
    private readonly modules: ModulesService,
    private readonly files: LibraryFilesService,
    private readonly content: ContentDir,
  ) {
    this.supervisor = new ProcessSupervisor({
      name: 'kiwix-serve',
      command: MODULE_BINS.kiwixServe,
      args: () => this.args(),
      logger: this.logger,
      healthUrl: () => `${this.upstream()}${this.urlRoot()}/`,
      pidFile: join(this.content.cacheDir, 'kiwix-serve.pid'),
    });
  }

  onModuleInit(): void {
    this.modules.attach('knowledge', {
      state: () => this.supervisor.state(),
      start: () => this.start(),
      stop: () => this.stop(),
    });
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.stop();
  }

  private module() {
    const m = this.modules.get('knowledge');
    if (!m?.upstream) throw new Error('The Library manifest has no port (portEnv/port).');
    return m;
  }

  private upstream(): string {
    return this.module().upstream!;
  }

  /** /svc/library: kiwix builds its links with core's passthrough prefix. */
  private urlRoot(): string {
    return this.module().svcPath.slice(0, -1);
  }

  private args(): string[] {
    const url = new URL(this.upstream());
    return [
      '--library',
      '--monitorLibrary',
      `--port=${url.port}`,
      `--address=${url.hostname}`,
      `--urlRootLocation=${this.urlRoot()}`,
      this.content.libraryFile,
    ];
  }

  /** Idempotent: core's reconcile and attach() may both call it. */
  start(): Promise<void> {
    const { state } = this.supervisor.state();
    if (!this.starting && (state === 'running' || state === 'restarting')) return Promise.resolve();
    if (!this.starting) {
      this.starting = (async () => {
        await this.files.prepare();
        await this.supervisor.start();
        await this.files.autoSync();
      })().finally(() => {
        this.starting = null;
      });
    }
    return this.starting;
  }

  async stop(): Promise<void> {
    if (this.starting) await this.starting.catch(() => undefined);
    await Promise.all([this.files.stopAll(), this.supervisor.stop()]);
  }
}
