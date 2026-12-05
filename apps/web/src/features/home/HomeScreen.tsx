import {
  getDashboardGetQueryKey,
  useDashboardGet,
  type AttentionItem,
  type Dashboard,
  type ModuleStatus,
} from "@outpost/api-client";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useMe } from "../../app/auth";
import { ago } from "../../app/format";
import { formatDate, formatNumber, useT } from "../../app/i18n";
import { useSocketEvent } from "../../app/realtime";
import { Screen } from "../../app/Screen";
import { Badge, Banner, Icon } from "../../ui/outpost";
import { boardMessages } from "../board/messages";
import { missionsMessages } from "../missions/messages";
import { describe } from "../modules/describe";
import { useModules } from "../modules/useModules";
import { UpdateBanner } from "../system/update";
import "./home.css";
import { linkProps, LogPanel } from "./LogPanel";
import { homeMessages } from "./messages";
import { SituationMap } from "./SituationMap";
import { SystemPanel } from "./SystemPanel";

type Tone = "crit" | "cau" | "info";
const RANK: Record<Tone, number> = { crit: 0, cau: 1, info: 2 };
const TONE_ICON = { crit: "critical", cau: "caution", info: "info" } as const;
/** The order of the apps in the status bar, by their state's tone. */
const APP_RANK: Record<string, number> = { crit: 0, cau: 1, off: 2, info: 3, ok: 4 };

/** An alert line (apps that don't run are in the status bar instead). */
type Alert = { key: string; tone: Tone; text: string; link: string };

/**
 * Home: the tactical dashboard. A status bar (the condition and the key
 * figures), the situation map, what needs a look, the system's health, the
 * log of what happened, and a short view of the board, missions and
 * supplies. Every app is listed in the status bar with its state, the ones
 * that don't run first (the switches are on the System screen). Core's digest is polled every 30 s and
 * refreshed on the notes and missions events.
 */
