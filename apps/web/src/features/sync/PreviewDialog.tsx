import type { PreviewDataset, SyncPreview } from "@outpost/api-client";
import { bytes } from "../../app/format";
import { useId, useMemo, useState } from "react";
import { Dialog } from "../../app/Dialog";
import { Badge, Banner, Icon } from "../../ui/outpost";
import { action, datasetLabel, size } from "./lib";
import { useT } from "../../app/i18n";
import { syncMessages } from "./messages";

/**
 * What a sync or an import would bring, before it runs (shared by "Sync
 * now" and Import). Every item is ticked; unticking one leaves it out this
 * time (`skip`), unticking a whole dataset skips it ("<dataset>:*").
 */
export function PreviewDialog({
  title,
  preview,
  loading,
  error,
  start,
  starting,
  startError,
  blocked,
  onStart,
  onClose,
}: {
  title: string;
  preview: SyncPreview | undefined;
  loading: boolean;
  error: Error | null;
  /** the start button's label */
  start: string;
  starting: boolean;
  startError: Error | null;
  /** another run is going on */
  blocked: boolean;
  onStart: (skip: string[]) => void;
  onClose: () => void;
}) {
  const t = useT(syncMessages);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const datasets = preview?.datasets ?? [];
  const active = datasets.filter((d) => d.offered && d.receiving);

  const skip = useMemo(() => {
    const out: string[] = [];
    for (const d of active) {
      const all = `${d.dataset}:*`;
      if (skipped.has(all)) out.push(all);
      else out.push(...d.items.filter((i) => skipped.has(i.id)).map((i) => i.id));
    }
    return out;
  }, [active, skipped]);

  const anything = active.some((d) => !skipped.has(`${d.dataset}:*`) && (d.items.length === 0 || d.items.some((i) => !skipped.has(i.id))));

  const toggle = (id: string, on: boolean) =>
    setSkipped((old) => {
      const next = new Set(old);
      if (on) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleDataset = (d: PreviewDataset, on: boolean) =>
    setSkipped((old) => {
      const next = new Set(old);
      const all = `${d.dataset}:*`;
      if (on) {
        next.delete(all);
        for (const i of d.items) next.delete(i.id);
      } else next.add(all);
      return next;
    });

  return (
    <Dialog
      title={title}
      onClose={onClose}
      scroll
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t("cancel")}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!preview || starting || blocked || !anything}
            onClick={() => onStart(skip)}
          >
            <Icon name="refresh" />
            {blocked ? t("busyOther") : start}
          </button>
        </>
      }
    >
      <div className="sync-preview vstack">
        {loading && <p className="help">{t("asking")}</p>}
        {error && (
          <Banner tone="crit" title={t("noPreview")}>
            {error.message}
          </Banner>
        )}
        {preview && (
          <>
            <div className="sync-preview-source">
              <span className="label">{t("from")}</span>
              <span className="row-title">{preview.source.name}</span>
              {preview.verified === true && (
                <Badge state="ok" className="badge-sm">
                  {t("verified")}
                </Badge>
              )}
              {preview.verified === false && (
                <Badge state="cau" className="badge-sm">
                  {t("notVerified")}
                </Badge>
              )}
            </div>
            {preview.verified === false && <p className="help">{t("notSigned")}</p>}
            {preview.warnings.map((w) => (
              <Banner key={w} tone="cau" title={t("note")}>
                {w}
              </Banner>
            ))}
            {datasets.length === 0 && <p className="help">{t("nothingOver")}</p>}
            {datasets.map((d) => (
              <DatasetBlock
                key={d.dataset}
                d={d}
                skipped={skipped}
                onToggle={toggle}
                onToggleAll={(on) => toggleDataset(d, on)}
              />
            ))}
            {!anything && active.length > 0 && <p className="help">{t("allUnticked")}</p>}
          </>
        )}
        {startError && (
          <Banner tone="crit" title={t("didNotStart")}>
            {startError.message}
          </Banner>
        )}
      </div>
    </Dialog>
  );
}

function DatasetBlock({
  d,
  skipped,
  onToggle,
  onToggleAll,
}: {
  d: PreviewDataset;
  skipped: Set<string>;
  onToggle: (id: string, on: boolean) => void;
  onToggleAll: (on: boolean) => void;
}) {
  const t = useT(syncMessages);
  const id = useId();
  const usable = d.offered && d.receiving;
  const allOff = skipped.has(`${d.dataset}:*`);
  const why = !d.offered ? t("notOffered") : !d.receiving ? t("notReceived") : null;

  return (
    <section className={`sync-preview-set${usable ? "" : " is-off"}`} aria-labelledby={id}>
      <div className="sync-preview-head">
        {usable ? (
          <label className="check">
            <input type="checkbox" checked={!allOff} onChange={(e) => onToggleAll(e.target.checked)} />
            <span className="row-title" id={id}>
              {datasetLabel(d.dataset)}
            </span>
          </label>
        ) : (
          <span className="row-title" id={id}>
            {datasetLabel(d.dataset)}
          </span>
        )}
        <span className="label">{why ?? d.summary}</span>
      </div>
      {usable && !d.enough && (
        <Banner tone="crit" title={t("noSpace")}>
          {t("needs", { need: bytes(d.bytes), free: d.freeBytes != null ? t("freeSize", { size: bytes(d.freeBytes) }) : t("freeUnknown") })}
        </Banner>
      )}
      {usable && d.enough && d.bytes > 0 && (
        <p className="help">
          {d.freeBytes != null
            ? t("toTransferFree", { size: bytes(d.bytes), free: bytes(d.freeBytes) })
            : `${t("toTransfer", { size: bytes(d.bytes) })}.`}
        </p>
      )}
      {usable && !allOff && d.items.length > 0 && (
        <ul className="sync-items">
          {d.items.map((i) => {
            const a = action(i.action);
            return (
              <li key={i.id}>
                <label className="check sync-item">
                  <input type="checkbox" checked={!skipped.has(i.id)} onChange={(e) => onToggle(i.id, e.target.checked)} />
                  <span className="sync-item-name">{i.label}</span>
                  <span className="sync-item-size data body-sm fg2">{size(i.bytes)}</span>
                  <span title={a.hint}>
                    <Badge state={a.state} className="badge-sm">
                      {a.label}
                    </Badge>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
