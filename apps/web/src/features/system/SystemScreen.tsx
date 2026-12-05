import type { HistoryPoint, PowerEvent, Snapshot } from "@outpost/api-client";
import { utcClock, utcDate } from "@outpost/ui/outpost.js";
import { ago } from "../../app/format";
import { useEffect, useState } from "react";
import { Screen } from "../../app/Screen";
import { ConnectionsCard } from "./ConnectionsCard";
import { ContainersCard } from "./ContainersCard";
import {
  fmtBytes,
  fmtNum,
  fmtRate,
  fmtUptime,
  pctLevel,
  pctTone,
  SEV_RANK,
  tempLevel,
  TONE,
  unitFmt,
  voltLevel,
  type Level,
} from "./format";
import { LineChart, type Range, type Series } from "./LineChart";
import { PowerEventsCard } from "./PowerEvents";
import { BackupCard } from "./BackupCard";
import { PackageCard } from "./PackageCard";
import { UpdateCard } from "./update";
import { Bar, Kv, Notice, Readout, SignalBars, SmBadge } from "./parts";
import { useSystemLive, type LinkState } from "./useSystemLive";
import "./system.css";
import { fixed } from "../../app/format";
import { formatList, useT, type T } from "../../app/i18n";
import { systemMessages } from "./messages";
import { ModuleSwitches } from "../modules/ModuleSwitches";

type ST = T<(typeof systemMessages)["en"]>;

const RANGE_KEY = "pi-monitor-range";
function readRange(): Range {
  try {
    const saved = localStorage.getItem(RANGE_KEY);
    if (saved === "live" || saved === "day") return saved;
  } catch {
    /* storage unavailable */
  }
  return "live";
}

/** The charts' series, labelled in the language in use. */
function seriesOf(t: ST) {
  return {
    temp: [{ key: "temp", label: t("cpuTemp"), tone: "info", fmt: unitFmt("°C", 1) }] as Series[],
    volt: [{ key: "volt", label: t("input"), tone: "info", fmt: unitFmt("V", 3) }] as Series[],
    cpu: [{ key: "cpu", label: "CPU", tone: "info", fmt: unitFmt("%", 1) }] as Series[],
    mem: [{ key: "mem", label: t("memory"), tone: "info", fmt: unitFmt("%", 1) }] as Series[],
    net: [
      { key: "rx", label: t("down"), tone: "info", fmt: fmtRate },
      { key: "tx", label: t("up"), tone: "fg2", dashed: true, fmt: fmtRate },
    ] as Series[],
  };
}

/** System dashboard: health, power, storage, containers, connections of the Pi. */
export function SystemScreen() {
  const t = useT(systemMessages);
  const { snap: s, live, minutes, events, intervalMs, link } = useSystemLive();
  const [range, setRange] = useState<Range>(readRange);
  const chooseRange = (r: Range) => {
    setRange(r);
    try {
      localStorage.setItem(RANGE_KEY, r);
    } catch {
      /* storage unavailable */
    }
  };


  useEffect(() => {
    if (!s) return;
    const prev = document.title;
    document.title = `${s.system.hostname} · ${t("system")}`;
    return () => {
      document.title = prev;
    };
  }, [s?.system.hostname, t]);

  const points = range === "live" ? live : minutes;
  const chart = { points, range, intervalMs };
  const health = s ? healthOf(s, t) : { crit: [], cau: [], past: "" };

  const rangeToggle = (
    <div className="seg range" role="group" aria-label={t("chartRange")}>
      {(
        [
          ["live", "15 min"],
          ["day", "24 h"],
        ] as const
      ).map(([r, label]) => (
        <button key={r} type="button" aria-pressed={range === r} onClick={() => chooseRange(r)}>
          {label}
        </button>
      ))}
    </div>
  );
  const context = s
    ? [s.system.model || t("unknownHardware"), s.system.os, t("upFor", { time: fmtUptime(s.system.uptimeSec) })].filter(Boolean).join(" · ")
    : t("waiting");

  return (
    <Screen module="system" title={s?.system.hostname ?? t("connecting")} actions={rangeToggle} context={context}>
      <div className="sys">
        {health.crit.length > 0 && (
          <div className="sys-pinned" role="alert">
            <Notice tone="crit" title={t("attention")} body={health.crit.join(" ")} />
          </div>
        )}
        <Notices s={s} link={link} health={health} t={t} />
        {s && <Dashboard s={s} chart={chart} events={events} tr={t} />}
      </div>
    </Screen>
  );
}

