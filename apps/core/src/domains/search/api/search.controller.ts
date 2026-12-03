import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { SessionUser } from '../../../platform/auth/auth.service';
import { CurrentUser } from '../../../platform/auth/current-user.decorator';
import { SearchService } from '../application/search.service';
import { GlobalSearchQuery, GlobalSearchResponse } from '../domain/search.dto';

/**
 * Domain "search": one search over places, books, files, board posts,
 * supplies, missions and notes, for the go-to menu (⌘K). Read only; every
 * account may use it, and it shows only what that account may open.
 */
@ApiTags('search')
@Controller('api/search')
export class SearchController {
  constructor(private readonly search: SearchService) {}

  /** Records whose title (or text) holds every word of q; at least 2 letters. */
  @Get()
  find(@Query() query: GlobalSearchQuery, @CurrentUser() user?: SessionUser): Promise<GlobalSearchResponse> {
    return this.search.search(query.q, user);
  }
}
