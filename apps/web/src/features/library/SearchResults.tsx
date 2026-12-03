import { useLibrarySearch, type Book } from "@outpost/api-client";
import { keepPreviousData } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Banner, Icon } from "../../ui/outpost";
import { scopeParams, searchScopes } from "./books";
import type { LibrarySearch } from "./Library";
import { formatNumber, useT } from "../../app/i18n";
import { libraryMessages } from "./messages";

export const PAGE = 25;

/** Full-text hits for ?q=&scope=&start=, paged; each opens in the reader. */
export function SearchResults({ books, search }: { books: Book[] | undefined; search: LibrarySearch }) {
  const t = useT(libraryMessages);
  const q = search.q ?? "";
  const start = Math.max(0, search.start ?? 0);
  const scopes = searchScopes(books ?? []);
  const all = [...scopes.langs, ...scopes.books];
  // a link without (or with an unknown) scope searches the default one
  const scope = all.find((s) => s.value === search.scope) ?? all[0];
  const params = scope ? scopeParams(scope.value) : null;

  const result = useLibrarySearch(
    { q, ...params, start, pageLength: PAGE },
    { query: { enabled: !!q && !!params, placeholderData: keepPreviousData, staleTime: 60_000, retry: false } },
  );
  const data = result.data;

  const clear = (
    <Link to="/library" className="btn">
      <Icon name="back" />
      {t("allBooksBack")}
    </Link>
  );

  let body: React.ReactNode = null;
  if (books && !params) {
    body = (
      <Banner tone="info" title={t("nothingToSearch")}>
        {t("noFullText")}
      </Banner>
    );
  } else if (result.error) {
    body = (
      <Banner
        tone="crit"
        title={t("searchFailed")}
        action={
          <button type="button" className="btn btn-crit" onClick={() => void result.refetch()}>
            <Icon name="refresh" />
            {t("retry")}
          </button>
        }
      >
        {result.error.message}
      </Banner>
    );
  } else if (!data) {
    body = <p className="label">{t("searching")}</p>;
  } else if (!data.hits.length) {
    body = (
      <div className="empty">
        <Icon name="search" />
        <h3 className="empty-title">{t("noResults")}</h3>
        <p>{t("nothingMatches", { scope: scope?.label ?? t("theLibrary"), q })}</p>
      </div>
    );
  } else {
    const last = data.start + data.hits.length;
    body = (
      <>
        <ul className={`list lib-list${result.isPlaceholderData ? " is-loading" : ""}`} aria-busy={result.isFetching}>
          {data.hits.map((h, i) => (
            <li key={`${h.url}-${i}`}>
              <Link to="/library/read" search={{ url: h.viewerUrl }} className="row">
                <span className="row-main">
                  <span className="row-title">{h.title}</span>
                  <span className="row-meta">
                    {[h.book, h.wordCount ? t("words", { n: formatNumber(h.wordCount) }) : ""].filter(Boolean).join(" · ")}
                  </span>
                  {h.snippet && <span className="lib-snippet">{h.snippet}</span>}
                </span>
                <Icon name="chevron" />
              </Link>
            </li>
          ))}
        </ul>
        {(data.start > 0 || last < data.total) && (
          <nav className="lib-pager" aria-label={t("resultPages")}>
            {data.start > 0 ? (
              <Link to="/library" search={{ ...search, start: Math.max(0, data.start - PAGE) || undefined }} className="btn">
                <Icon name="back" />
                {t("previous")}
              </Link>
            ) : (
              <span />
            )}
            <span className="label">{t("range", { from: data.start + 1, to: last, total: formatNumber(data.total) })}</span>
            {last < data.total ? (
              <Link to="/library" search={{ ...search, start: last }} className="btn">
                {t("next")}
                <Icon name="chevron" />
              </Link>
            ) : (
              <span />
            )}
          </nav>
        )}
      </>
    );
  }

  return (
    <section className="lib-section" aria-labelledby="lib-results-title">
      <div className="lib-section-head">
        <div className="lib-section-title">
          <h2 className="h2" id="lib-results-title">
            {t("results")}
          </h2>
          <span className="label">
            {data && !result.isPlaceholderData ? t("resultsFor", { total: formatNumber(data.total), q }) : `“${q}”`}
            {scope ? ` · ${scope.label}` : ""}
          </span>
        </div>
        {clear}
      </div>
      {body}
    </section>
  );
}
