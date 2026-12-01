import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Req } from '@nestjs/common';
import { ActivityStore } from '../../../platform/activity/activity.store';
import type { Request } from 'express';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../platform/auth/current-user.decorator';
import type { SessionUser } from '../../../platform/auth/auth.service';
import { assertCsrf } from '../../../platform/http/control-guard';
import { CreateMissionRequest, Mission, MissionSummary, MissionWaypoint, UpdateMissionRequest } from '../domain/missions.dto';
import { MissionsStore } from '../infrastructure/missions.store';

/**
 * Domain "missions": mission plans (objective, briefing, waypoints,
 * timetable, team, checklist, comms, risks), kept by core itself
 * (CORE_DATA_DIR/missions.json), for every account. Deleting is for admins
 * and whoever created the mission. Live updates: socket namespace /missions.
 */
@ApiTags('missions')
@Controller('api/missions')
export class MissionsController {
  constructor(
    private readonly missions: MissionsStore,
    private readonly activity: ActivityStore,
  ) {}

  /** Every mission without its details: active first, then ready, planning, done, cancelled. */
  @Get()
  list(): MissionSummary[] {
    return this.missions.list();
  }

  /** The waypoints of every open mission (planning, ready, active), for the Maps screen. */
  @Get('waypoints')
  waypoints(): MissionWaypoint[] {
    return this.missions.waypoints();
  }

  /** One mission with everything. */
  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: SessionUser | undefined): Mission {
    return this.missions.get(id, user);
  }

  /** Start a new mission. */
  @Post()
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  create(@Body() body: CreateMissionRequest, @Headers('x-pi-monitor') pm: string | undefined, @CurrentUser() user: SessionUser | undefined): Promise<Mission> {
    assertCsrf(pm);
    return this.missions.create(body, user);
  }

  /** A copy as the start of a similar mission (times, status and done marks reset). */
  @Post(':id/duplicate')
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  duplicate(@Param('id', ParseUUIDPipe) id: string, @Headers('x-pi-monitor') pm: string | undefined, @CurrentUser() user: SessionUser | undefined): Promise<Mission> {
    assertCsrf(pm);
    return this.missions.duplicate(id, user);
  }

  /** Change fields; a list given replaces the whole list. */
  @Patch(':id')
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateMissionRequest,
    @Headers('x-pi-monitor') pm: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
  ): Promise<Mission> {
    assertCsrf(pm);
    return this.missions.update(id, body, user);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('x-pi-monitor') pm: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
    @Req() req: Request,
  ): Promise<void> {
    assertCsrf(pm);
    const title = this.missions.get(id, user).title || 'Untitled';
    await this.missions.remove(id, user);
    this.activity.record(req, 'missions.delete', title);
  }
}