// ------------------------------------------------------------- health
type Health = { crit: string[]; cau: string[]; past: string };

function healthOf(s: Snapshot, tr: ST): Health {
  const crit: string[] = [];
  const cau: string[] = [];
  const past: string[] = [];
  const t = s.throttle;
  const uv = s.power.underVoltageNow ?? t?.now.underVoltage;
  if (uv) crit.push(tr("underVoltageNow"));
  if (t?.now.throttled) crit.push(tr("throttledNow"));
  if (t?.now.freqCapped) cau.push(tr("cappedNow"));
  if (t?.now.softTempLimit) cau.push(tr("softLimitNow"));
  const tl = tempLevel(s.temps.cpu);
  if (tl && tl !== "good") (tl === "warning" ? cau : crit).push(tr("cpuTempIs", { temp: fmtNum(s.temps.cpu, 1) }));
  const vl = voltLevel(s.power.inputVolts);
  if (vl && vl !== "good" && !uv) (vl === "warning" ? cau : crit).push(tr("voltLow", { volts: fmtNum(s.power.inputVolts, 2) }));
  for (const d of s.disks) {
    const pct = (d.used / d.total) * 100;
    if (pct >= 90) (pct >= 95 ? crit : cau).push(tr("diskFull", { mount: d.mount, pct: fixed(pct, 0) }));
  }
  if (s.power.usbOverCurrent) cau.push(tr("usbOverCurrent"));
  for (const c of s.containers?.list ?? []) {
    const name = c.app || c.name;
    if (c.state === "running" && c.health === "unhealthy") cau.push(tr("unhealthy", { name }));
    else if (c.state !== "running" && c.restartPolicy === "always") cau.push(tr("notRunning", { name, state: c.state }));
  }
  if (t && !t.now.underVoltage && t.sinceBoot.underVoltage) past.push(tr("pastUnderVoltage"));
  if (t && !t.now.throttled && t.sinceBoot.throttled) past.push(tr("pastThrottling"));
  if (t && !t.now.freqCapped && t.sinceBoot.freqCapped) past.push(tr("pastCapping"));
  const psu = s.power.psuMaxCurrentMa;
  const pastText = past.length
    ? tr("sinceBoot", { what: formatList(past), psu: psu != null && psu < 5000 ? tr("psuOnly", { amps: fixed(psu / 1000, 1) }) : "" })
    : "";
  return { crit, cau, past: pastText };
}

/** Caution/ok banners and the link-lost notice (the critical one is pinned above). */
function Notices({ s, link, health, t }: { s: Snapshot | null; link: LinkState; health: Health; t: ST }) {
  const { crit, cau, past } = health;
  const age = s ? t("showingFrom", { age: ago(s.ts / 1000).toLowerCase() }) : t("noData");
  return (
    <div className="notices" aria-live="polite">
      {link === "error" && <Notice tone="crit" title={t("noLink")} body={t("retrying", { age })} />}
      {(link === "connecting" || link === "reconnecting") && (
        <Notice tone="cau" title={link === "connecting" ? t("connectingMonitor") : t("reconnecting")} body={age} />
      )}
      {s && cau.length > 0 && <Notice tone="cau" title={t("checkPi")} body={cau.join(" ")} />}
      {s && past && <Notice tone="cau" title={t("powerSinceBoot")} body={past} />}
      {s && !crit.length && !cau.length && !past && <Notice tone="ok" title={t("allNormal")} />}
    </div>
  );
}

// ------------------------------------------------------------- dashboard
const FLAGS = [
  ["underVoltage", "flagUnderVoltage", "crit"],
  ["throttled", "flagThrottled", "crit"],
  ["freqCapped", "flagCapped", "cau"],
  ["softTempLimit", "flagSoftLimit", "cau"],
] as const;

