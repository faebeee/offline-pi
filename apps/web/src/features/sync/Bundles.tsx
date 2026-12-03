import { syncExportBundle, syncImportBundle, useFilesList, useSyncImportPreview, type ExportRequestDatasetsItem } from "@outpost/api-client";
import { toast } from "@outpost/ui/outpost.js";
import { ago } from "../../app/format";
import { useMutation } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Banner, Icon } from "../../ui/outpost";
import { datasetInfo, DATASETS, type Dataset } from "./lib";
import { PreviewDialog } from "./PreviewDialog";
import { useApplyRun } from "./useSyncLive";
import { useT } from "../../app/i18n";
import { Rich } from "../../app/Rich";
import { syncMessages } from "./messages";

/** Bundles: export to a folder in Files, import from Files or a USB drive. */
export function Bundles({ busy }: { busy: boolean }) {
  const t = useT(syncMessages);
  return (
    <article className="card">
      <div className="card-head">
        <h2 className="h2">{t("bundles")}</h2>
        <span className="label">{t("usbOrDownload")}</span>
      </div>
      <p className="help">{t("bundlesHelp")}</p>
      <div className="sync-bundles">
        <ExportForm busy={busy} />
        <ImportForm busy={busy} />
      </div>
    </article>
  );
}

function ExportForm({ busy }: { busy: boolean }) {
  const t = useT(syncMessages);
  const applyRun = useApplyRun();
  const [chosen, setChosen] = useState<Set<Dataset>>(new Set(DATASETS));
  const exp = useMutation({
    mutationFn: () => syncExportBundle({ datasets: DATASETS.filter((d) => chosen.has(d)) as ExportRequestDatasetsItem[] }),
    onSuccess: (run) => {
      applyRun(run);
      toast(t("writingBundle"));
    },
  });
  const toggle = (d: Dataset, on: boolean) =>
    setChosen((old) => {
      const next = new Set(old);
      if (on) next.add(d);
      else next.delete(d);
      return next;
    });

  return (
    <section className="sync-bundle" aria-labelledby="sync-export">
      <h3 className="label" id="sync-export">
        {t("export")}
      </h3>
      <p className="body-sm fg2">
        <Rich text={t("exportHelp")} code="code" />
      </p>
      <div className="sync-export-sets">
        {DATASETS.map((d) => (
          <label key={d} className="check">
            <input type="checkbox" checked={chosen.has(d)} onChange={(e) => toggle(d, e.target.checked)} />
            {datasetInfo(d).label}
          </label>
        ))}
      </div>
      <button type="button" className="btn" disabled={busy || exp.isPending || chosen.size === 0} onClick={() => exp.mutate()}>
        <Icon name="download" />
        {busy ? t("busy") : t("exportBundle")}
      </button>
      {exp.error && (
        <Banner tone="crit" title={t("exportFailed")}>
          {exp.error.message}
        </Banner>
      )}
    </section>
  );
}

function ImportForm({ busy }: { busy: boolean }) {
  const t = useT(syncMessages);
  const [path, setPath] = useState("");
  const [previewing, setPreviewing] = useState<string | null>(null);
  const id = useId();
  // bundles already in Files (Sync/), to pick instead of typing
  const found = useFilesList({ path: "Sync" }, { query: { retry: false, staleTime: 10_000 } });
  const bundles = (found.data?.entries ?? [])
    .filter((e) => e.kind === "folder" && e.name.startsWith("outpost-sync-"))
    .sort((a, b) => b.modified - a.modified)
    .slice(0, 6);

  return (
    <section className="sync-bundle" aria-labelledby="sync-import">
      <h3 className="label" id="sync-import">
        {t("import")}
      </h3>
      <form
        className="vstack"
        onSubmit={(e) => {
          e.preventDefault();
          if (path.trim()) setPreviewing(path.trim());
        }}
      >
        <div className="field">
          <label className="label" htmlFor={id}>
            {t("bundleFolder")}
          </label>
          <input
            id={id}
            className="input mono"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder="Sync/outpost-sync-…"
            maxLength={1024}
            value={path}
            onChange={(e) => setPath(e.target.value)}
          />
          <span className="help">
            <Rich text={t("bundleFolderHelp")} code="code" />
          </span>
        </div>
        {bundles.length > 0 && (
          <div className="vstack sync-found">
            <span className="label">{t("inFiles")}</span>
            <ul className="list">
              {bundles.map((b) => (
                <li key={b.path}>
                  <button type="button" className="row" aria-pressed={path === b.path} onClick={() => setPath(b.path)}>
                    <span className="row-main">
                      <span className="row-title">{b.name}</span>
                      <span className="row-meta">{ago(b.modified)}</span>
                    </span>
                    {path === b.path && <Icon name="ok" />}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <button type="submit" className="btn" disabled={busy || !path.trim()}>
          <Icon name="search" />
          {busy ? t("busy") : t("preview")}
        </button>
      </form>
      {previewing && <ImportPreview path={previewing} busy={busy} onClose={() => setPreviewing(null)} />}
    </section>
  );
}

function ImportPreview({ path, busy, onClose }: { path: string; busy: boolean; onClose: () => void }) {
  const t = useT(syncMessages);
  const applyRun = useApplyRun();
  const preview = useSyncImportPreview({ path }, { query: { staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: false } });
  const run = useMutation({
    mutationFn: (skip: string[]) => syncImportBundle({ path, skip }),
    onSuccess: (state) => {
      applyRun(state);
      onClose();
      toast(t("importing"));
    },
  });
  return (
    <PreviewDialog
      title={t("importBundle")}
      preview={preview.data}
      loading={preview.isLoading}
      error={preview.error}
      start={t("import")}
      starting={run.isPending}
      startError={run.error}
      blocked={busy}
      onStart={(skip) => run.mutate(skip)}
      onClose={onClose}
    />
  );
}
