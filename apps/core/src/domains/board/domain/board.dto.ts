// The board domain's contract: posts on the Pi's notice board, kept by
// core itself (infrastructure/board.store.ts).
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export const POST_KINDS = ['notice', 'need', 'offer', 'checkin'] as const;
export type PostKind = (typeof POST_KINDS)[number];

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** The instance a synced post came from. */
export class PostOrigin {
  /** its instance id */
  id!: string;
  /** its display name, e.g. "Base camp" */
  name!: string;
}

export class BoardPost {
  id!: number;
  /** notice: news for everyone; need: someone needs something; offer: someone can give or help; checkin: who is where and how */
  kind!: 'notice' | 'need' | 'offer' | 'checkin';
  title!: string;
  body!: string;
  /** who wrote it, as typed (it may be a name other than the account's) */
  author!: string | null;
  /** the account that posted it here (null: from another outpost, or from before accounts) */
  createdBy!: string | null;
  /** the person asking may change it: admins, and whoever posted it */
  canEdit!: boolean;
  /** shown first */
  pinned!: boolean;
  /** a need met, an offer taken: kept, shown last */
  done!: boolean;
  /** unix seconds */
  createdAt!: number;
  /** unix seconds */
  updatedAt!: number;
  /** where it was written when it came from another instance by sync; null: written here */
  origin!: PostOrigin | null;
}

export class KindCount {
  open!: number;
  done!: number;
}

export class BoardKinds {
  notice!: KindCount;
  need!: KindCount;
  offer!: KindCount;
  checkin!: KindCount;
}

export class BoardStatus {
  kinds!: BoardKinds;
  total!: number;
  /** unix seconds of the newest change, null when empty */
  updatedAt!: number | null;
}

export class CreatePostRequest {
  @IsIn(POST_KINDS)
  kind!: 'notice' | 'need' | 'offer' | 'checkin';

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  title!: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(4000)
  body?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  author?: string;
}

/** Only the fields given change. Pinning is for admins; changing the content is for whoever posted it or an admin; anyone may mark it done. */
export class UpdatePostRequest {
  @IsOptional()
  @IsIn(POST_KINDS)
  kind?: 'notice' | 'need' | 'offer' | 'checkin';

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  title?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(4000)
  body?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  author?: string;

  @IsOptional()
  @IsBoolean()
  pinned?: boolean;

  @IsOptional()
  @IsBoolean()
  done?: boolean;
}

/** Socket.IO /board `changed`: which posts changed or were deleted (both empty: reload everything). */
export class BoardChanged {
  changed!: number[];
  deleted!: number[];
}
