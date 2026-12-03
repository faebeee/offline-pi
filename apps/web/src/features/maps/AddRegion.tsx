import {
  mapsCancelJob,
  mapsConfirmDownload,
  mapsCreateDownload,
  mapsDiscardDownload,
  mapsPauseJob,
  mapsPlaces,
  mapsResumeDownload,
  type Job,
  type PlaceCandidate,
} from "@outpost/api-client";
import { DEFAULT_MAXZOOM } from "@outpost/maps-shared";
import { bytes } from "../../app/format";
import { useEffect, useRef, useState } from "react";
import { Badge, Banner, HoldButton, Icon } from "../../ui/outpost";
import { JobView } from "./JobView";
import { formatBuild } from "./lib";
import { useT } from "../../app/i18n";
import { mapsMessages } from "./messages";

const ZOOMS = [10, 11, 12, 13, 14, 15] as const;

type Props = {
  job: Job | null;
  onJobStarted: (job: Job) => void;
  onJobDismissed: () => void;
  onPreview: (place: PlaceCandidate | null) => void;
  onClose: () => void;
};

/**
 * Panel view: search a place, measure what it would cost, download it. The
 * estimate step is a real `pmtiles extract --dry-run`, so the size shown is
 * the size you get.
 */
export function AddRegion({ job, onJobStarted, onJobDismissed, onPreview, onClose }: Props) {
  const t = useT(mapsMessages);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PlaceCandidate[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<PlaceCandidate | null>(null);
  const [maxzoom, setMaxzoom] = useState(DEFAULT_MAXZOOM);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => onPreview(null), [onPreview]);

  // Debounced search; an in-flight request is abandoned when you keep typing.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults(null);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      setSearching(true);
      setError(null);
      mapsPlaces({ q }, { signal: controller.signal })
        .then((res) => setResults(res.places))
        .catch((err: Error) => {
          if (err.name !== "AbortError") setError(err.message);
        })
        .finally(() => setSearching(false));
    }, 350);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  function pick(place: PlaceCandidate) {
    setSelected(place);
    setName(place.name);
    onPreview(place);
  }

  function back() {
    setSelected(null);
    onPreview(null);
  }

  async function act<T>(fn: () => Promise<T>) {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (err) {
      setError((err as Error).message);
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  const estimate = async () => {
    if (!selected) return;
    const started = await act(() =>
      mapsCreateDownload({ placeId: selected.id, name: name.trim() || undefined, maxzoom }),
    );
    if (started) onJobStarted(started);
  };

  const resume = async (job: Job) => {
    if (!job.region) return;
    const name = job.region.name;
    const next = await act(() => mapsResumeDownload(name));
    if (next) onJobStarted(next);
  };

  const discard = async (job: Job) => {
    if (!job.region) return;
    const name = job.region.name;
    const ok = await act(async () => {
      await mapsDiscardDownload(name);
      return true;
    });
    if (ok) onJobDismissed();
  };

  const active =
    job && job.type === "download" && job.state !== "done" && job.state !== "cancelled";

  const heading = active ? t("download") : selected ? t("detailLevel") : t("addRegion");
  const onBack = active ? onClose : selected ? back : onClose;

  return (
    <>
      <div className="map-panel-head">
        <button
          type="button"
          className="btn btn-icon"
          onClick={onBack}
          aria-label={selected && !active ? t("backToResults") : t("backToRegions")}
        >
          <Icon name="back" />
        </button>
        <div className="map-panel-title">
          <h2 className="h2">{heading}</h2>
        </div>
      </div>

      <div className="map-panel-body">
        {active ? (
          <ActiveJob
            job={job}
            busy={busy}
            error={error}
            onConfirm={() => act(() => mapsConfirmDownload(job.id))}
            onCancel={() => act(() => mapsCancelJob(job.id))}
            onPause={() => act(() => mapsPauseJob(job.id))}
            onResume={() => void resume(job)}
            onDiscard={() => void discard(job)}
            onDismiss={onJobDismissed}
          />
        ) : selected ? (
          <>
            <div className="card brackets">
              <span className="label">{t("selected")}</span>
              <span className="row-title">{selected.label}</span>
              <span className="row-meta">
                {selected.detail} · {selected.span} · {selected.source}
              </span>
            </div>

            <div className="field">
              <label className="label" htmlFor="region-id">
                {t("regionId")}
              </label>
              <input
                id="region-id"
                className="input mono"
                value={name}
                onChange={(e) => setName(e.target.value)}
                spellCheck={false}
                aria-describedby="region-id-help"
              />
              <span id="region-id-help" className="help">
                {t("regionIdHelp")}
              </span>
            </div>

            <div className="field">
              <label className="label" htmlFor="region-zoom">
                {t("detailLevel")}
              </label>
              <select
                id="region-zoom"
                className="select"
                value={maxzoom}
                onChange={(e) => setMaxzoom(Number(e.target.value))}
                aria-describedby="region-zoom-help"
              >
                {ZOOMS.map((z) => (
                  <option key={z} value={z}>
                    Z{z} · {t(`zoom.${z}`)}
                  </option>
                ))}
              </select>
              <span id="region-zoom-help" className="help">
                {t("halves")}
              </span>
            </div>

            {error && (
              <Banner tone="crit" title={t("cantMeasure")}>
                {error}
              </Banner>
            )}

            <button
              type="button"
              className="btn btn-primary btn-block"
              onClick={estimate}
              disabled={busy}
            >
              {busy ? t("measuring") : t("checkSize")}
            </button>
          </>
        ) : (
          <>
            <div className="field">
              <label className="label" htmlFor="place-search">
                {t("placeSearch")}
              </label>
              <div className="search">
                <Icon name="search" />
                <input
                  id="place-search"
                  ref={inputRef}
                  className="input"
                  type="search"
                  value={query}
                  autoFocus
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t("placeholder")}
                  spellCheck={false}
                />
              </div>
              <span className="help">{t("needsInternet")}</span>
            </div>

            {error && (
              <Banner tone="crit" title={t("searchFailed")}>
                {error} {t("checkInternet")}
              </Banner>
            )}
            <div aria-live="polite" className="label">
              {searching ? t("searching") : results ? t("results", { count: results.length }) : ""}
            </div>

            {results?.length === 0 && !searching && (
              <div className="empty">
                <Icon name="search" />
                <p className="empty-title">{t("noMatch")}</p>
                <p>{t("nothingFound", { q: query.trim() })}</p>
              </div>
            )}

            {results && results.length > 0 && (
              <ul className="list">
                {results.map((place) => (
                  <li key={place.id}>
                    <button type="button" className="row" onClick={() => pick(place)}>
                      <span className="row-main">
                        <span className="row-title">{place.label}</span>
                        <span className="row-meta">
                          {place.detail} · {place.span}
                        </span>
                      </span>
                      <Icon name="chevron" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </>
  );
}

function ActiveJob({
  job,
  busy,
  error,
  onConfirm,
  onCancel,
  onPause,
  onResume,
  onDiscard,
  onDismiss,
}: {
  job: Job;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
  onPause: () => void;
  onResume: () => void;
  onDiscard: () => void;
  onDismiss: () => void;
}) {
  const t = useT(mapsMessages);
  const { estimate } = job;
  const awaiting = job.state === "awaiting-confirmation";
  // accepted and fetching (a job also "runs" while it resolves the build)
  const downloading = job.state === "running" && !!estimate;
  // stopped, but what it fetched is kept: go on, or delete it
  const stopped = job.resumable && (job.state === "paused" || job.state === "failed");

  return (
    <>
      <div className="card brackets">
        <div className="card-head">
          <span className="label">{t("region")}</span>
          <JobBadge job={job} />
        </div>
        <span className="row-title">{job.region?.label}</span>
        <span className="row-meta">
          {job.region?.name} · Z{job.region?.minzoom}–{job.region?.maxzoom}
        </span>
      </div>

      {awaiting && estimate ? (
        <>
          <div className="card">
            <span className="label">{t("estimate")}</span>
            <dl className="kv">
              <dt>{t("archive")}</dt>
              <dd>{bytes(estimate.archiveBytes)}</dd>
              <dt>{t("toDownload")}</dt>
              <dd>{bytes(estimate.transferBytes)}</dd>
              <dt>{t("planetBuild")}</dt>
              <dd>{formatBuild(estimate.build)}</dd>
            </dl>
          </div>
          {estimate.diskWarning && (
            <Banner tone="cau" title={t("lowDisk")}>
              {estimate.diskWarning}
            </Banner>
          )}
          {estimate.archiveBytes > 2e9 && (
            <Banner tone="info" title={t("large")}>
              {t("largeBody")}
            </Banner>
          )}
        </>
      ) : (
        <JobView job={job} />
      )}

      {job.state === "failed" && !stopped && (
        <Banner tone="crit" title={t("downloadFailed")}>
          {job.error} {t("startOverBody")}
        </Banner>
      )}
      {job.state === "failed" && stopped && (
        <Banner tone="crit" title={t("downloadStopped")}>
          {job.error} {t("keptResume")}
        </Banner>
      )}
      {job.state === "paused" && (
        <Banner tone="info" title={t("paused")}>
          {t("pausedBody")}
        </Banner>
      )}
      {error && (
        <Banner tone="crit" title={t("requestFailed")}>
          {error}
        </Banner>
      )}

      <div className="map-panel-actions">
        {awaiting && (
          <button
            type="button"
            className="btn btn-primary btn-block"
            onClick={onConfirm}
            disabled={busy}
          >
            <Icon name="download" />
            {estimate ? t("downloadSize", { size: bytes(estimate.transferBytes) }) : t("download")}
          </button>
        )}
        {stopped ? (
          <>
            <button type="button" className="btn btn-primary btn-block" onClick={onResume} disabled={busy}>
              <Icon name="download" />
              {t("resumeDownload")}
            </button>
            <HoldButton label={t("cancelDelete")} onConfirm={onDiscard} disabled={busy} className="btn-block" />
          </>
        ) : job.state === "failed" ? (
          <button type="button" className="btn btn-block" onClick={onDismiss}>
            {t("startOver")}
          </button>
        ) : downloading ? (
          <>
            <button type="button" className="btn btn-block" onClick={onPause} disabled={busy}>
              {t("pause")}
            </button>
            <HoldButton label={t("cancelDelete")} onConfirm={onCancel} disabled={busy} className="btn-block" />
          </>
        ) : (
          <button type="button" className="btn btn-block" onClick={onCancel} disabled={busy}>
            {awaiting ? t("decline") : t("cancel")}
          </button>
        )}
      </div>
      {(downloading || stopped) && <p className="help">{t("pauseHelp")}</p>}
    </>
  );
}

const JOB_STATE = {
  estimating: "info",
  "awaiting-confirmation": "cau",
  running: "info",
  done: "ok",
  failed: "crit",
  cancelled: "off",
  paused: "cau",
} as const;

export function JobBadge({ job }: { job: Job }) {
  const t = useT(mapsMessages);
  return <Badge state={JOB_STATE[job.state]}>{t(`job.${job.state}`)}</Badge>;
}
