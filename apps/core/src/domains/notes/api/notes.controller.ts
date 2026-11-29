import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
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
  constructor(private readonly notes: NotesStore) {}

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
  create(@Body() body: CreateNoteRequest, @Headers('x-pi-monitor') pm: string | undefined, @CurrentUser() user: SessionUser | undefined): Promise<Note> {
    assertCsrf(pm);
    return this.notes.create(body, user);
  }

  /** Change the title or body, move it, or switch sharing (sync). */
  @Patch(':id')
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateNoteRequest,
    @Headers('x-pi-monitor') pm: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
  ): Promise<Note> {
    assertCsrf(pm);
    return this.notes.update(id, body, user);
  }

  /** Delete the note and every note inside it. */
  @Delete(':id')
  @HttpCode(204)
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async remove(@Param('id', ParseUUIDPipe) id: string, @Headers('x-pi-monitor') pm: string | undefined, @CurrentUser() user: SessionUser | undefined): Promise<void> {
    assertCsrf(pm);
    await this.notes.remove(id, user);
  }
}
