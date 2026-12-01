import { BadRequestException, Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseIntPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { ActivityStore } from '../../../platform/activity/activity.store';
import type { Request } from 'express';
import { ApiHeader, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../platform/auth/current-user.decorator';
import type { SessionUser } from '../../../platform/auth/auth.service';
import { assertControl, assertCsrf } from '../../../platform/http/control-guard';
import { BoardPost, BoardStatus, CreatePostRequest, POST_KINDS, type PostKind, UpdatePostRequest } from '../domain/board.dto';
import { BoardStore } from '../infrastructure/board.store';

/**
 * Domain "board": the notice board of everyone on the Pi's network
 * (notices, needs, offers, check-ins). Core keeps it itself
 * (CORE_DATA_DIR/board.json), there is no container.
 * Anyone may post and mark done; changing or deleting a post is for whoever
 * posted it or an admin; pinning is a control action (admin only).
 */
@ApiTags('board')
@Controller('api/board')
export class BoardController {
  constructor(
    private readonly board: BoardStore,
    private readonly activity: ActivityStore,
  ) {}

  /** Number of posts per kind, open and done. */
  @Get('status')
  status(): BoardStatus {
    return this.board.status();
  }

  /** Every post: pinned first, done last, newest change first. */
  @Get('posts')
  @ApiQuery({ name: 'kind', required: false, enum: POST_KINDS })
  @ApiQuery({ name: 'includeDone', required: false, type: Boolean })
  posts(
    @Query('kind') kind?: string,
    @Query('includeDone') includeDone?: string,
    @CurrentUser() user?: SessionUser,
  ): BoardPost[] {
    if (kind && !POST_KINDS.includes(kind as PostKind)) throw new BadRequestException(`unknown kind "${kind}"`);
    return this.board.list((kind || undefined) as PostKind | undefined, includeDone !== 'false', user);
  }

  /** Add a post. */
  @Post('posts')
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  create(
    @Body() body: CreatePostRequest,
    @Headers('x-pi-monitor') piMonitor: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
  ): Promise<BoardPost> {
    assertCsrf(piMonitor);
    return this.board.create(body, user);
  }

  /** Change a post (whoever posted it, or an admin), mark it done (anyone), or pin it (admin only). */
  @Patch('posts/:id')
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async update(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpdatePostRequest,
    @Headers('x-pi-monitor') piMonitor: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
    @Req() req: Request,
  ): Promise<BoardPost> {
    if (body.pinned !== undefined) assertControl(piMonitor, user);
    else assertCsrf(piMonitor);
    const post = await this.board.update(id, body, user);
    if (body.pinned !== undefined) this.activity.record(req, body.pinned ? 'board.pin' : 'board.unpin', post.title);
    return post;
  }

  /** Delete a post (whoever posted it, or an admin). */
  @Delete('posts/:id')
  @HttpCode(204)
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async remove(
    @Param('id', ParseIntPipe) id: number,
    @Headers('x-pi-monitor') piMonitor: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
    @Req() req: Request,
  ): Promise<void> {
    assertCsrf(piMonitor);
    const title = this.board.list(undefined, true, user).find((p) => p.id === id)?.title ?? `#${id}`;
    await this.board.remove(id, user);
    this.activity.record(req, 'board.delete', title);
  }
}
