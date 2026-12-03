import {
  getLibraryBooksQueryKey,
  getLibraryCatalogQueryKey,
  getLibrarySyncQueryKey,
  libraryStartSync,
  useLibrarySync,
  type LibrarySync,
} from "@outpost/api-client";
import { ago, bytes } from "../../app/format";
import type { StatusState } from "@outpost/ui/outpost.js";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { isRunning, useModule } from "../modules/useModules";
import { Badge, Banner, Icon, Progress } from "../../ui/outpost";
import { translate, useT } from "../../app/i18n";
import { libraryMessages } from "./messages";

/**
 * The knowledge container's background sync (the selected books). Polled
 * every few seconds while it runs, rarely otherwise; when a book finishes
 * (or the sync ends) the book list and the catalog are re-read so it shows
 * up right away.
 */
export function useSync() {
  const running = isRunning(useModule("knowledge"));
  const qc = useQueryClient();
  const query = useLibrarySync({
    query: {
      enabled: running,
      refetchInterval: (q) => (q.state.data?.state === "running" ? 3_000 : 30_000),
    },
  });
  const sync = query.data;

  // a finished book: the file changed, or the sync stopped
  const last = useRef<string | null>(null);
  const key = sync ? `${sync.state}:${sync.file ?? ""}` : null;
  useEffect(() => {
    if (key === null) return;
    if (last.current !== null && last.current !== key) {
      void qc.invalidateQueries({ queryKey: getLibraryBooksQueryKey() });
      void qc.invalidateQueries({ queryKey: getLibraryCatalogQueryKey() });
    }
    last.current = key;
  }, [key, qc]);

  return sync;
}

/** Badge state and label for the sync. */
export function syncBadge(sync: LibrarySync | undefined): { tone: StatusState; label: string } | null {
  const t = translate(libraryMessages);
  if (!sync || sync.state === "unknown") return null;
  if (sync.state === "running") return { tone: "info", label: t("syncing") };
  if (sync.result === "problems") return { tone: "cau", label: t("syncProblems") };
  if (sync.result === "interrupted") return { tone: "cau", label: t("syncInterrupted") };
  return { tone: "ok", label: t("upToDate") };
}

const PHASES = ["checking", "catalog", "downloading"] as const;

/** Strip item + the sync card: what is downloading and how far, or how the last sync ended. */
/** Start the sync now (update: also newer versions); re-reads the status. */
export function useStartSync() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = async (update = false) => {
    setBusy(true);
    setError(null);
    try {
      const next = await libraryStartSync({ update });
      qc.setQueryData(getLibrarySyncQueryKey(), next);
      void qc.invalidateQueries({ queryKey: getLibrarySyncQueryKey() });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return { start, busy, error };
}

export function SyncStatus({ sync }: { sync: LibrarySync | undefined }) {
  const t = useT(libraryMessages);
  const running = sync?.state === "running";
  const retry = useStartSync();
  if (!sync || sync.state === "unknown") return null;

  if (running) {
    const ratio = sync.size && sync.downloadedBytes != null ? sync.downloadedBytes / sync.size : null;
    const phase = PHASES.find((p) => p === sync.phase);
    const step = phase ? t(`phase.${phase}`) : t("syncing");
    return (
      <div className="card lib-sync" role="status" aria-live="polite">
        <div className="lib-sync-head">
          <Badge state="info" className="badge-sm">
            {t("syncing")}
          </Badge>
          <span className="label">
            {sync.phase === "downloading" && sync.count ? t("bookOf", { index: sync.index ?? 0, count: sync.count }) : step}
          </span>
        </div>
        {sync.phase === "downloading" && sync.file ? (
          <>
            <div className="lib-sync-file mono">{sync.file}</div>
            {ratio !== null && <Progress ratio={Math.min(1, ratio)} />}
            <div className="body-sm fg2">
              {ratio !== null && sync.downloadedBytes != null && sync.size
                ? t("aboutOf", { done: bytes(sync.downloadedBytes), total: bytes(sync.size) })
                : sync.size
                  ? bytes(sync.size)
                  : ""}
              {sync.failed ? ` · ${t("failedSoFar", { count: sync.failed })}` : ""}
            </div>
          </>
        ) : (
          <div className="body-sm fg2">{step}…</div>
        )}
        <p className="help">{t("background")}</p>
      </div>
    );
  }

  if (sync.result === "problems" || sync.result === "interrupted") {
    return (
      <Banner
        tone="cau"
        title={sync.result === "problems" ? t("lastProblems") : t("lastInterrupted")}
        action={
          <button type="button" className="btn" disabled={retry.busy} onClick={() => void retry.start()}>
            <Icon name="refresh" />
            {t("retry")}
          </button>
        }
      >
        {sync.message ?? ""}
        {sync.updatedAt ? ` (${ago(sync.updatedAt).toLowerCase()})` : ""}
        {retry.error ? ` ${t("retryFailed", { error: retry.error })}` : ""}
      </Banner>
    );
  }
  return null;
}
