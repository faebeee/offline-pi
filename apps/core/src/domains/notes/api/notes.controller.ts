import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Req } from '@nestjs/common';
import { ActivityStore } from '../../../platform/activity/activity.store';
import { JournalStore } from '../../../platform/journal/journal.store';
import type { Request } from 'express';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../platform/auth/current-user.decorator';
import type { SessionUser } from '../../../platform/auth/auth.service';
import { assertCsrf } from '../../../platform/http/control-guard';
import { CreateNoteRequest, Note, NoteSummary, UpdateNoteRequest } from '../domain/notes.dto';
import { NotesStore } from '../infrastructure/notes.store';

/**
 * Domain "notes": nested notes with a rich-text body, kept by core itself
 * (CORE_DATA_DIR/notes.json), for every account. Deleting is for admins and
 * whoever created the note. Live updates: socket namespace /notes.
 */
@ApiTags('notes')
@Controller('api/notes')
export class NotesController {
  constructor(
    private readonly notes: NotesStore,
    private readonly activity: ActivityStore,
    private readonly journal: JournalStore,
  ) {}

  /** Every note without its body (the tree: parentId), by title. */
  @Get()
  list(): NoteSummary[] {
    return this.notes.list();
  }

  /** One note with its body. */
  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: SessionUser | undefined): Note {
    return this.notes.get(id, user);
  }

  /** Add a note (inside another one with parentId). */
  @Post()
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async create(@Body() body: CreateNoteRequest, @Headers('x-pi-monitor') pm: string | undefined, @CurrentUser() user: SessionUser | undefined, @Req() req: Request): Promise<Note> {
    assertCsrf(pm);
    const n = await this.notes.create(body, user);
    this.journal.record(req, { kind: 'note.created', title: n.title, ref: `note:${n.id}`, link: `/notes?id=${n.id}` });
    return n;
  }

  /** Change the title or body, move it, or switch sharing (sync). */
  @Patch(':id')
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateNoteRequest,
    @Headers('x-pi-monitor') pm: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
    @Req() req: Request,
  ): Promise<Note> {
    assertCsrf(pm);
    const n = await this.notes.update(id, body, user);
    // saved while typing: one line per note and person, counted up (COALESCE_S)
    this.journal.record(req, { kind: 'note.updated', title: n.title, ref: `note:${n.id}`, link: `/notes?id=${n.id}` });
    return n;
  }

  /** Delete the note and every note inside it. */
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
    const title = this.notes.get(id, user).title || 'Untitled';
    const n = await this.notes.remove(id, user);
    this.activity.record(req, 'notes.delete', n > 1 ? `${title} (and ${n - 1} inside)` : title);
    this.journal.record(req, { kind: 'note.deleted', title, detail: n > 1 ? String(n - 1) : null, ref: `note:${id}` });
  }
}
