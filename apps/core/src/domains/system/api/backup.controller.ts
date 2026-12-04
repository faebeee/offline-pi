import { Body, Controller, Delete, Get, Headers, HttpCode, Post, Put, Req, Res, UnsupportedMediaTypeException } from '@nestjs/common';
import { ApiExcludeEndpoint, ApiHeader, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import type { SessionUser } from '../../../platform/auth/auth.service';
import { CurrentUser } from '../../../platform/auth/current-user.decorator';
import { assertControl } from '../../../platform/http/control-guard';
import { AdminOnly } from '../../../platform/http/security.guard';
import { BackupService } from '../application/backup.service';
import { BackupRequest, BackupStatus, RestoreStaged } from '../domain/backup.dto';

/**
 * Backups (System screen, ./manage.sh backup / restore): a zip of the
 * accounts, notes, missions, places and the rest core keeps, optionally
 * with the shared files; restoring one. Admins only.
 */
@ApiTags('system')
@AdminOnly()
@Controller('api/system/backup')
export class BackupController {
  constructor(private readonly backups: BackupService) {}

  /** The backup on the Pi (none, being made, ready, failed), the data's size and the last restore. */
  @Get()
  status(): Promise<BackupStatus> {
    return this.backups.status();
  }

  /** Makes a new backup (replaces the old one); progress through GET. */
  @Post()
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  start(
    @Body() body: BackupRequest,
    @Headers('x-pi-monitor') piMonitor: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
    @Req() req: Request,
  ): Promise<BackupStatus> {
    assertControl(piMonitor, user);
    return this.backups.start(req, body.files === true);
  }

  /** Cancels a backup being made, or deletes the finished one. */
  @Delete()
  @HttpCode(204)
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async remove(@Headers('x-pi-monitor') piMonitor: string | undefined, @CurrentUser() user: SessionUser | undefined): Promise<void> {
    assertControl(piMonitor, user);
    await this.backups.remove();
  }

  /** The zip itself (a plain download link). */
  @Get('download')
  @ApiExcludeEndpoint()
  download(@Res() res: Response): void {
    const f = this.backups.file();
    res.setHeader('Cache-Control', 'no-store');
    res.download(f.path, f.name, { dotfiles: 'allow' });
  }

  /**
   * Restore: the backup zip as the raw request body
   * (application/octet-stream). Checked, then applied at core's next
   * start; core restarts itself when it can (`restarting`).
   */
  @Put('restore')
  @ApiExcludeEndpoint()
  async restore(
    @Req() req: Request,
    @Headers('x-pi-monitor') piMonitor: string | undefined,
    @Headers('content-type') type: string | undefined,
    @Headers('content-length') length: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
  ): Promise<RestoreStaged> {
    assertControl(piMonitor, user);
    if (type?.includes('json')) throw new UnsupportedMediaTypeException('Send the backup as application/octet-stream.');
    const n = length && /^\d+$/.test(length) ? Number(length) : null;
    return this.backups.stageRestore(req, n, user, req.socket.remoteAddress?.replace(/^::ffff:/, '') ?? null);
  }

  /** Drops an uploaded restore that waits for a restart. */
  @Delete('restore')
  @HttpCode(204)
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async cancelRestore(@Headers('x-pi-monitor') piMonitor: string | undefined, @CurrentUser() user: SessionUser | undefined): Promise<void> {
    assertControl(piMonitor, user);
    await this.backups.cancelRestore();
  }
}
