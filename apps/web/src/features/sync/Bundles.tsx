import { syncExportBundle, syncImportBundle, useFilesList, useSyncImportPreview, type ExportRequestDatasetsItem } from "@outpost/api-client";
import { ago, toast } from "@outpost/ui/outpost.js";
import { useMutation } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Banner, Icon } from "../../ui/outpost";
import { DATASET_INFO, DATASETS, type Dataset } from "./lib";
import { PreviewDialog } from "./PreviewDialog";
import { useApplyRun } from "./useSyncLive";

/** Bundles: export to a folder in Files, import from Files or a USB drive. */
export function Bundles({ busy }: { busy: boolean }) {
  return (
    <article className="card">
      <div className="card-head">
        <h2 className="h2">Bundles</h2>
        <span className="label">USB drive or download</span>
      </div>
      <p className="help">
        For devices that never meet on a network: export a bundle here, carry it over on a USB drive (or download it from
        Files) and import it there.
      </p>
      <div className="sync-bundles">
        <ExportForm busy={busy} />
        <ImportForm busy={busy} />
      </div>
    </article>
  );
}

function ExportForm({ busy }: { busy: boolean }) {
  const applyRun = useApplyRun();
  const [chosen, setChosen] = useState<Set<Dataset>>(new Set(DATASETS));
  const exp = useMutation({
    mutationFn: () => syncExportBundle({ datasets: DATASETS.filter((d) => chosen.has(d)) as ExportRequestDatasetsItem[] }),
    onSuccess: (run) => {
      applyRun(run);
      toast("Writing the bundle into Files.");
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
        Export
      </h3>
      <p className="body-sm fg2">
        All of each chosen dataset, into <code>Sync/</code> in Files. For a paired device, use Export on its card: that
        bundle holds what you send it and is signed.
      </p>
      <div className="sync-export-sets">
        {DATASETS.map((d) => (
          <label key={d} className="check">
            <input type="checkbox" checked={chosen.has(d)} onChange={(e) => toggle(d, e.target.checked)} />
            {DATASET_INFO[d].label}
          </label>
        ))}
      </div>
      <button type="button" className="btn" disabled={busy || exp.isPending || chosen.size === 0} onClick={() => exp.mutate()}>
        <Icon name="download" />
        {busy ? "Busy · a run is going" : "Export bundle"}
      </button>
      {exp.error && (
        <Banner tone="crit" title="Export did not start">
          {exp.error.message}
        </Banner>
      )}
    </section>
  );
}

function ImportForm({ busy }: { busy: boolean }) {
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
        Import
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
            Bundle folder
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
            A folder in Files (<code>Sync/outpost-sync-…</code>) or a full path on the Pi, e.g. a USB drive:{" "}
            <code>/media/usb/outpost-sync-…</code>
          </span>
        </div>
        {bundles.length > 0 && (
          <div className="vstack sync-found">
            <span className="label">In Files</span>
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
          {busy ? "Busy · a run is going" : "Preview"}
        </button>
      </form>
      {previewing && <ImportPreview path={previewing} busy={busy} onClose={() => setPreviewing(null)} />}
    </section>
  );
}

function ImportPreview({ path, busy, onClose }: { path: string; busy: boolean; onClose: () => void }) {
  const applyRun = useApplyRun();
  const preview = useSyncImportPreview({ path }, { query: { staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: false } });
  const run = useMutation({
    mutationFn: (skip: string[]) => syncImportBundle({ path, skip }),
    onSuccess: (state) => {
      applyRun(state);
      onClose();
      toast("Importing the bundle.");
    },
  });
  return (
    <PreviewDialog
      title="Import a bundle"
      preview={preview.data}
      loading={preview.isLoading}
      error={preview.error}
      start="Import"
      starting={run.isPending}
      startError={run.error}
      blocked={busy}
      onStart={(skip) => run.mutate(skip)}
      onClose={onClose}
    />
  );
}
