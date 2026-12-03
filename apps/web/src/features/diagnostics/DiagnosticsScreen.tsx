import { useDiagnosticsRun, type DiagCheck, type DiagnosticsReport } from "@outpost/api-client";
import type { StatusState } from "@outpost/ui/outpost.js";
import { useMemo, useState } from "react";
import { Screen } from "../../app/Screen";
import { Banner, Icon } from "../../ui/outpost";
import { SmBadge } from "../system/parts";
import "./diagnostics.css";
import { formatDate, formatNumber, useT, type T } from "../../app/i18n";
import { moduleMessages } from "../modules/messages";
import { diagnosticsMessages } from "./messages";

type DT = T<(typeof diagnosticsMessages)["en"]>;

type Show = "all" | "problems";
type Status = DiagCheck["status"];

/** The groups; `title` is English for the downloaded report, the screen translates `id`. */
const GROUPS: { id: DiagCheck["group"]; title: string }[] = [
  { id: "setup", title: "Setup" },
  { id: "modules", title: "Modules" },
  { id: "storage", title: "Storage" },
  { id: "host", title: "Host" },
];

const TONE: Record<Status, StatusState> = { ok: "ok", info: "info", warn: "cau", fail: "crit" };
const LABEL = { ok: "ok", info: "info", warn: "warning", fail: "problem" } as const satisfies Record<Status, string>;
const isProblem = (c: DiagCheck) => c.status === "warn" || c.status === "fail";

/** Diagnostics: runs core's checks and shows what is broken, with a fix for each. */
export function DiagnosticsScreen() {
  const t = useT(diagnosticsMessages);
  const title = useT(moduleMessages)("label.diagnostics");
  const run = useDiagnosticsRun({ query: { staleTime: 0, refetchOnWindowFocus: false, retry: false } });
  const [show, setShow] = useState<Show>("all");
  const data = run.data;
  const problems = data ? data.counts.fail + data.counts.warn : 0;

  const groups = useMemo(
    () =>
      GROUPS.map((g) => ({
        ...g,
        title: t(g.id),
        help: t(`${g.id}Help`),
        checks: (data?.checks ?? []).filter((c) => c.group === g.id && (show === "all" || isProblem(c))),
      })).filter((g) => g.checks.length),
    [data, show, t],
  );

  const context = data
    ? t("checked", {
        time: formatDate(data.checkedAt, { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
        seconds: formatNumber(data.durationMs / 1000, undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
      })
    : run.isFetching
      ? t("checking")
      : undefined;

  const actions = (
    <>
      <button
        type="button"
        className="btn btn-sm"
        onClick={() => void run.refetch()}
        disabled={run.isFetching}
      >
        <Icon name="refresh" />
        <span className="diag-act-text">{run.isFetching ? t("checking") : t("runAgain")}</span>
      </button>
      {data && (
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => download(data)}>
          <Icon name="download" />
          <span className="diag-act-text">{t("report")}</span>
        </button>
      )}
    </>
  );

  return (
    <Screen module="diagnostics" title={title} context={context} actions={actions}>
      <div className="diag">
        {run.isError && (
          <Banner tone="crit" title={t("couldNotRun")}>
            {t("couldNotRunA")}
            <code>./manage.sh status</code> {t("couldNotRunB")}
          </Banner>
        )}
        {!data && run.isFetching && <p className="help">{t("running")}</p>}

        {data && <Verdict report={data} t={t} />}

        {data && (
          <div className="seg" role="group" aria-label={t("which")}>
            <button type="button" aria-pressed={show === "all"} onClick={() => setShow("all")}>
              {t("all", { count: data.checks.length })}
            </button>
            <button type="button" aria-pressed={show === "problems"} onClick={() => setShow("problems")}>
              {t("problems", { count: problems })}
            </button>
          </div>
        )}

        {data && show === "problems" && !problems && <p className="help">{t("noProblems")}</p>}

        {groups.map((g) => (
          <article className="card" key={g.id}>
            <div className="card-head">
              <h2 className="h2">{g.title}</h2>
              <GroupBadge checks={g.checks} t={t} />
            </div>
            <p className="help">{g.help}</p>
            <ul className="list diag-checks">
              {g.checks.map((c) => (
                <CheckRow key={c.id} check={c} t={t} />
              ))}
            </ul>
          </article>
        ))}
      </div>
    </Screen>
  );
}

function Verdict({ report, t }: { report: DiagnosticsReport; t: DT }) {
  const { fail, warn, info, ok } = report.counts;
  const tally = t("tally", { ok, info, warn, fail });
  if (fail) {
    return (
      <Banner tone="crit" title={t("problemsFound", { count: fail })}>
        {t("problemsBody", { tally })}
      </Banner>
    );
  }
  if (warn) {
    return (
      <Banner tone="cau" title={t("warnings", { count: warn })}>
        {t("warningsBody", { tally })}
      </Banner>
    );
  }
  return (
    <Banner tone="ok" title={t("allGood")}>
      {tally}.
    </Banner>
  );
}

function GroupBadge({ checks, t }: { checks: DiagCheck[]; t: DT }) {
  const fail = checks.filter((c) => c.status === "fail").length;
  const warn = checks.filter((c) => c.status === "warn").length;
  if (fail) return <SmBadge tone="crit">{t("failed", { count: fail })}</SmBadge>;
  if (warn) return <SmBadge tone="cau">{t("warn", { count: warn })}</SmBadge>;
  return <SmBadge tone="ok">{t("ok")}</SmBadge>;
}

function CheckRow({ check: c, t }: { check: DiagCheck; t: DT }) {
  const problem = isProblem(c);
  return (
    <li className={`diag-check is-${c.status}`}>
      <div className="diag-check-head">
        <SmBadge tone={TONE[c.status]}>{t(LABEL[c.status])}</SmBadge>
        <span className="diag-title">{c.title}</span>
      </div>
      <span className={`diag-summary${problem ? " is-problem" : ""}`}>{c.summary}</span>
      {c.details.length > 0 && (
        <ul className="diag-details">
          {c.details.map((d, i) => (
            <li key={i} className="data">
              {d}
            </li>
          ))}
        </ul>
      )}
      {c.fix && (
        <p className="diag-fix">
          <span className="label">{t("fix")}</span> <Code text={c.fix} />
        </p>
      )}
    </li>
  );
}

/** Text with `commands` in backticks shown as code. */
function Code({ text }: { text: string }) {
  return (
    <>
      {text.split("`").map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))}
    </>
  );
}

/** The report as plain text, to keep or send to whoever helps (works over plain HTTP, unlike the clipboard). */
function download(r: DiagnosticsReport) {
  const lines = [
    `Outpost diagnostics${r.hostname ? ` · ${r.hostname}` : ""}${r.version ? ` · v${r.version}` : ""}`,
    `${r.checkedAt} · ${r.counts.ok} ok, ${r.counts.info} info, ${r.counts.warn} warn, ${r.counts.fail} fail`,
  ];
  for (const g of GROUPS) {
    const checks = r.checks.filter((c) => c.group === g.id);
    if (!checks.length) continue;
    lines.push("", `## ${g.title}`);
    for (const c of checks) {
      lines.push(`[${c.status.toUpperCase().padEnd(4)}] ${c.title}: ${c.summary}`);
      for (const d of c.details) lines.push(`         ${d}`);
      if (c.fix) lines.push(`         Fix: ${c.fix}`);
    }
  }
  const url = URL.createObjectURL(new Blob([lines.join("\n") + "\n"], { type: "text/plain" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `outpost-diagnostics-${r.checkedAt.slice(0, 19).replace(/[:T]/g, "-")}.txt`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