export function HomeScreen() {
  const t = useT(homeMessages);
  const qc = useQueryClient();
  const { isAdmin } = useMe();
  const { data } = useModules();
  const dash = useDashboardGet({ query: { refetchInterval: 30_000 } });
  const refresh = () => void qc.invalidateQueries({ queryKey: getDashboardGetQueryKey() });
  useSocketEvent("/notes", "changed", refresh);
  useSocketEvent("/missions", "changed", refresh);
  const alertText = useAlertText();

  const installed = (data?.modules ?? []).filter((m) => m.installed && (isAdmin || !m.adminOnly));
  // the apps (the nav's top group) for the status bar: the ones that don't run first
  // (failing, then starting or not configured, then switched off), then the rest in nav order
  const apps = installed
    .filter((m) => m.nav === "apps")
    .map((m, i) => ({ m, i, rank: APP_RANK[describe(m).tone] ?? 4 }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map(({ m }) => m);
  const d = dash.data;
  const alerts: Alert[] = d
    ? [
        ...d.attention.map((a) => ({ key: a.id, tone: a.tone, text: alertText(a), link: a.link })),
      ].sort((a, b) => RANK[a.tone] - RANK[b.tone])
    : [];

  return (
    <Screen module="home" title={d?.name ?? "Outpost"}>
      {isAdmin && <UpdateBanner />}
      {dash.error && !d && (
        <Banner tone="crit" title={t("loadFailed")}>
          {dash.error.message}
        </Banner>
      )}
      {d && <StatusBar d={d} alerts={alerts} apps={apps} />}
      <div className="dash-grid">
        <div className="dash-area-map">
          <SituationMap />
        </div>
        {d && (
          <>
            <div className="dash-area-alerts">
              <Alerts alerts={alerts} />
            </div>
            {d.system && (
              <div className="dash-area-system">
                <SystemPanel system={d.system} isAdmin={isAdmin} />
              </div>
            )}
            <div className="dash-area-log">
              <LogPanel log={d.log} />
            </div>
            <div className="dash-area-short">
              {d.board && <BoardShort board={d.board} />}
              {d.missions && <MissionsShort missions={d.missions} />}
              {d.supplies && <SuppliesShort supplies={d.supplies} />}
            </div>
          </>
        )}
      </div>

    </Screen>
  );
}

/** The condition (the worst alert or system reading) and the key figures. */
function StatusBar({ d, alerts, apps }: { d: Dashboard; alerts: Alert[]; apps: ModuleStatus[] }) {
  const t = useT(homeMessages);
  const worst = alerts.find((a) => a.tone !== "info")?.tone;
  const sys = d.system?.level;
  const level: "ok" | "cau" | "crit" = worst === "crit" || sys === "crit" ? "crit" : worst === "cau" || sys === "cau" ? "cau" : "ok";
  const urgent = alerts.filter((a) => a.tone !== "info").length;
  const water = d.supplies && d.supplies.status.categories.water > 0 ? d.supplies.status.waterDays : null;
  const modules = d.system?.checks.find((c) => c.id === "modules");
  const figure = (key: string, label: string, value: ReactNode, tone?: string, to?: string) => {
    const inner = (
      <>
        <span className="label">{label}</span>
        <span className={`dash-fig-value${tone ? ` i-${tone}` : ""}`}>{value}</span>
      </>
    );
    return to ? (
      <Link key={key} to={to} className="dash-fig">
        {inner}
      </Link>
    ) : (
      <div key={key} className="dash-fig">
        {inner}
      </div>
    );
  };
  const target = d.supplies?.status.settings.targetDays ?? 0;
  return (
    <section className={`dash-status is-${level}`} aria-label={t(`level.${level}`)}>
      <div className="dash-condition">
        <Icon name={level === "ok" ? "ok" : level === "cau" ? "caution" : "critical"} className={`i-lg i-${level}`} />
        <div>
          <div className="dash-condition-title">{t(`level.${level}`)}</div>
          <div className="label">{t(`level.${level}Hint`)}</div>
        </div>
      </div>
      <div className="dash-figs">
        {figure("alerts", t("figAlerts"), urgent, urgent ? (alerts.some((a) => a.tone === "crit") ? "crit" : "cau") : undefined)}
        {d.missions && figure("missions", t("figMissions"), d.missions.activeCount, undefined, "/missions")}
        {d.board && figure("needs", t("figNeeds"), d.board.kinds.need.open, undefined, "/board")}
        {d.supplies &&
          figure(
            "water",
            t("figWater"),
            water === null ? "–" : t("waterDays", { count: Math.round(water * 10) / 10 }),
            water === null ? undefined : water < Math.min(3, target) ? "crit" : water < target ? "cau" : undefined,
            "/supplies",
          )}
        {modules?.of ? figure("modules", t("figModules"), `${modules.value ?? 0}/${modules.of}`, modules.tone === "crit" ? "crit" : undefined) : null}
      </div>
      {apps.length > 0 && (
        <div className="dash-apps">
          <span className="label">{t("apps")}</span>
          <ul className="dash-apps-list">
            {apps.map((m) => {
              const st = describe(m);
              const ok = st.tone === "ok";
              return (
                <li key={m.id}>
                  {/* the app's screen; one that doesn't run says why there and offers START */}
                  <Link to={m.path} className={`dash-app${ok ? "" : ` is-${st.tone}`}`} aria-label={`${m.label}: ${st.badge}`}>
                    <Icon name={m.icon} className={ok ? undefined : `i-${st.tone}`} />
                    <span>{m.label}</span>
                    {ok ? (
                      <Icon name="ok" className="i-sm i-ok" />
                    ) : (
                      <Badge state={st.tone} className={`badge-sm${st.busy ? " is-busy" : ""}`}>
                        {st.badge}
                      </Badge>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}

/** The sentence for an item of core's digest. */
function useAlertText() {
  const t = useT(homeMessages);
  return (a: AttentionItem): string => {
    switch (a.kind) {
      case "supplies.expired":
      case "supplies.expiring":
      case "supplies.low":
      case "board.needs":
        return t(a.kind, { count: a.value });
      case "supplies.water":
        return t(a.kind, { days: formatNumber(a.value, undefined, { maximumFractionDigits: 1 }) });
      case "mission.active":
        return t(a.kind, { name: a.name ?? "" });
      case "mission.soon":
        return t(a.kind, { name: a.name ?? "", when: a.at ? formatDate(a.at, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "" });
      default:
        return t(a.kind, { value: a.value });
    }
  };
}

/** What needs a look, most urgent first; "All clear" when nothing does. */
function Alerts({ alerts }: { alerts: Alert[] }) {
  const t = useT(homeMessages);
  return (
    <section className="card dash-panel dash-alerts" aria-labelledby="dash-alerts-title">
      <div className="card-head">
        <h2 className="h2" id="dash-alerts-title">
          {t("attention")}
        </h2>
        {alerts.length > 0 && <span className="label">{alerts.length}</span>}
      </div>
      {alerts.length === 0 ? (
        <div className="dash-clear">
          <Icon name="ok" className="i-ok" />
          <div>
            <div className="row-title">{t("allClear")}</div>
            <div className="label">{t("allClearBody")}</div>
          </div>
        </div>
      ) : (
        <ul className="list">
          {alerts.map((r) => (
            <li key={r.key} className={`dash-tone-${r.tone}`}>
              <Link className="row" {...(linkProps(r.link) as { to: "/" })}>
                <Icon name={TONE_ICON[r.tone]} className={`i-${r.tone}`} />
                <span className="row-main">
                  <span className="row-title">{r.text}</span>
                </span>
                <Icon name="chevron" className="i-sm" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** A short view: title, "Show all" to the screen, its content. */
function Short({ title, icon, to, children }: { title: string; icon: string; to: string; children: ReactNode }) {
  const t = useT(homeMessages);
  return (
    <article className="card dash-panel dash-short">
      <div className="card-head">
        <h2 className="h2 dash-short-title">
          <Icon name={icon} />
          {title}
        </h2>
        <Link to={to} className="btn btn-ghost btn-sm">
          {t("showAll")}
        </Link>
      </div>
      {children}
    </article>
  );
}

function BoardShort({ board }: { board: NonNullable<Dashboard["board"]> }) {
  const t = useT(homeMessages);
  const tb = useT(boardMessages);
  const kinds = (["notice", "need", "offer", "checkin"] as const).filter((k) => board.kinds[k].open > 0);
  return (
    <Short title={t("board")} icon="board" to="/board">
      {kinds.length > 0 && (
        <div className="chips dash-counts">
          {kinds.map((k) => (
            <span key={k} className="chip">
              {board.kinds[k].open} {board.kinds[k].open === 1 ? tb(`${k}.label`) : tb(`${k}.plural`)}
            </span>
          ))}
        </div>
      )}
      {board.posts.length === 0 ? (
        <p className="help">{t("boardEmpty")}</p>
      ) : (
        <ul className="list">
          {board.posts.map((p) => (
            <li key={p.id}>
              <Link className="row" to="/board" search={{ post: p.id }}>
                <Icon name={p.pinned ? "waypoint" : p.kind === "need" ? "caution" : "list"} className={p.kind === "need" ? "i-cau" : undefined} />
                <span className="row-main">
                  <span className="row-title">{p.title}</span>
                  <span className="row-meta">{[tb(`${p.kind}.label`), p.author ?? p.origin?.name, ago(p.updatedAt)].filter(Boolean).join(" · ")}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Short>
  );
}

function MissionsShort({ missions }: { missions: NonNullable<Dashboard["missions"]> }) {
  const t = useT(homeMessages);
  const tm = useT(missionsMessages);
  const rest = missions.openCount - missions.open.length;
  return (
    <Short title={t("missions")} icon="compass" to="/missions">
      {missions.open.length === 0 ? (
        <p className="help">{t("missionsEmpty")}</p>
      ) : (
        <ul className="list">
          {missions.open.map((m) => {
            const start = m.start ? Date.parse(m.start) : NaN;
            return (
              <li key={m.id}>
                <Link className="row" to="/missions" search={{ id: m.id }}>
                  <span className="row-main">
                    <span className="row-title">{m.title}</span>
                    <span className="row-meta">
                      {[
                        Number.isFinite(start) ? t("startsAt", { when: formatDate(start, { day: "numeric", month: "short" }) }) : null,
                        m.checks > 0 ? t("checks", { done: m.checked, total: m.checks }) : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                  <span className="row-value">
                    <Badge state={m.status === "active" ? "ok" : m.status === "ready" ? "info" : "off"} className="badge-sm">
                      {tm(`status.${m.status}`)}
                    </Badge>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {rest > 0 && <p className="help">{t("more", { count: rest })}</p>}
    </Short>
  );
}

function SuppliesShort({ supplies }: { supplies: NonNullable<Dashboard["supplies"]> }) {
  const t = useT(homeMessages);
  const s = supplies.status;
  return (
    <Short title={t("supplies")} icon="crate" to="/supplies">
      {s.items === 0 ? (
        <p className="help">{t("suppliesEmpty")}</p>
      ) : (
        <>
          <span className="label">
            {t("items", { count: s.items })}
            {" · "}
            {s.categories.water === 0 || s.waterDays === null ? t("waterNone") : `${t("figWater")} ${t("waterDays", { count: Math.round(s.waterDays * 10) / 10 })}`}
          </span>
          {supplies.urgent.length === 0 ? (
            <p className="help">{t("suppliesOk")}</p>
          ) : (
            <ul className="list">
              {supplies.urgent.map((i) => (
                <li key={i.id}>
                  <Link className="row" to="/supplies" search={{ item: i.id }}>
                    <span className="row-main">
                      <span className="row-title">{i.name}</span>
                      <span className="row-meta">{[`${formatNumber(i.quantity)} ${i.unit}`.trim(), i.location].filter(Boolean).join(" · ")}</span>
                    </span>
                    <span className="row-value">
                      <Badge state={i.expired ? "crit" : "cau"} className="badge-sm">
                        {i.expired ? t("expired") : i.expiring && i.daysLeft !== null ? t("daysLeft", { count: i.daysLeft }) : t("low")}
                      </Badge>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Short>
  );
}
