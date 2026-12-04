// Backups' contract: a zip of what can't be downloaded again, and
// restoring one (System screen, ./manage.sh backup / restore).
import { IsBoolean, IsOptional } from 'class-validator';

export class BackupRequest {
  /** also the shared folder (Files); can be large */
  @IsOptional()
  @IsBoolean()
  files?: boolean;
}

export class RestoreOutcome {
  ok!: boolean;
  /** ms */
  at!: number;
  /** why it failed (nothing was changed then) */
  error!: string | null;
  /** some shared files could not be written (the rest was restored) */
  warning!: string | null;
  /** ms, when the backup was made */
  created!: number | null;
  /** the outpost's name in the backup */
  instance!: string | null;
  /** the backup's shared files were restored too */
  files!: boolean;
  /** the replaced data, kept in CORE_DATA_DIR under this name */
  keptAs!: string | null;
  /** who asked for it */
  by!: string | null;
}

export class BackupStatus {
  /** none: no backup on the Pi; building: being made; ready: can be downloaded; failed: see error */
  state!: 'none' | 'building' | 'ready' | 'failed';
  /** 0 to 1 while building */
  progress!: number | null;
  /** e.g. outpost-backup-outpost-pi-2026-12-04-1530.zip */
  fileName!: string | null;
  /** bytes of the finished backup */
  size!: number | null;
  /** ms */
  createdAt!: number | null;
  /** the shared files are inside */
  files!: boolean;
  error!: string | null;
  /** bytes now in the data folder (accounts, notes, ...), about what a backup holds */
  coreBytes!: number;
  /** bytes in the shared folder */
  filesBytes!: number;
  /** core starts itself again after a restore is uploaded (false: run ./start.sh) */
  canRestart!: boolean;
  /** a restore is uploaded and waits for core's next start */
  restorePending!: boolean;
  /** the last restore, if any */
  lastRestore!: RestoreOutcome | null;
}

export class RestoreStaged {
  /** ms, when the backup was made */
  created!: number;
  version!: string | null;
  instance!: string | null;
  /** the backup holds shared files */
  files!: boolean;
  /** core restarts now and applies it; false: restart it (./start.sh) */
  restarting!: boolean;
}
