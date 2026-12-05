import type { DashboardSystem, DashboardCheck, DashboardPoint } from "@outpost/api-client";
import { Link } from "@tanstack/react-router";
import { formatNumber, useT } from "../../app/i18n";
import { Badge, Icon } from "../../ui/outpost";
import { Cells } from "../system/parts";
import { fmtUptime } from "../system/format";
import { homeMessages } from "./messages";

const ICON: Record<DashboardCheck["id"], string> = {
  power: "power",
  temperature: "thermo",
  cpu: "pulse",
  memory: "layers",
  disk: "storage",
  internet: "signal",
  modules: "hub",
};

/** How full a reading's bar is: temperature over 0–90 °C, the rest in percent. */
const RATIO: Partial<Record<DashboardCheck["id"], (v: number) => number>> = {
  temperature: (v) => v / 90,
  cpu: (v) => v / 100,
  memory: (v) => v / 100,
  disk: (v) => v / 100,
};

/**
 * How healthy the outpost's computer is: one badge for all of it, then each
 * reading with its colour (power, temperature, CPU, memory, disk, internet,
 * modules) and the last hour of CPU and temperature. Every account sees it
 * (the status strip shows the same); the System screen has the details.
 */
export function SystemPanel({ system, isAdmin }: { system: DashboardSystem; isAdmin: boolean }) {
  const t = useT(homeMessages);
  return (
    <section className="card dash-panel" aria-labelledby="dash-system-title">
      <div className="card-head">
        <h2 className="h2" id="dash-system-title">
          {t("system")}
        </h2>
        <Badge state={system.level}>{t(`health.${system.level}`)}</Badge>
      </div>
      {system.checks.length <= 1 && <p className="help">{t("noSample")}</p>}
      <ul className="dash-checks">
        {system.checks.map((c) => (
          <Check key={c.id} c={c} />
        ))}
      </ul>
      {system.history.filter((p) => p.cpu !== null || p.temp !== null).length > 1 && <Spark points={system.history} label={t("lastHour")} />}
      <div className="dash-system-foot label">
        {system.uptimeSec !== null && <span>{t("uptime", { time: fmtUptime(system.uptimeSec) })}</span>}
        {system.powerEvents > 0 && <span className="i-cau">{t("powerEvents", { count: system.powerEvents })}</span>}
        {system.troubleSinceBoot && <span className="i-cau">{t("troubleSinceBoot")}</span>}
        {isAdmin && (
          <Link to="/system" className="dash-system-link">
            {t("details")}
          </Link>
        )}
      </div>
    </section>
  );
}

function Check({ c }: { c: DashboardCheck }) {
  const t = useT(homeMessages);
  const ratio = RATIO[c.id];
  let value: string;
  if (c.id === "internet") value = t(`net.${(c.state ?? "disabled") as "online"}`);
  else if (c.id === "modules") value = c.of ? t("modulesRunning", { running: c.value ?? 0, of: c.of }) : t("modulesNone");
  else if (c.value === null) value = t("noReading");
  else if (c.id === "power") value = `${formatNumber(c.value, undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} V · ${c.tone === "ok" ? t("powerOk") : t("powerLow")}`;
  else if (c.id === "temperature") value = `${formatNumber(c.value, undefined, { maximumFractionDigits: 0 })} °C`;
  else value = `${formatNumber(c.value, undefined, { maximumFractionDigits: 0 })} %`;
  // power without a reading but with a tone (no PMIC): just the word
  if (c.id === "power" && c.value === null && c.tone !== "off") value = c.tone === "ok" ? t("powerOk") : t("powerLow");
  const tone = c.tone === "off" ? "off" : c.tone;
  return (
    <li className={`dash-check is-${tone}`}>
      <Icon name={ICON[c.id]} className={`i-${tone}`} />
      <span className="dash-check-name">{t(`check.${c.id}`)}</span>
      <span className="dash-check-value">{value}</span>
      {ratio && c.value !== null && c.tone !== "off" ? (
        <Cells ratio={ratio(c.value)} tone={c.tone as "ok" | "cau" | "crit"} />
      ) : (
        <span aria-hidden="true" />
      )}
    </li>
  );
}

/** CPU (solid) and temperature (dashed) over the last hour, 0–100 on one scale (% and °C). */
function Spark({ points, label }: { points: DashboardPoint[]; label: string }) {
  const W = 300;
  const H = 48;
  // a fixed hour ending at the newest point: a short history is a short line on the right
  const span = 60 * 60_000;
  const t0 = points[points.length - 1]!.t - span;
  const path = (key: "cpu" | "temp") => {
    let d = "";
    let pen = false;
    for (const p of points) {
      const v = p[key];
      if (v === null || v === undefined) {
        pen = false;
        continue;
      }
      const x = ((p.t - t0) / span) * W;
      const y = H - (Math.max(0, Math.min(100, v)) / 100) * H;
      d += `${pen ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`;
      pen = true;
    }
    return d;
  };
  return (
    <figure className="dash-spark">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={label}>
        <path d={path("cpu")} className="dash-spark-cpu" />
        <path d={path("temp")} className="dash-spark-temp" />
      </svg>
      <figcaption className="label">{label}</figcaption>
    </figure>
  );
}
