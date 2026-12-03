import { IsString, MaxLength } from 'class-validator';

export const SEARCH_KINDS = ['place', 'book', 'file', 'folder', 'post', 'supply', 'mission', 'note'] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];

/** One record that matches the overall search. */
export class GlobalSearchHit {
  /** which feature it belongs to */
  kind!: 'place' | 'book' | 'file' | 'folder' | 'post' | 'supply' | 'mission' | 'note';
  /**
   * What the web app opens: the record's id (place, post, supply, mission,
   * note), the path in the shared folder (file, folder) or the book's
   * reader URL (book).
   */
  id!: string;
  title!: string;
  /** one line that says where the words were found or what it is; null if none */
  detail!: string | null;
}

export class GlobalSearchResponse {
  /** the query as searched (trimmed) */
  q!: string;
  /** best matches first, at most a few per kind */
  hits!: GlobalSearchHit[];
  /** areas that could not be searched right now (the Library while off) */
  skipped!: string[];
}

export class GlobalSearchQuery {
  @IsString()
  @MaxLength(100)
  q!: string;
}
