import { Link } from "@tanstack/react-router";
import { useState, type CSSProperties } from "react";
import { Icon } from "../ui/outpost";
import { useModules } from "../features/modules/useModules";
import { useMe } from "./auth";
import { Dialog } from "./Dialog";
import { useT } from "./i18n";
import { frameMessages } from "./messages";

type Item = { id: string; label: string; icon: string; path: string; running: boolean; adminOnly: boolean };

/** The apps used most on the move: they get the phone's bottom bar first (the rest after them, in nav order). */
export const BAR_PRIORITY = ["board", "maps", "missions", "supplies", "notes", "files"];

/** Apps always in the phone's bottom bar (after Home), and the ones more from 600 px. */
export const BAR_APPS = 3;
export const BAR_APPS_WIDE = 6;

/**
 * Module nav. From 900 px a rail: home and the installed apps first, then
 * the screens of the system itself (manifest "nav": "system": System, Logs,
 * Info, ...) at the bottom. On a phone a bottom bar: Home, the first apps
 * by BAR_PRIORITY (BAR_APPS, BAR_APPS_WIDE from 600 px) and Menu, a sheet with the other
 * apps, the screens for everyone (Info, Connect) and the admin screens.
 * One list of links, the bar's size set by CSS (.is-wide, .is-overflow).
 */
export function Nav({ current }: { current: string }) {
  const t = useT(frameMessages);
  const { data } = useModules();
  const { isAdmin } = useMe();
  const [open, setOpen] = useState(false);
  const HOME: Item = { id: "home", label: t("home"), icon: "hub", path: "/", running: true, adminOnly: false };
  const installed = (data?.modules ?? []).filter((m) => m.installed && (isAdmin || !m.adminOnly));
  const item = (m: (typeof installed)[number], running: boolean): Item => ({ id: m.id, label: m.label, icon: m.icon, path: m.path, running, adminOnly: m.adminOnly });
  const apps = installed.filter((m) => m.nav === "apps").map((m) => item(m, !m.optional || m.state === "running"));
  const system = installed.filter((m) => m.nav === "system").map((m) => item(m, true));

  // the phone's order: BAR_PRIORITY first, then nav order (the rail keeps nav order)
  const prio = (id: string) => {
    const i = BAR_PRIORITY.indexOf(id);
    return i < 0 ? BAR_PRIORITY.length : i;
  };
  const byBar = apps.map((m, i) => ({ m, i })).sort((a, b) => prio(a.m.id) - prio(b.m.id) || a.i - b.i).map(({ m }) => m);
  const rank = new Map(byBar.map((m, i) => [m.id, i]));
  // where an app sits on a phone: always in the bar, in the bar from 600 px, or in the menu
  const place = (m: Item) => {
    const i = rank.get(m.id) ?? 0;
    return i < BAR_APPS ? "" : i < BAR_APPS_WIDE ? "is-wide" : "is-overflow";
  };
  const wide = byBar.slice(BAR_APPS, BAR_APPS_WIDE);
  const overflow = byBar.slice(BAR_APPS_WIDE);
  const has = (list: Item[]) => list.some((m) => m.id === current);
  const menuCurrent = has(overflow) || has(system) ? " has-current" : has(wide) ? " has-current-wide" : "";

  const link = (m: Item, cls = "", order?: number) => (
    <Link
      key={m.id}
      to={m.path}
      style={order === undefined ? undefined : ({ "--bar-order": order } as CSSProperties)}
      className={`nav-item${m.running ? "" : " is-off"}${cls ? ` ${cls}` : ""}`}
      aria-current={m.id === current ? "page" : undefined}
      onClick={() => setOpen(false)}
    >
      <Icon name={m.icon} />
      <span>{m.label}</span>
    </Link>
  );

  const group = (title: string, list: Item[], cls = "") =>
    list.length > 0 && (
      <section className={`nav-sheet-group${cls ? ` ${cls}` : ""}`} aria-label={title}>
        <h3 className="label">{title}</h3>
        <div className="nav-sheet-grid">{list.map((m) => link(m, wide.includes(m) ? "is-wide" : ""))}</div>
      </section>
    );
  // more apps: from 600 px only those past BAR_APPS_WIDE (the wide ones are in the bar then)
  const more = [...wide, ...overflow];

  return (
    <nav className="nav" aria-label={t("modules")}>
      {link(HOME)}
      {apps.map((m) => link(m, place(m), rank.get(m.id)))}
      {system.map((m, i) => link(m, `is-overflow${i === 0 ? " nav-split" : ""}`))}
      <button type="button" className={`nav-item nav-menu${menuCurrent}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        <Icon name="menu" />
        <span>{t("menu")}</span>
      </button>
      {open && (
        <Dialog title={t("menu")} onClose={() => setOpen(false)} scroll>
          <div className="nav-sheet">
            {group(t("moreApps"), more, overflow.length ? "" : "is-wide-only")}
            {group(t("outpost"), system.filter((m) => !m.adminOnly))}
            {group(t("admin"), system.filter((m) => m.adminOnly))}
          </div>
        </Dialog>
      )}
    </nav>
  );
}
