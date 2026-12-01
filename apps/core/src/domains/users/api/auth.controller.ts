import { Body, ConflictException, Controller, ForbiddenException, Get, Headers, HttpCode, Ip, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { ActivityStore } from '../../../platform/activity/activity.store';
import type { SessionUser } from '../../../platform/auth/auth.service';
import { AuthService, parseCookies } from '../../../platform/auth/auth.service';
import { CurrentUser } from '../../../platform/auth/current-user.decorator';
import { LoginBrake } from '../../../platform/auth/login-brake';
import { DUMMY_HASH, verifyPassword } from '../../../platform/auth/password';
import { SECURE_SESSION_COOKIE, SESSION_COOKIE, SESSION_DAYS, sessionTokens } from '../../../platform/auth/sessions.store';
import { assertCsrf } from '../../../platform/http/control-guard';
import { Account, AuthState, ChangePasswordRequest, LoginRequest, SetupRequest } from '../domain/users.dto';

export function toAccount(u: SessionUser & { createdAt?: number }): Account {
  return { id: u.id, username: u.username, role: u.role, createdAt: u.createdAt ?? null };
}

/**
 * Logging in and out, and the first-run setup. Open without a login
 * (authMiddleware): state, setup, login, logout. Sessions are an httpOnly
 * cookie (SameSite=Strict, so no other site can use it).
 */
@ApiTags('auth')
@Controller('api/auth')
export class AuthController {
  /** logins and setup codes, per address (platform/auth/login-brake.ts) */
  private readonly brake = new LoginBrake();

  constructor(
    private readonly auth: AuthService,
    private readonly activity: ActivityStore,
  ) {}

  /** Whether the first-run setup is due, and who is logged in. */
  @Get('state')
  state(@Req() req: Request): AuthState {
    const user = this.auth.resolve(req.headers.cookie, undefined);
    const stored = user ? this.auth.users.byId(user.id) : undefined;
    return { setup: this.auth.users.needsSetup, user: user ? toAccount({ ...user, createdAt: stored?.createdAt }) : null };
  }

  /**
   * First run only: create the admin account and log in with it. Needs the
   * one-time setup code (CORE_DATA_DIR/setup.code, printed by install.sh and
   * start.sh); wrong codes count like wrong passwords.
   */
  @Post('setup')
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async setup(
    @Body() body: SetupRequest,
    @Headers('x-pi-monitor') piMonitor: string | undefined,
    @Ip() ip: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthState> {
    assertCsrf(piMonitor);
    if (!this.auth.users.needsSetup) throw new ConflictException('outpost is set up already: log in.');
    this.brake.attempt(ip);
    if (!this.auth.checkSetupCode(body.code)) {
      throw new ForbiddenException('Wrong setup code. It is shown at the end of ./install.sh and ./start.sh, or: ./manage.sh users setup-code');
    }
    const user = await this.auth.users.create(body.username, body.password, 'admin', true);
    this.brake.success(ip);
    await this.auth.setupDone();
    await this.startSession(req, res, user.id);
    this.activity.record(req, 'users.create', `${user.username} (admin, first run)`, user);
    return { setup: false, user: toAccount(user) };
  }

  /** Log in; sets the session cookie. */
  @Post('login')
  @HttpCode(200)
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async login(
    @Body() body: LoginRequest,
    @Headers('x-pi-monitor') piMonitor: string | undefined,
    @Ip() ip: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthState> {
    assertCsrf(piMonitor);
    this.brake.attempt(ip);
    const user = this.auth.users.byName(body.username);
    const ok = await verifyPassword(body.password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !ok) {
      this.activity.record(req, 'auth.login-failed', String(body.username ?? '').slice(0, 64), null);
      throw new UnauthorizedException('Wrong user name or password.');
    }
    this.brake.success(ip);
    await this.startSession(req, res, user.id);
    this.activity.record(req, 'auth.login', '', user);
    return { setup: false, user: toAccount(user) };
  }

  /** Log out: ends this session. */
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    if (req.user && !req.user.local) this.activity.record(req, 'auth.logout');
    for (const token of sessionTokens(parseCookies(req.headers.cookie))) await this.auth.sessions.revoke(token);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    if (req.secure) res.clearCookie(SECURE_SESSION_COOKIE, { path: '/', secure: true });
  }

  /** Change your own password; your other sessions end. */
  @Post('password')
  @HttpCode(204)
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async changePassword(
    @Body() body: ChangePasswordRequest,
    @Headers('x-pi-monitor') piMonitor: string | undefined,
    @CurrentUser() current: SessionUser | undefined,
    @Req() req: Request,
  ): Promise<void> {
    assertCsrf(piMonitor);
    const user = current && !current.local ? this.auth.users.byId(current.id) : undefined;
    if (!user) throw new UnauthorizedException('Log in first.');
    if (!(await verifyPassword(body.current, user.passwordHash))) throw new UnauthorizedException('The current password is wrong.');
    await this.auth.users.setPassword(user.id, body.password);
    await this.auth.sessions.revokeUser(user.id, sessionTokens(parseCookies(req.headers.cookie))[0]);
    this.activity.record(req, 'auth.password');
  }

  /** Over HTTPS the Secure cookie (SECURE_SESSION_COOKIE), over HTTP the plain one. */
  private async startSession(req: Request, res: Response, userId: string): Promise<void> {
    const token = await this.auth.sessions.create(userId, { userAgent: req.headers['user-agent'], ip: req.socket.remoteAddress });
    res.cookie(req.secure ? SECURE_SESSION_COOKIE : SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'strict',
      secure: req.secure,
      path: '/',
      maxAge: SESSION_DAYS * 86400_000,
    });
  }
}
