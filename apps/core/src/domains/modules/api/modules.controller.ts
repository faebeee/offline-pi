import { ConflictException, Controller, Get, Headers, HttpCode, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { ActivityStore } from '../../../platform/activity/activity.store';
import type { Request } from 'express';
import { ApiHeader, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../platform/auth/current-user.decorator';
import type { SessionUser } from '../../../platform/auth/auth.service';
import { assertControl } from '../../../platform/http/control-guard';
import { ModuleActionResult, ModulesOverview } from '../../../platform/modules/module-status.dto';
import { ModulesService } from '../../../platform/modules/modules.service';
import { PodmanService } from '../../../platform/modules/podman.service';

/**
 * Domain "modules": which modules are installed, switched on and running
 * (home page tiles and switches, the nav), and starting/stopping them. The
 * socket gives full control over the user's Podman, so this only ever
 * starts/stops a module container, and requires the X-Pi-Monitor header so
 * another site can't trigger it with a simple form post (CSRF), plus an
 * logged-in admin.
 */
@ApiTags('modules')
@Controller('api/modules')
export class ModulesController {
  constructor(
    private readonly modules: ModulesService,
    private readonly podman: PodmanService,
    private readonly activity: ActivityStore,
  ) {}

  /** controlError in detail (socket paths, Podman's message) for admins only. */
  @Get()
  list(@CurrentUser() user?: SessionUser): ModulesOverview {
    const reason = this.podman.unavailableReason;
    return {
      control: reason === null,
      controlError: reason === null ? null : user?.role === 'admin' ? reason : 'Modules can not be started or stopped right now. Ask an admin.',
      modules: this.modules.list(),
    };
  }

  /** Start or stop a module container; the choice survives reboots. */
  @Post(':id/:action')
  @HttpCode(200)
  @ApiParam({ name: 'action', enum: ['start', 'stop'] })
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async control(
    @Param('id') id: string,
    @Param('action') action: string,
    @Headers('x-pi-monitor') piMonitor: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
    @Req() req: Request,
  ): Promise<ModuleActionResult> {
    assertControl(piMonitor, user);
    if (action !== 'start' && action !== 'stop') throw new NotFoundException(`unknown action "${action}"`);

    if (!this.modules.get(id)) throw new NotFoundException(`unknown module "${id}"`);

    try {
      const module = action === 'start' ? await this.modules.start(id) : await this.modules.stop(id);
      this.activity.record(req, `modules.${action}`, this.modules.get(id)?.label ?? id);
      return { module };
    } catch (err) {
      throw new ConflictException((err as Error).message);
    }
  }
}
