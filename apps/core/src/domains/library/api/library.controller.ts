import { BadRequestException, Body, Controller, DefaultValuePipe, Get, Headers, HttpCode, Param, ParseIntPipe, Post, Put, Query, Req } from '@nestjs/common';
import { ActivityStore } from '../../../platform/activity/activity.store';
import type { Request } from 'express';
import { ApiHeader, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../platform/auth/current-user.decorator';
import type { SessionUser } from '../../../platform/auth/auth.service';
import { assertControl, assertCsrf } from '../../../platform/http/control-guard';
import { AdminOnly } from '../../../platform/http/security.guard';
import { CatalogService } from '../application/catalog.service';
import { EmergencyService } from '../application/emergency.service';
import { LibraryFilesService } from '../application/library-files.service';
import { LibrarySearch } from '../application/search.service';
import {
  BooksResponse,
  EmergencyArticle,
  EmergencyIndex,
  LibraryCatalog,
  LibraryFileList,
  LibrarySync,
  PruneResult,
  SearchResponse,
  SelectionRequest,
  StartSyncRequest,
} from '../domain/library.dto';
import { KiwixClient } from '../infrastructure/kiwix.client';

/**
 * Domain "library": offline Wikipedia, medical and survival guides
 * (kiwix-serve, run by core). Articles open in kiwix's viewer through the
 * passthrough (/svc/library/).
 */
@ApiTags('library')
@Controller('api/library')
export class LibraryController {
  constructor(
    private readonly kiwix: KiwixClient,
    private readonly catalogs: CatalogService,
    private readonly libraryFiles: LibraryFilesService,
    private readonly emergency: EmergencyService,
    private readonly activity: ActivityStore,
    private readonly librarySearch: LibrarySearch,
  ) {}

  /** Every installed book, by title. */
  @Get('books')
  async books(): Promise<BooksResponse> {
    return { books: await this.kiwix.books() };
  }

  /** The "In an emergency" topics, the language they are searched in and the starter set. */
  @Get('emergency')
  emergencyIndex(): Promise<EmergencyIndex> {
    return this.emergency.index();
  }

  /** The best article for one emergency topic in the installed books (cached for a while). */
  @Get('emergency/:topic')
  emergencyArticle(@Param('topic') topic: string): Promise<EmergencyArticle> {
    return this.emergency.article(topic);
  }

  /** Whether selected books are being downloaded in the background, and how far. */
  @Get('sync')
  sync(): LibrarySync {
    return this.libraryFiles.syncView();
  }

  /** Download missing selected books now (update: also newer versions). Runs in the background. */
  @Post('sync')
  @HttpCode(202)
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async startSync(@Body() body: StartSyncRequest, @Headers('x-pi-monitor') piMonitor: string | undefined): Promise<LibrarySync> {
    assertCsrf(piMonitor);
    this.libraryFiles.assertAvailable();
    this.libraryFiles.syncInBackground(body.update ?? false);
    return this.libraryFiles.syncView();
  }

  /** The book files on disk: which are served and selected, what is missing, what prune would delete. Admins only. */
  @Get('files')
  @AdminOnly()
  files(): Promise<LibraryFileList> {
    return this.libraryFiles.files();
  }

  /** Delete old versions of books and books (and partial downloads) no longer selected. Admins only. */
  @Post('prune')
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async prune(@Headers('x-pi-monitor') piMonitor: string | undefined, @CurrentUser() user: SessionUser | undefined): Promise<PruneResult> {
    assertControl(piMonitor, user);
    this.libraryFiles.assertAvailable();
    return { deleted: await this.libraryFiles.prune(false) };
  }

  /** The books on offer, which are selected and which are installed. */
  @Get('catalog')
  catalog(): Promise<LibraryCatalog> {
    return this.catalogs.catalog();
  }

  /**
   * Replace the selection: books no longer selected are deleted, newly
   * selected ones download in the background (a running sync restarts).
   * Anyone may add books; dropping one deletes it, so only an admin may.
   */
  @Put('selection')
  @ApiHeader({ name: 'X-Pi-Monitor', required: true, description: 'must be "1" (CSRF guard)' })
  async select(
    @Body() body: SelectionRequest,
    @Headers('x-pi-monitor') piMonitor: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
    @Req() req: Request,
  ): Promise<LibraryCatalog> {
    const catalog = await this.catalogs.select(body.keys, piMonitor, user);
    this.activity.record(req, 'library.selection', `${body.keys.length} ${body.keys.length === 1 ? 'book' : 'books'}`);
    return catalog;
  }

  /**
   * Full-text search. kiwix can't search across languages at once, so the
   * scope is one book (bookId) or every book of one language (lang).
   */
  @Get('search')
  @ApiQuery({ name: 'bookId', required: false })
  @ApiQuery({ name: 'lang', required: false })
  @ApiQuery({ name: 'start', required: false, type: Number })
  @ApiQuery({ name: 'pageLength', required: false, type: Number })
  search(
    @Query('q') q: string,
    @Query('bookId') bookId?: string,
    @Query('lang') lang?: string,
    @Query('start', new DefaultValuePipe(0), ParseIntPipe) start = 0,
    @Query('pageLength', new DefaultValuePipe(25), ParseIntPipe) pageLength = 25,
  ): Promise<SearchResponse> {
    if (!q?.trim()) throw new BadRequestException('q is empty');
    if (!bookId && !lang) throw new BadRequestException('give bookId or lang');
    return this.librarySearch.search(q.trim(), { bookId, lang }, Math.max(0, start), Math.min(100, Math.max(1, pageLength)));
  }
}
