import { Module } from '@nestjs/common';
import { NotesController } from './api/notes.controller';
import { NotesStore } from './infrastructure/notes.store';
import { NotesEvents } from './notes.events';

/** Domain "notes": nested rich-text notes, kept by core (CORE_DATA_DIR/notes.json). */
@Module({
  controllers: [NotesController],
  providers: [NotesStore, NotesEvents],
  exports: [NotesStore],
})
export class NotesModule {}
