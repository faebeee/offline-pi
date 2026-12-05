import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ActivityStore } from './activity/activity.store';
import { JournalStore } from './journal/journal.store';
import { SecurityGuard } from './http/security.guard';
import { TlsService } from './tls/tls.service';
import { AuthModule } from './auth/auth.module';
import { InstanceModule } from './instance/instance.module';
import { LogBuffer, coreLogBuffer } from './logging/log-buffer';
import { ModulesService } from './modules/modules.service';
import { PodmanService } from './modules/podman.service';
import { RuntimeService } from './runtime/runtime.service';
import { UpstreamService } from './upstream/upstream.service';

/**
 * The shared kernel every domain builds on: the module registry and their
 * desired/actual state (ModulesService), Podman control, the container and
 * socket sampler (RuntimeService), core's own log lines (LogBuffer, filled
 * by CoreLogger), and UpstreamService, through which a
 * domain talks to its module's container, and the accounts and logins
 * (AuthModule), and this instance's id and clock for sync (InstanceModule).
 * SecurityGuard puts the CSRF check on every change (http/security.guard.ts).
 * TlsService keeps the certificate for HTTPS (tls/tls.service.ts).
 * ActivityStore: who logged in and what admins did (activity/).
 * JournalStore: what happened to the shared content, for everyone (journal/).
 * No feature logic lives here.
 */
@Global()
@Module({
  imports: [AuthModule, InstanceModule],
  providers: [
    PodmanService,
    RuntimeService,
    ModulesService,
    UpstreamService,
    { provide: LogBuffer, useValue: coreLogBuffer },
    TlsService,
    ActivityStore,
    JournalStore,
    { provide: APP_GUARD, useClass: SecurityGuard },
  ],
  exports: [PodmanService, RuntimeService, ModulesService, UpstreamService, LogBuffer, AuthModule, InstanceModule, TlsService, ActivityStore, JournalStore],
})
export class PlatformModule {}
