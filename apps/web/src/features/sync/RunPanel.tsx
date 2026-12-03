import { syncCancel, type RunState } from "@outpost/api-client";
import { utcTime } from "@outpost/ui/outpost.js";
import { ago } from "../../app/format";
import { useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Fragment } from "react";
import { Badge, Banner, Icon, Progress } from "../../ui/outpost";
import { amount, datasetLabel, runState, runTitle } from "./lib";
import { useT } from "../../app/i18n";
import { syncMessages } from "./messages";

/** The running sync, import or export, or the last one since core started. */
export function RunPanel({ run }: { run: RunState }) {
  const t = useT(syncMessages);
  const cancel = useMutation({ mutationFn: () => syncCancel() });
  const running = run.state === "running";
  const st = runState(run.state);
  const where = [run.dataset ? datasetLabel(run.dataset) : null, run.item].filter(Boolean).join(" · ");
  const ratio = run.total ? Math.min(1, (run.bytes ?? 0) / run.total) : 0;
  const when = running
    ? t("started", { time: utcTime(run.startedAt) })
    : run.finishedAt
      ? t("ended", { time: utcTime(run.finishedAt), age: ago(run.finishedAt / 1000) })
      : "";

  return (
    <article className={`card sync-run${running ? " brackets" : ""}`} aria-live="polite">
      <div className="card-head">
        <div className="row-main">
          <span className="label">
            {running ? t("run.running") : t("lastRun")}
            {run.auto ? t("automatic") : ""}
          </span>
          <h2 className="h2">{runTitle(run)}</h2>
        </div>
        <Badge key={st.label} state={st.state} className={`badge-sm${running ? " is-busy" : ""}`}>
          {st.label}
        </Badge>
      </div>

      {running && (
        <div className="sync-progress">
          <div className="progress-head">
            <span className="label">{run.stage}</span>
            {run.total ? (
              <span className="data body-sm">
                {Math.round(ratio * 100)}% · {amount(run.bytes ?? 0, run.total)}
              </span>
            ) : null}
          </div>
          <Progress ratio={ratio} />
          {where && <span className="body-sm fg2">{where}</span>}
        </div>
      )}

      {run.results.length > 0 && (
        <dl className="kv">
          {run.results.map((r) => (
            <Fragment key={r.dataset}>
              <dt>{datasetLabel(r.dataset)}</dt>
              <dd>{r.summary}</dd>
            </Fragment>
          ))}
        </dl>
      )}

      {run.error && (
        <Banner tone={run.state === "cancelled" ? "info" : "crit"} title={run.state === "cancelled" ? t("cancelled") : t("failed")}>
          {run.error}
        </Banner>
      )}

      {run.kind === "export" && run.path && run.state === "done" && (
        <Banner
          tone="ok"
          title={t("bundleWritten")}
          action={
            <Link to="/files" search={{ path: run.path }} className="btn btn-sm">
              <Icon name="folder" />
              {t("openInFiles")}
            </Link>
          }
        >
          <code>{run.path}</code> {t("bundleWrittenBody")}
        </Banner>
      )}

      {run.log.length > 0 && <pre className="sync-log">{run.log.slice(-6).join("\n")}</pre>}

      <div className="sync-run-foot">
        <span className="label">{when}</span>
        {running && (
          <button type="button" className="btn" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
            <Icon name="close" />
            {cancel.isPending ? t("stopping") : t("cancel")}
          </button>
        )}
      </div>
      {running && <p className="help">{t("cancelHelp")}</p>}
      {cancel.error && (
        <Banner tone="crit" title={t("cantCancel")}>
          {cancel.error.message}
        </Banner>
      )}
    </article>
  );
}
