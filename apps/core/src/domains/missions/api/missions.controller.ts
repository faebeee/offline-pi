import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Req } from '@nestjs/common';
import { ActivityStore } from '../../../platform/activity/activity.store';
import { JournalStore } from '../../../platform/journal/journal.store';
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
    private readonly journal: JournalStore,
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
  async create(@Body() body: CreateMissionRequest, @Headers('x-pi-monitor') pm: string | undefined, @CurrentUser() user: SessionUser | undefined, @Req() req: Request): Promise<Mission> {
    assertCsrf(pm);
    const m = await this.missions.create(body, user);
    this.journal.record(req, { kind: 'mission.created', title: m.title, detail: m.status, ref: `mission:${m.id}`, link: `/missions?id=${m.id}` });
    return m;
  }

  /** A copy as the start of a similar mission (times, status and done marks reset). */
  @Post(':id/duplicate')
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async duplicate(@Param('id', ParseUUIDPipe) id: string, @Headers('x-pi-monitor') pm: string | undefined, @CurrentUser() user: SessionUser | undefined, @Req() req: Request): Promise<Mission> {
    assertCsrf(pm);
    const m = await this.missions.duplicate(id, user);
    this.journal.record(req, { kind: 'mission.created', title: m.title, detail: m.status, ref: `mission:${m.id}`, link: `/missions?id=${m.id}` });
    return m;
  }

  /** Change fields; a list given replaces the whole list. */
  @Patch(':id')
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateMissionRequest,
    @Headers('x-pi-monitor') pm: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
    @Req() req: Request,
  ): Promise<Mission> {
    assertCsrf(pm);
    const before = this.missions.get(id, user).status;
    const m = await this.missions.update(id, body, user);
    const ref = `mission:${m.id}`;
    const link = `/missions?id=${m.id}`;
    if (m.status !== before) {
      const tone = m.status === 'active' ? 'cau' : m.status === 'done' ? 'ok' : 'info';
      this.journal.record(req, { kind: 'mission.status', title: m.title, detail: m.status, ref, link, tone });
    } else this.journal.record(req, { kind: 'mission.updated', title: m.title, detail: m.status, ref, link });
    return m;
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
    this.journal.record(req, { kind: 'mission.deleted', title, ref: `mission:${id}` });
  }
}
