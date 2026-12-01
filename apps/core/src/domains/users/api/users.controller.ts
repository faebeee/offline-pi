import { Body, ConflictException, Controller, Delete, Get, Headers, HttpCode, NotFoundException, Param, Patch, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { ActivityStore } from '../../../platform/activity/activity.store';
import { parseCookies, type SessionUser } from '../../../platform/auth/auth.service';
import { CurrentUser } from '../../../platform/auth/current-user.decorator';
import { SessionsStore, sessionTokens } from '../../../platform/auth/sessions.store';
import { UsersStore } from '../../../platform/auth/users.store';
import { assertAdmin, assertControl } from '../../../platform/http/control-guard';
import { Account, ActivityPage, ActivityQuery, CreateUserRequest, LoginSession, UpdateUserRequest } from '../domain/users.dto';
import { toAccount } from './auth.controller';

/** The accounts: admins only. */
@ApiTags('users')
@Controller('api/users')
export class UsersController {
  constructor(
    private readonly users: UsersStore,
    private readonly sessions: SessionsStore,
    private readonly activity: ActivityStore,
  ) {}

  /** Who logged in and what was done: newest first, page by page (before = the last seq). */
  @Get('activity')
  activityLog(@Query() q: ActivityQuery, @CurrentUser() user: SessionUser | undefined): ActivityPage {
    assertAdmin(user);
    return this.activity.list(q);
  }

  /** Every account, admins first. */
  @Get()
  list(@CurrentUser() user: SessionUser | undefined): Account[] {
    assertAdmin(user);
    return this.users.list().map(toAccount);
  }

  /** Add an account. */
  @Post()
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async create(
    @Body() body: CreateUserRequest,
    @Headers('x-pi-monitor') piMonitor: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
    @Req() req: Request,
  ): Promise<Account> {
    assertControl(piMonitor, user);
    const created = await this.users.create(body.username, body.password, body.role);
    this.activity.record(req, 'users.create', `${created.username} (${created.role})`);
    return toAccount(created);
  }

  /** Change an account's role or set a new password (which logs it out everywhere). */
  @Patch(':id')
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async update(
    @Param('id') id: string,
    @Body() body: UpdateUserRequest,
    @Headers('x-pi-monitor') piMonitor: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
    @Req() req: Request,
  ): Promise<Account> {
    assertControl(piMonitor, user);
    const before = this.users.byId(id);
    if (!before) throw new NotFoundException('No such account.');
    const from = before.role;
    if (body.role) await this.users.setRole(id, body.role);
    if (body.role && body.role !== from) this.activity.record(req, 'users.role', `${before.username} (${body.role})`);
    if (body.password) {
      await this.users.setPassword(id, body.password);
      await this.sessions.revokeUser(id);
      this.activity.record(req, 'users.password', before.username);
    }
    return toAccount(this.users.byId(id)!);
  }

  /** Delete an account (not your own, not the last admin); it is logged out. */
  @Delete(':id')
  @HttpCode(204)
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async remove(
    @Param('id') id: string,
    @Headers('x-pi-monitor') piMonitor: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
    @Req() req: Request,
  ): Promise<void> {
    assertControl(piMonitor, user);
    if (user?.id === id) throw new ConflictException("You can't delete your own account.");
    const name = this.users.byId(id)?.username ?? id;
    await this.users.remove(id);
    await this.sessions.revokeUser(id);
    this.activity.record(req, 'users.delete', name);
  }

  /** Where an account is logged in: one entry per browser or device, the last used first. */
  @Get(':id/sessions')
  logins(@Param('id') id: string, @CurrentUser() user: SessionUser | undefined, @Req() req: Request): LoginSession[] {
    assertAdmin(user);
    if (!this.users.byId(id)) throw new NotFoundException('No such account.');
    return this.sessions.list(id, sessionTokens(parseCookies(req.headers.cookie))).map((s) => ({
      ref: s.ref,
      device: s.device,
      ip: s.ip,
      createdAt: s.created,
      lastSeen: s.seen,
      current: s.current,
    }));
  }

  /** Log out one login of an account (a lost phone, a shared computer). */
  @Delete(':id/sessions/:ref')
  @HttpCode(204)
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async endLogin(
    @Param('id') id: string,
    @Param('ref') ref: string,
    @Headers('x-pi-monitor') piMonitor: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
    @Req() req: Request,
  ): Promise<void> {
    assertControl(piMonitor, user);
    if (!(await this.sessions.revokeRef(id, ref))) throw new NotFoundException('That login has already ended.');
    this.activity.record(req, 'users.end-login', this.users.byId(id)?.username ?? id);
  }

  /** Log an account out everywhere, except the browser asking (when it is its own). */
  @Delete(':id/sessions')
  @HttpCode(204)
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async endLogins(
    @Param('id') id: string,
    @Headers('x-pi-monitor') piMonitor: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
    @Req() req: Request,
  ): Promise<void> {
    assertControl(piMonitor, user);
    if (!this.users.byId(id)) throw new NotFoundException('No such account.');
    await this.sessions.revokeUser(id, user?.id === id ? sessionTokens(parseCookies(req.headers.cookie))[0] : undefined);
    this.activity.record(req, 'users.end-logins', this.users.byId(id)!.username);
  }
}
