import { Controller, Delete, Get, Headers, HttpCode, Post, Req, Res } from '@nestjs/common';
import { ApiExcludeEndpoint, ApiHeader, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import type { SessionUser } from '../../../platform/auth/auth.service';
import { CurrentUser } from '../../../platform/auth/current-user.decorator';
import { assertControl } from '../../../platform/http/control-guard';
import { AdminOnly } from '../../../platform/http/security.guard';
import { PackageService } from '../application/package.service';
import { InstallPackageStatus } from '../domain/package.dto';

/**
 * "Install on another device" (System screen): a zip of this Outpost
 * without its data, with what the installer would download, for a device
 * without internet. Admins only.
 */
@ApiTags('system')
@AdminOnly()
@Controller('api/system/package')
export class PackageController {
  constructor(private readonly packages: PackageService) {}

  /** The install package: none, being made (with progress), ready or failed. */
  @Get()
  status(): Promise<InstallPackageStatus> {
    return this.packages.status();
  }

  /** Makes a new install package (replaces the old one); progress through GET. */
  @Post()
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  start(
    @Headers('x-pi-monitor') piMonitor: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
    @Req() req: Request,
  ): Promise<InstallPackageStatus> {
    assertControl(piMonitor, user);
    return this.packages.start(req);
  }

  /** Cancels a package being made, or deletes the finished one (frees the disk). */
  @Delete()
  @HttpCode(204)
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async remove(@Headers('x-pi-monitor') piMonitor: string | undefined, @CurrentUser() user: SessionUser | undefined): Promise<void> {
    assertControl(piMonitor, user);
    await this.packages.remove();
  }

  /** The zip itself (a plain download link; range requests resume it). */
  @Get('download')
  @ApiExcludeEndpoint()
  download(@Res() res: Response): void {
    const f = this.packages.file();
    res.setHeader('Cache-Control', 'no-store');
    res.download(f.path, f.name, { dotfiles: 'allow' });
  }
}
