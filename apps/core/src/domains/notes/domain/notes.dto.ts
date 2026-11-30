// The notes domain's contract: nested notes with a rich-text body (a Tiptap
// / ProseMirror JSON document), kept by core itself
// (infrastructure/notes.store.ts). A note marked `sync` is shared with
// paired outposts by domain sync.
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsObject, IsOptional, IsString, Matches, MaxLength, ValidateIf } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const ID = /^[0-9a-f-]{36}$/;

/** The instance a synced note came from. */
export class NoteOrigin {
  id!: string;
  name!: string;
}

/** A note in the tree, without its body. */
export class NoteSummary {
  id!: string;
  /** the note it is inside; null: at the top */
  parentId!: string | null;
  title!: string;
  /** the start of its text */
  excerpt!: string;
  /** shared with paired outposts (domain sync) */
  sync!: boolean;
  /** unix seconds */
  updatedAt!: number;
  /** where it was written when it came from another outpost; null: here */
  origin!: NoteOrigin | null;
}

export class Note extends NoteSummary {
  /** the body: a Tiptap (ProseMirror) JSON document, { type: "doc", content: [...] } */
  @ApiProperty({ type: 'object', additionalProperties: true })
  content!: Record<string, unknown>;
  /** unix seconds */
  createdAt!: number;
  /** the account that created it (null: unknown or from another outpost) */
  createdBy!: string | null;
  /** the person asking may delete it: admins, and whoever wrote it and every note inside it */
  canDelete!: boolean;
  /** the person asking may switch sharing with other outposts (admins, and whoever wrote it) */
  canShare!: boolean;
}

/** Socket.IO /notes "changed": notes changed or deleted (by someone else, or a sync). */
export class NotesChanged {
  changed!: string[];
  deleted!: string[];
}

export class CreateNoteRequest {
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  title!: string;

  /** the note to put it in; omitted or null: at the top */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Matches(ID)
  parentId?: string | null;

  @IsOptional()
  @IsObject()
  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  content?: Record<string, unknown>;

  /** share it with paired outposts; default: like the note it is put in */
  @IsOptional()
  @IsBoolean()
  sync?: boolean;
}

/** Only the fields given change. */
export class UpdateNoteRequest {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @IsObject()
  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  content?: Record<string, unknown>;

  @IsOptional()
  @IsBoolean()
  sync?: boolean;

  /** move it into another note; null: to the top */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Matches(ID)
  parentId?: string | null;
}
