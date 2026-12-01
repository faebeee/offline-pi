import { Body, ConflictException, Controller, Delete, Get, Headers, HttpCode, NotFoundException, Param, Patch, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { parseCookies, type SessionUser } from '../../../platform/auth/auth.service';
import { CurrentUser } from '../../../platform/auth/current-user.decorator';
import { SessionsStore, sessionTokens } from '../../../platform/auth/sessions.store';
import { UsersStore } from '../../../platform/auth/users.store';
import { assertAdmin, assertControl } from '../../../platform/http/control-guard';
import { Account, CreateUserRequest, LoginSession, UpdateUserRequest } from '../domain/users.dto';
import { toAccount } from './auth.controller';

/** The accounts: admins only. */
@ApiTags('users')
@Controller('api/users')
export class UsersController {
  constructor(
    private readonly users: UsersStore,
    private readonly sessions: SessionsStore,
  ) {}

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
  ): Promise<Account> {
    assertControl(piMonitor, user);
    return toAccount(await this.users.create(body.username, body.password, body.role));
  }

  /** Change an account's role or set a new password (which logs it out everywhere). */
  @Patch(':id')
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async update(
    @Param('id') id: string,
    @Body() body: UpdateUserRequest,
    @Headers('x-pi-monitor') piMonitor: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
  ): Promise<Account> {
    assertControl(piMonitor, user);
    if (!this.users.byId(id)) throw new NotFoundException('No such account.');
    if (body.role) await this.users.setRole(id, body.role);
    if (body.password) {
      await this.users.setPassword(id, body.password);
      await this.sessions.revokeUser(id);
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
  ): Promise<void> {
    assertControl(piMonitor, user);
    if (user?.id === id) throw new ConflictException("You can't delete your own account.");
    await this.users.remove(id);
    await this.sessions.revokeUser(id);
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
  ): Promise<void> {
    assertControl(piMonitor, user);
    if (!(await this.sessions.revokeRef(id, ref))) throw new NotFoundException('That login has already ended.');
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
  }
}
