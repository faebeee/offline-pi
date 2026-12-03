import type { ContainerInfo, ContainersInfo, ModuleStatus } from "@outpost/api-client";
import type { StatusState } from "@outpost/ui/outpost.js";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useControlModule, useModules } from "../modules/useModules";
import { fmtBytes, fmtNum, fmtUptime } from "./format";
import { Notice, SmBadge } from "./parts";
import { useT } from "../../app/i18n";
import { systemMessages } from "./messages";

const STATE_TONE: Record<string, StatusState> = {
  running: "ok",
  paused: "cau",
  stopping: "cau",
  exited: "crit",
  stopped: "crit",
};

/** A module's container: `outpost-<id>` (compose service = module id). */
const moduleFor = (mods: ModuleStatus[], c: ContainerInfo) =>
  mods.find((m) => c.name === `outpost-${m.id}`) ?? mods.find((m) => c.service === m.id && c.app === "outpost");

/**
 * "Apps and containers": every container on the host. Rows of optional
 * modules get START / STOP (through useControlModule, admins only);
 * STOP needs a second click within 4 s.
 */
export function ContainersCard({ info }: { info: ContainersInfo }) {
  const t = useT(systemMessages);
  const { data } = useModules();
  const control = useControlModule();
  const [armed, setArmed] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ label: string; action: string; message: string } | null>(null);
  const armTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(armTimer.current), []);

  const mods = (data?.modules ?? []).filter((m) => m.optional && m.installed);
  const ctl = !!data?.control && mods.length > 0;
  const pendingId = control.isPending ? control.variables?.id : undefined;

  const run = (m: ModuleStatus, action: "start" | "stop") => {
    clearTimeout(armTimer.current);
    setArmed(null);
    setFailed(null);
    control.mutate(
      { id: m.id, action },
      { onError: (err) => setFailed({ label: m.label, action, message: err.message }) },
    );
  };
  const arm = (id: string) => {
    clearTimeout(armTimer.current);
    setArmed(id);
    armTimer.current = setTimeout(() => setArmed(null), 4000);
  };

  function controlButton(c: ContainerInfo) {
    if (c.self) return <span className="fg3 body-sm">{t("thisApp")}</span>;
    const m = moduleFor(mods, c);
    if (!m) return null;
    if (m.missing.length) return <span className="fg3 body-sm">{t("runInstall")}</span>;
    const pending = m.id === pendingId ? control.variables?.action : (m.busy ?? undefined);
    if (pending) {
      return (
        <button type="button" className="btn btn-sm btn-ghost" disabled>
          {pending === "stop" ? t("stopping") : t("starting")}
        </button>
      );
    }
    if (c.state === "running" || c.state === "paused") {
      if (armed === m.id) {
        return (
          <button
            type="button"
            className="btn btn-sm btn-crit"
            autoFocus
            aria-label={t("confirmStopLabel", { label: m.label })}
            onClick={() => run(m, "stop")}
          >
            {t("confirmStop")}
          </button>
        );
      }
      return (
        <button type="button" className="btn btn-sm btn-ghost" aria-label={t("stopLabel", { label: m.label })} onClick={() => arm(m.id)}>
          {t("stop")}
        </button>
      );
    }
    if (c.state === "stopping") return null;
    return (
      <button type="button" className="btn btn-sm" aria-label={t("startLabel", { label: m.label })} onClick={() => run(m, "start")}>
        {t("start")}
      </button>
    );
  }

  const running = info.list.filter((c) => c.state === "running").length;
  const unhealthy = info.list.filter((c) => c.health === "unhealthy").length;
  const summary = info.available
    ? t("nRunning", { count: running }) +
      (info.list.length > running ? t("nStopped", { count: info.list.length - running }) : "") +
      (unhealthy ? t("nUnhealthy", { count: unhealthy }) : "")
    : "";
  const cols = ctl ? 8 : 7;
  const host = location.hostname;

  return (
    <article className="card wide">
      <div className="card-head">
        <h2 className="h2">{t("apps")}</h2>
        <span className="label">{summary}</span>
      </div>
      {!info.available && (
        <Notice tone="info" title={t("noContainerData")} body={info.error || t("containerUnavailable")} />
      )}
      {failed && (
        <div role="alert" className="ctl-error">
          <Notice
            tone="crit"
            title={t(failed.action === "start" ? "couldNotStart" : "couldNotStop", { label: failed.label })}
            body={failed.message}
          />
        </div>
      )}
      <div className="table-wrap">
        <table className="table containers-table">
          <thead>
            <tr>
              <th>{t("appContainer")}</th>
              <th>{t("state")}</th>
              <th>{t("ports")}</th>
              <th>{t("uptime")}</th>
              <th className="num">CPU</th>
              <th className="num">{t("memory")}</th>
              <th>{t("image")}</th>
              {ctl && (
                <th>
                  <span className="sr-only">{t("actions")}</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {info.available && !info.list.length && (
              <tr>
                <td colSpan={cols} className="fg3">
                  {t("noContainers")}
                </td>
              </tr>
            )}
            {info.available &&
              info.list.map((c) => {
                const mod = moduleFor(mods, c);
                const group = mod?.label || c.service || c.app;
                let stateText = c.state;
                if (c.state !== "running" && c.exitCode != null) stateText += ` (${c.exitCode})`;
                const healthTone: StatusState = c.health === "healthy" ? "ok" : c.health === "unhealthy" ? "crit" : "cau";
                const tone: StatusState =
                  c.state === "running" && c.health === "unhealthy" ? "crit" : (STATE_TONE[c.state] ?? "off");
                const since = c.state === "running" ? c.startedAt : c.finishedAt;
                const age = since ? fmtUptime(Math.max(0, (Date.now() - since) / 1000)) : "--";
                return (
                  <tr key={c.id}>
                    <td>
                      {group ? (
                        <>
                          <b>{group}</b>
                          <span className="sub">{c.name}</span>
                        </>
                      ) : (
                        <b>{c.name}</b>
                      )}
                    </td>
                    <td>
                      <span className="badges">
                        <SmBadge tone={tone}>{stateText}</SmBadge>
                        {c.health && <SmBadge tone={healthTone}>{c.health}</SmBadge>}
                      </span>
                    </td>
                    <td>
                      <Ports c={c} mod={mod} host={host} local={t("local")} hostNetwork={t("hostNetwork")} />
                    </td>
                    <td>{c.state === "running" ? age : <span className="fg3">{t("agoTime", { time: age })}</span>}</td>
                    <td className="num">{c.cpuPercent == null ? "--" : `${fmtNum(c.cpuPercent, 1)}%`}</td>
                    <td className="num">{c.memoryBytes == null ? "--" : fmtBytes(c.memoryBytes)}</td>
                    <td className="fg2">{(c.image || "--").replace(/^localhost\//, "")}</td>
                    {ctl && <td className="ctl">{controlButton(c)}</td>}
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>
    </article>
  );
}

/** Modules are reached under their path in this app; their own port is loopback only. */
function Ports({
  c,
  mod,
  host,
  local,
  hostNetwork,
}: {
  c: ContainerInfo;
  mod: ModuleStatus | undefined;
  host: string;
  local: string;
  hostNetwork: string;
}) {
  if (mod) {
    return (
      <>
        {c.state === "running" ? <Link to={mod.path}>{mod.path}</Link> : mod.path}
        {c.ports.length > 0 && <span className="fg3"> ({c.ports.map((p) => p.hostPort).join(", ")}, {local})</span>}
      </>
    );
  }
  if (!c.ports.length) return c.hostNetwork ? <span className="fg3">{hostNetwork}</span> : <>--</>;
  return (
    <>
      {c.ports.map((p, i) => (
        <span key={`${p.hostPort}/${p.protocol}`}>
          {i > 0 && ", "}
          {p.protocol === "tcp" && c.state === "running" ? (
            <>
              <a href={`http://${host}:${p.hostPort}/`} target="_blank" rel="noopener">
                {p.hostPort}
              </a>
              {p.containerPort !== p.hostPort && <span className="fg3">→{p.containerPort}</span>}
            </>
          ) : (
            `${p.hostPort}/${p.protocol}`
          )}
        </span>
      ))}
      {c.hostNetwork && <span className="fg3"> (host)</span>}
    </>
  );
}
