import type { Book } from "@outpost/api-client";
import { bytes } from "../../app/format";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { Badge, Banner, Icon } from "../../ui/outpost";
import { KIWIX_ROOT, monogramFor, searchScopes, useBooks } from "./books";
import { EmergencySection } from "./Emergency";
import { SearchResults } from "./SearchResults";
import { SyncStatus, syncBadge, useSync } from "./SyncStatus";
import "./library.css";
import { formatNumber, useT } from "../../app/i18n";
import { libraryMessages } from "./messages";

export type LibrarySearch = { q?: string; scope?: string; start?: number };

/** Context line: "3 BOOKS · 92.4 GB · NEWEST 2025-11". */
export function LibraryContext() {
  const t = useT(libraryMessages);
  const { data, error } = useBooks();
  const books = data?.books;
  let line = t("loadingCatalog");
  if (error && !books) line = t("catalogUnavailable");
  else if (books) {
    const total = books.reduce((s, b) => s + (b.size ?? 0), 0);
    const newest = books
      .map((b) => b.date)
      .filter(Boolean)
      .sort()
      .pop();
    line = [t("books", { count: books.length }), total ? bytes(total) : "", newest ? t("newest", { date: newest }) : ""]
      .filter(Boolean)
      .join(" · ");
  }
  return (
    <>
      <span>{t("servedHere")}</span>
      <span>{line}</span>
    </>
  );
}

/** Library home: search form, then either the book list or the results. */
export function Library({ search }: { search: LibrarySearch }) {
  const t = useT(libraryMessages);
  const { data, error, refetch, isFetching } = useBooks();
  const books = data?.books;
  const sync = useSync();


  return (
    <>
      <Banner tone="info" title={t("worksOffline")}>
        {t("worksOfflineBody")}
      </Banner>

      {error && (
        <Banner
          tone="crit"
          title={t("cantRead")}
          action={
            <button type="button" className="btn btn-crit" disabled={isFetching} onClick={() => void refetch()}>
              <Icon name="refresh" />
              {t("retry")}
            </button>
          }
        >
          {error.message}. {t("checkLogs")} <code>./manage.sh logs</code>.
        </Banner>
      )}

      <SyncStatus sync={sync} />

      <SearchForm books={books} search={search} />

      {search.q ? (
        <SearchResults books={books} search={search} />
      ) : (
        books && (
          <>
            <EmergencySection bookCount={books.length} />
            <BookList books={books} syncing={sync?.state === "running"} badge={syncBadge(sync)} />
          </>
        )
      )}

      <div className="lib-foot body-sm fg3">
        <span>{t("kiwixViews")}</span>
        <a href={`${KIWIX_ROOT}/nojs`}>{t("simpleList")}</a>
        <a href={`${KIWIX_ROOT}/catalog/v2/entries?count=-1`}>{t("opds")}</a>
      </div>
    </>
  );
}

function SearchForm({ books, search }: { books: Book[] | undefined; search: LibrarySearch }) {
  const t = useT(libraryMessages);
  const navigate = useNavigate();
  const scopes = searchScopes(books ?? []);
  const all = [...scopes.langs, ...scopes.books];
  const fallback = all[0]?.value ?? "";
  const [q, setQ] = useState(search.q ?? "");
  const [scope, setScope] = useState(search.scope ?? "");
  // follow the URL (back/forward, a pasted link)
  useEffect(() => setQ(search.q ?? ""), [search.q]);
  useEffect(() => setScope(search.scope ?? ""), [search.scope]);

  const current = all.some((s) => s.value === scope) ? scope : fallback;
  const ok = all.length > 0;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const pattern = q.trim();
    if (!pattern || !current) return;
    void navigate({ to: "/library", search: { q: pattern, scope: current } });
  };

  return (
    <form className="lib-search card" role="search" onSubmit={submit}>
      <div className="lib-search-row">
        <div className="field">
          <label className="label" htmlFor="lib-q">
            {t("fullText")}
          </label>
          <div className="search">
            <Icon name="search" />
            <input
              className="input"
              id="lib-q"
              type="search"
              autoComplete="off"
              required
              placeholder={t("searchPlaceholder")}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <span className="badge badge-sm">{t("local")}</span>
          </div>
        </div>
        <div className="field">
          <label className="label" htmlFor="lib-scope">
            {t("searchIn")}
          </label>
          <select
            className="select"
            id="lib-scope"
            disabled={!ok}
            value={current}
            onChange={(e) => setScope(e.target.value)}
          >
            {!books && <option value="">{t("loadingBooks")}</option>}
            {books && !ok && <option value="">{books.length ? t("noIndex") : t("noBooks")}</option>}
            {scopes.langs.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
            {scopes.books.length > 0 && (
              <optgroup label={t("oneBook")}>
                {scopes.books.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>
        <button className="btn btn-primary" type="submit" disabled={!ok}>
          <Icon name="search" />
          {t("search")}
        </button>
      </div>
      <p className="help">{t("langHelp")}</p>
    </form>
  );
}

function BookList({
  books,
  syncing,
  badge,
}: {
  books: Book[];
  syncing: boolean;
  badge: ReturnType<typeof syncBadge>;
}) {
  const t = useT(libraryMessages);
  return (
    <section className="lib-section" aria-labelledby="lib-books-title">
      <div className="lib-section-head">
        <h2 className="h2" id="lib-books-title">
          {t("booksTitle")}
        </h2>
        <span className="lib-section-meta">
          {badge && (
            <Badge state={badge.tone} className="badge-sm">
              {badge.label}
            </Badge>
          )}
          <span className="label">{t("installedCount", { count: books.length })}</span>
          <Link to="/library/catalog" className="btn btn-sm">
            <Icon name="download" />
            {t("chooseBooks")}
          </Link>
        </span>
      </div>
      {books.length ? (
        <ul className="list lib-list" aria-live="polite">
          {books.map((b) => (
            <li key={b.id}>
              <Link to="/library/read" search={{ url: b.viewerUrl }} className="row has-mono" title={b.summary || undefined}>
                <span className="monogram" aria-hidden="true">
                  {monogramFor(b.title)}
                </span>
                <span className="row-main">
                  <span className="row-title">{b.title}</span>
                  <span className="row-meta">
                    {[
                      b.language ? b.language.toUpperCase() : "",
                      b.articleCount ? t("articles", { n: formatNumber(b.articleCount) }) : "",
                      b.date,
                      b.fulltext ? "" : t("titlesOnly"),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                {b.size ? <span className="row-value">{bytes(b.size)}</span> : null}
                <Icon name="chevron" />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <div className="empty">
          <Icon name="library" />
          <h3 className="empty-title">{syncing ? t("downloadingFirst") : t("noBooksYet")}</h3>
          <p>{syncing ? t("appearsSoon") : t("chooseHelp")}</p>
          {!syncing && (
            <Link to="/library/catalog" className="btn btn-primary">
              <Icon name="download" />
              {t("chooseBooks")}
            </Link>
          )}
        </div>
      )}
    </section>
  );
}
