import {
  mapsDiscardDownload,
  mapsResumeDownload,
  type Job,
  type PartialDownload,
} from "@outpost/api-client";
import { bytes } from "../../app/format";
import { useState } from "react";
import { Badge, Banner, HoldButton, Icon } from "../../ui/outpost";
import { amount } from "./JobView";
import { useT } from "../../app/i18n";
import { mapsMessages } from "./messages";

/**
 * Region downloads that did not finish (paused, failed, cut off by a
 * restart). What they fetched is kept: RESUME goes on from there, the
 * trash button deletes it.
 */
export function PartialDownloads({
  downloads,
  busy,
  onResumed,
  onChanged,
}: {
  downloads: PartialDownload[];
  /** another download runs: only one at a time */
  busy: boolean;
  onResumed: (job: Job) => void;
  onChanged: () => void;
}) {
  const t = useT(mapsMessages);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (downloads.length === 0) return null;

  async function run(name: string, fn: () => Promise<void>) {
    setPending(name);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPending(null);
      onChanged();
    }
  }

  const resume = (d: PartialDownload) =>
    run(d.name, async () => {
      onResumed(await mapsResumeDownload(d.name));
    });

  const discard = (d: PartialDownload) =>
    run(d.name, async () => {
      setConfirming(null);
      await mapsDiscardDownload(d.name);
    });

  return (
    <>
      <p className="label">{t("unfinished", { count: downloads.length })}</p>
      {error && (
        <Banner tone="crit" title={t("requestFailed")}>
          {error}
        </Banner>
      )}
      <ul className="list">
        {downloads.map((d) => (
          <li key={d.name}>
            <div className="row-actions">
              <div className="row">
                <span className="row-main">
                  <span className="row-title">{d.label}</span>
                  <span className="row-meta">
                    Z{d.minzoom}–{d.maxzoom} · {amount(d.downloadedBytes, d.estimate.transferBytes)}
                  </span>
                </span>
                <Badge state={d.reason === "failed" ? "crit" : "cau"}>{t(`reason.${d.reason}`)}</Badge>
              </div>
              <button
                type="button"
                className="btn"
                onClick={() => void resume(d)}
                disabled={busy || pending === d.name}
                title={busy ? t("anotherRunning") : undefined}
              >
                {t("resume")}
              </button>
              <button
                type="button"
                className="btn btn-icon"
                aria-label={confirming === d.name ? t("keep", { label: d.label }) : t("cancelDownload", { label: d.label })}
                aria-expanded={confirming === d.name}
                onClick={() => setConfirming(confirming === d.name ? null : d.name)}
              >
                <Icon name={confirming === d.name ? "close" : "trash"} />
              </button>
            </div>
            {d.error && <p className="help">{d.error}</p>}
            {confirming === d.name && (
              <div className="region-confirm">
                <p className="help">{t("deletesSoFar", { size: bytes(d.downloadedBytes) })}</p>
                <HoldButton label={t("cancelLabel", { label: d.label })} onConfirm={() => void discard(d)} className="btn-block" />
              </div>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
