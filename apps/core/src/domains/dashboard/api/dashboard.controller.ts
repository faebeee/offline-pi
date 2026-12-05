import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { SessionUser } from '../../../platform/auth/auth.service';
import { CurrentUser } from '../../../platform/auth/current-user.decorator';
import { DashboardService } from '../application/dashboard.service';
import { Dashboard } from '../domain/dashboard.dto';

/**
 * Domain "dashboard": the home screen's digest of what matters now (what
 * needs a look, the board, missions, supplies, notes). Read only; every
 * account may read it and gets what that account may open.
 */
@ApiTags('dashboard')
@Controller('api/dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  /** What needs a look, pinned and new posts, open missions, urgent supplies and recent notes. */
  @Get()
  get(@CurrentUser() user?: SessionUser): Dashboard {
    return this.dashboard.get(user);
  }
}