function Dashboard({
  s,
  chart,
  events,
  tr,
}: {
  s: Snapshot;
  chart: { points: HistoryPoint[]; range: Range; intervalMs: number };
  events: PowerEvent[];
  tr: ST;
}) {
  const S = seriesOf(tr);
  const sys = s.system;
  const p = s.power;
  const t = s.throttle;
  const m = s.memory;

  // readouts
  const tc = s.temps.cpu;
  const tempLvl = tempLevel(tc);
  const fan = s.fan;
  const voltExtras = [
    p.inputVolts != null && p.coreVolts != null ? tr("coreVolts", { volts: fmtNum(p.coreVolts, 3) }) : null,
    p.socWatts != null ? `${fmtNum(p.socWatts, 2)} W` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const voltLvl = p.inputVolts != null ? voltLevel(p.inputVolts) : null;
  const cpuLvl = pctLevel(s.cpu.usage);
  const memPct = m ? (m.used / m.total) * 100 : null;
  const memLvl = pctLevel(memPct);

  // corner brackets on the readout that matters most (the worst one, else temperature)
  const levels: (Level | null)[] = [tempLvl, voltLvl, null, memLvl === "good" ? null : memLvl];
  let focus = 0;
  let rank = 0;
  levels.forEach((l, i) => {
    const r = l ? SEV_RANK[l] : 0;
    if (r > rank) {
      rank = r;
      focus = i;
    }
  });

  const volt =
    p.inputVolts != null
      ? {
          label: tr("input5v"),
          value: fmtNum(p.inputVolts, 2),
          badgeLabel: voltLvl === "good" ? tr("sev.good") : tr("low"),
          ratio: (p.inputVolts - 4.6) / 0.6,
          meta: voltExtras,
        }
      : p.coreVolts != null
        ? { label: tr("coreVoltage"), value: fmtNum(p.coreVolts, 3), ratio: null, meta: voltExtras }
        : { label: tr("voltage"), value: "--", ratio: null, meta: s.vcgencmd ? tr("noReading") : tr("vcgencmdMissing") };

  return (
    <>
      <section className="readouts" aria-label={tr("keyReadings")}>
        <Readout
          label={tr("cpuTemp")}
          unit="°C"
          value={fmtNum(tc, 1)}
          level={tempLvl}
          ratio={tc == null ? null : tc / 90}
          meta={fan ? tr("fanRpm", { rpm: fan.rpm ?? "--" }) : tr("noFan")}
          focus={focus === 0}
        />
        <Readout unit="V" level={voltLvl} focus={focus === 1} {...volt} />
        <Readout
          label={tr("cpuUsage")}
          unit="%"
          value={fmtNum(s.cpu.usage, 0)}
          level={null}
          ratio={s.cpu.usage == null ? null : s.cpu.usage / 100}
          cellTone={cpuLvl ? TONE[cpuLvl] : "ok"}
          meta={tr("loadCores", { load: fixed(s.cpu.load[0] ?? 0, 2), cores: s.cpu.cores.length })}
          focus={focus === 2}
        />
        <Readout
          label={tr("memory")}
          unit="%"
          value={fmtNum(memPct, 0)}
          level={memLvl === "good" ? null : memLvl}
          ratio={memPct == null ? null : memPct / 100}
          cellTone={memLvl ? TONE[memLvl] : "ok"}
          meta={m ? tr("usedOf", { used: fmtBytes(m.used), total: fmtBytes(m.total) }) : tr("noReading")}
          focus={focus === 3}
        />
      </section>

      <div className="cards">
        <article className="card">
          <div className="card-head">
            <h2 className="h2">{tr("temperature")}</h2>
          </div>
          <Kv
            rows={[
              ...s.temps.sensors
                .filter((x) => x.name !== "CPU")
                .map((x): [string, string] => [x.name, `${fmtNum(x.celsius, 1)} °C`]),
              fan
                ? [tr("fan"), `${fan.rpm ?? "--"} rpm${fan.pwmPercent != null ? ` (${fan.pwmPercent}%)` : ""}`]
                : [tr("fan"), tr("notDetected")],
              [tr("softTempLimit"), t ? (t.now.softTempLimit ? tr("active") : tr("inactive")) : null],
            ]}
          />
          <LineChart {...chart} series={S.temp} opts={{ label: tr("tempOverTime"), minSpan: 10 }} />
        </article>

        <article className="card">
          <div className="card-head">
            <h2 className="h2">{tr("power")}</h2>
          </div>
          <Kv
            rows={[
              [tr("inputVoltage"), p.inputVolts != null ? `${fmtNum(p.inputVolts, 3)} V` : null],
              [tr("coreVoltage"), p.coreVolts != null ? `${fmtNum(p.coreVolts, 3)} V` : null],
              [tr("boardPower"), p.socWatts != null ? `${fmtNum(p.socWatts, 2)} W` : null],
              [
                tr("psuMax"),
                p.psuMaxCurrentMa != null
                  ? `${fixed(p.psuMaxCurrentMa / 1000, 1)} A${p.psuMaxCurrentMa < 5000 ? tr("not5a") : ""}`
                  : null,
              ],
              [tr("usbLimit"), p.usbHighCurrent == null ? null : p.usbHighCurrent ? `${fixed(1.6, 1)} A` : "600 mA"],
              [tr("usbOver"), p.usbOverCurrent == null ? null : p.usbOverCurrent ? tr("detected") : tr("no")],
              !s.vcgencmd && ["vcgencmd", tr("unavailable")],
            ]}
          />
          <LineChart
            {...chart}
            hidden={p.inputVolts == null}
            series={S.volt}
            opts={{ label: tr("voltOverTime"), minSpan: 0.2, axisFmt: (v) => fixed(v, 2) }}
          />
          {p.rails.length > 0 && (
            <details className="details">
              <summary className="label">{tr("pmicRails")}</summary>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>{tr("rail")}</th>
                      <th className="num">{tr("volts")}</th>
                      <th className="num">{tr("amps")}</th>
                      <th className="num">{tr("watts")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.rails.map((r) => (
                      <tr key={r.name}>
                        <td>{r.name}</td>
                        <td className="num">{fmtNum(r.volts, 3)}</td>
                        <td className="num">{fmtNum(r.amps, 3)}</td>
                        <td className="num">{r.volts != null && r.amps != null ? fmtNum(r.volts * r.amps, 2) : "--"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </article>

        <article className="card">
          <div className="card-head">
            <h2 className="h2">{tr("throttleFlags")}</h2>
            <span className="label">{t?.raw ?? ""}</span>
          </div>
          <p className="help">{tr("flagsHelp")}</p>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{tr("flag")}</th>
                  <th>{tr("now")}</th>
                  <th>{tr("sinceBootCol")}</th>
                </tr>
              </thead>
              <tbody>
                {!t && p.underVoltageNow == null ? (
                  <tr>
                    <td colSpan={3} className="fg3">
                      {s.vcgencmd ? tr("noFlags") : tr("noFlagsVcgencmd")}
                    </td>
                  </tr>
                ) : (
                  FLAGS.map(([k, label, tone]) => {
                    const now = k === "underVoltage" ? (p.underVoltageNow ?? t?.now.underVoltage) : t?.now[k];
                    const boot = t?.sinceBoot[k];
                    return (
                      <tr key={k}>
                        <td>{tr(label)}</td>
                        <td>
                          {now == null ? (
                            <SmBadge tone="off">{tr("na")}</SmBadge>
                          ) : now ? (
                            <SmBadge tone={tone}>{tr("activeBadge")}</SmBadge>
                          ) : (
                            <SmBadge tone="ok">{tr("noBadge")}</SmBadge>
                          )}
                        </td>
                        <td>
                          {boot == null ? (
                            <SmBadge tone="off">{tr("na")}</SmBadge>
                          ) : boot ? (
                            <SmBadge tone="cau">{tr("seen")}</SmBadge>
                          ) : (
                            <SmBadge tone="ok">{tr("noBadge")}</SmBadge>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </article>

        <article className="card">
          <div className="card-head">
            <h2 className="h2">CPU</h2>
          </div>
          <div className="cores">
            {s.cpu.cores.map((c, i) => {
              const mhz = s.cpu.freqMhz[i];
              return (
                <div className="core" key={i}>
                  <div className="progress-head">
                    <span className="label">{tr("core", { n: i })}</span>
                    <span className="data">
                      {fmtNum(c, 0)}%{mhz ? ` · ${mhz} MHz` : ""}
                    </span>
                  </div>
                  <Bar ratio={c / 100} cells={20} tone={pctTone(pctLevel(c))} label={tr("coreUsage", { n: i })} />
                </div>
              );
            })}
          </div>
          <Kv
            rows={[
              [tr("loadMin"), s.cpu.load.map((l) => fixed(l, 2)).join(" / ")],
              [tr("maxFreq"), s.cpu.maxFreqMhz ? `${s.cpu.maxFreqMhz} MHz` : null],
              [tr("freqCapped"), t ? (t.now.freqCapped ? tr("yes") : tr("no")) : null],
              [tr("throttled"), t ? (t.now.throttled ? tr("yes") : tr("no")) : null],
            ]}
          />
          <LineChart {...chart} series={S.cpu} opts={{ label: tr("cpuOverTime"), min: 0, ceil: 100 }} />
        </article>

        <article className="card">
          <div className="card-head">
            <h2 className="h2">{tr("memory")}</h2>
          </div>
          {m && (
            <Kv
              rows={[
                [tr("used"), fmtBytes(m.used)],
                [tr("available"), fmtBytes(m.available)],
                [tr("total"), fmtBytes(m.total)],
                [tr("swap"), m.swapTotal ? tr("usedOf", { used: fmtBytes(m.swapUsed), total: fmtBytes(m.swapTotal) }) : tr("off")],
              ]}
            />
          )}
          <LineChart {...chart} series={S.mem} opts={{ label: tr("memOverTime"), min: 0, ceil: 100 }} />
        </article>

        <article className="card">
          <div className="card-head">
            <h2 className="h2">{tr("storage")}</h2>
          </div>
          <div className="disks">
            {!s.disks.length && <p className="help">{tr("noDevices")}</p>}
            {s.disks.map((d) => {
              const pct = (d.used / d.total) * 100;
              return (
                <div className="disk" key={d.mount}>
                  <div className="progress-head">
                    <span className="data disk-mount">
                      {d.mount}{" "}
                      {pct >= 90 && (
                        <SmBadge tone={pct >= 95 ? "crit" : "cau"}>{pct >= 95 ? tr("full") : tr("nearlyFull")}</SmBadge>
                      )}
                    </span>
                    <span className="data fg2">
                      {fixed(pct, 0)}% · {fmtBytes(d.used)} / {fmtBytes(d.total)}
                    </span>
                  </div>
                  <Bar
                    ratio={pct / 100}
                    cells={32}
                    tone={pct >= 95 ? "crit" : pct >= 90 ? "cau" : undefined}
                    label={tr("mountUsed", { mount: d.mount })}
                  />
                  <span className="label">
                    {tr("free", { free: fmtBytes(d.free) })} · {d.device} · {d.fstype}
                  </span>
                </div>
              );
            })}
          </div>
          <Kv
            rows={
              s.diskIo
                ? [
                    [tr("diskRead"), fmtRate(s.diskIo.readBps)],
                    [tr("diskWrite"), fmtRate(s.diskIo.writeBps)],
                  ]
                : []
            }
          />
        </article>

        <article className="card">
          <div className="card-head">
            <h2 className="h2">{tr("network")}</h2>
            {s.wifi && (
              <span className="wifi" aria-label={tr("wifiSignal", { dbm: s.wifi.signalDbm, quality: s.wifi.quality })}>
                <SignalBars level={s.wifi.quality / 20} />
                <span className="data">{s.wifi.signalDbm} dBm</span>
              </span>
            )}
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{tr("iface")}</th>
                  <th className="num">{tr("down")}</th>
                  <th className="num">{tr("up")}</th>
                </tr>
              </thead>
              <tbody>
                {s.network.length ? (
                  s.network.map((n) => (
                    <tr key={n.iface}>
                      <td>{n.iface}</td>
                      <td className="num">{fmtRate(n.rxBps)}</td>
                      <td className="num">{fmtRate(n.txBps)}</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={3} className="fg3">
                      {tr("noIfaces")}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <Kv
            rows={[
              s.wifi && [`Wi-Fi (${s.wifi.iface})`, `${s.wifi.signalDbm} dBm (${s.wifi.quality}%)`],
              ...sys.addresses.map((a): [string, string] => [`IP ${a.iface}`, a.address]),
            ]}
          />
          <div className="legend">
            <span className="sw-rx">{tr("download")}</span>
            <span className="sw-tx">{tr("uploadDashed")}</span>
          </div>
          <LineChart
            {...chart}
            series={S.net}
            opts={{ label: tr("netOverTime"), min: 0, minSpan: 1024, axisFmt: (v) => fmtBytes(v, 0) }}
          />
        </article>

        <ModuleSwitches />
        <ContainersCard info={s.containers} />
        <ConnectionsCard conn={s.connections} />

        <article className="card">
          <div className="card-head">
            <h2 className="h2">{tr("system")}</h2>
          </div>
          <Kv
            rows={[
              [tr("hostname"), sys.hostname],
              [tr("model"), sys.model],
              [tr("os"), sys.os],
              [tr("kernel"), sys.kernel],
              [tr("arch"), sys.arch],
              [tr("uptime"), fmtUptime(sys.uptimeSec)],
              [tr("processes"), sys.processes],
              [tr("lastUpdate"), `${utcDate(s.ts)} ${utcClock(s.ts)}`],
            ]}
          />
        </article>

        <UpdateCard />
        <BackupCard />
        <PackageCard />
        <PowerEventsCard events={events} />
      </div>
    </>
  );
}
