import type { DashboardLogEntry } from "@outpost/api-client";
import { Link } from "@tanstack/react-router";
import { formatDate, useT } from "../../app/i18n";
import { Icon } from "../../ui/outpost";
import { boardMessages } from "../board/messages";
import { missionsMessages } from "../missions/messages";
import { usersMessages } from "../users/messages";
import { homeMessages } from "./messages";

const ICON: Record<DashboardLogEntry["kind"], string> = {
  "board.posted": "board",
  "board.updated": "board",
  "board.done": "ok",
  "mission.created": "compass",
  "mission.updated": "compass",
  "note.created": "edit",
  "note.updated": "edit",
  "supply.updated": "crate",
  "place.added": "waypoint",
  "place.updated": "waypoint",
  power: "power",
  activity: "user",
};

/** The start of the day (local time) a time in seconds falls on, in ms. */
const dayOf = (s: number) => new Date(s * 1000).setHours(0, 0, 0, 0);

/** The sentence for a line. */
function useSentence() {
  const t = useT(homeMessages);
  const tb = useT(boardMessages);
  const tm = useT(missionsMessages);
  const tu = useT(usersMessages);
  return (e: DashboardLogEntry): string => {
    const title = e.title || t("untitled");
    switch (e.kind) {
      case "board.posted":
      case "board.updated":
      case "board.done":
        return t(e.kind, { kind: tb(`${(e.detail ?? "notice") as "notice"}.label`), title });
      case "mission.updated":
        return t(e.kind, { title, status: tm(`status.${(e.detail ?? "planning") as "planning"}`) });
      case "power": {
        const key = `power.${e.detail}`;
        return key in homeMessages.en ? t(key as "power.under-voltage:on") : (e.detail ?? "");
      }
      case "activity": {
        // the Users screen's sentences ("deleted x from Files"), after the name
        const key = `act.${e.detail}`;
        const what = key in usersMessages.en ? tu(key as "act.auth.login", { t: e.title }) : `${e.detail ?? ""} ${e.title}`.trim();
        return e.by ? `${e.by} ${what}` : what;
      }
      default:
        return t(e.kind, { title });
    }
  };
}

/**
 * The log: what happened on this outpost, newest first, by day. Built by
 * core from the records (each one's creation and latest change), the Pi's
 * power events and, for admins, the activity log.
 */
export function LogPanel({ log }: { log: DashboardLogEntry[] }) {
  const t = useT(homeMessages);
  const sentence = useSentence();
  const today = new Date().setHours(0, 0, 0, 0);
  const dayLabel = (d: number) =>
    d === today ? t("today") : d === today - 86400_000 ? t("yesterday") : formatDate(d, { weekday: "short", day: "numeric", month: "short" });

  const days: { day: number; entries: DashboardLogEntry[] }[] = [];
  for (const e of log) {
    const d = dayOf(e.at);
    const last = days[days.length - 1];
    if (last?.day === d) last.entries.push(e);
    else days.push({ day: d, entries: [e] });
  }

  return (
    <section className="card dash-panel dash-log" aria-labelledby="dash-log-title">
      <div className="card-head">
        <h2 className="h2" id="dash-log-title">
          {t("log")}
        </h2>
        <span className="label">{t("logHint")}</span>
      </div>
      {log.length === 0 ? (
        <p className="help">{t("logEmpty")}</p>
      ) : (
        <div className="dash-log-scroll">
          {days.map(({ day, entries }) => (
            <section key={day} aria-label={dayLabel(day)}>
              <h3 className="label dash-log-day">{dayLabel(day)}</h3>
              <ol className="dash-log-list">
                {entries.map((e) => {
                  const body = (
                    <>
                      <time className="dash-log-time" dateTime={new Date(e.at * 1000).toISOString()}>
                        {formatDate(e.at * 1000, { hour: "2-digit", minute: "2-digit" })}
                      </time>
                      <Icon name={ICON[e.kind]} className={`i-sm i-${e.tone}`} />
                      <span className="dash-log-text">
                        {sentence(e)}
                        {e.by && e.kind !== "activity" && <span className="dash-log-by"> · {t("byWho", { name: e.by })}</span>}
                      </span>
                    </>
                  );
                  return (
                    <li key={e.id} className={`dash-log-entry is-${e.tone}`}>
                      {e.link ? (
                        <Link className="dash-log-row" {...(linkProps(e.link) as { to: "/" })}>
                          {body}
                        </Link>
                      ) : (
                        <div className="dash-log-row">{body}</div>
                      )}
                    </li>
                  );
                })}
              </ol>
            </section>
          ))}
        </div>
      )}
    </section>
  );
}

/** A path from core ("/missions?id=…") as Link props. */
export function linkProps(path: string): { to: string; search?: Record<string, string> } {
  const at = path.indexOf("?");
  if (at < 0) return { to: path };
  return { to: path.slice(0, at), search: Object.fromEntries(new URLSearchParams(path.slice(at + 1))) };
}
