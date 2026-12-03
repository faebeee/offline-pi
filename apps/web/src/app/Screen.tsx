import type { ReactNode } from "react";
import { Banner, Icon, Illustration, ThemeToggle } from "../ui/outpost";
import { AccountButton, useMe } from "./auth";
import { useModules } from "../features/modules/useModules";
import { Nav } from "./Nav";
import { CommandMenuButton } from "./CommandMenu";
import { applyUpdate, usePwa } from "./pwa";
import { formatDate, useT } from "./i18n";
import { frameMessages } from "./messages";

/**
 * One screen in the Outpost frame (DESIGN.md section 6): header with the
 * module label, title and actions, an optional context line, the content
 * and the module nav. The status strip above it is shared (StripProvider).
 */
export function Screen({
  module,
  title,
  actions,
  context,
  bleed = false,
  children,
}: {
  /** module id ("home", "maps", ...), for the label and the nav */
  module: string;
  title: ReactNode;
  actions?: ReactNode;
  /** the .context line under the header (e.g. map zoom and coordinates) */
  context?: ReactNode;
  /** full-bleed content (maps) instead of the padded grid */
  bleed?: boolean;
  children: ReactNode;
}) {
  const t = useT(frameMessages);
  const { data } = useModules();
  const { isAdmin } = useMe();
  const entry = data?.modules.find((m) => m.id === module);
  const label = module === "home" ? t("home") : (entry?.label ?? module);
  // admin-only screens (System, Logs, Settings, Diagnostics, Users): core
  // refuses their data to others anyway; say so instead of showing errors
  const blocked = !!entry?.adminOnly && !isAdmin;
  return (
    <>
      <header className="header">
        <div className="header-title">
          <span className="label">{label}</span>
          <h1 className="h1">{title}</h1>
        </div>
        <div className="header-actions">
          {actions}
          <CommandMenuButton />
          <ThemeToggle />
          <AccountButton />
        </div>
      </header>
      {context && !blocked && (
        <div className="context" aria-live="off">
          {context}
        </div>
      )}
      <div className="frame-body">
        <main className={bleed && !blocked ? "content bleed" : "content grid-bg"}>
          {blocked ? (
            <>
              <Illustration name="lost" className="gate-art" />
              <Banner tone="info" title={t("adminsOnly")}>
                {t("adminsOnlyBody", { label })}
              </Banner>
            </>
          ) : (
            <>
              {!bleed && <PwaBanners />}
              {children}
            </>
          )}
        </main>
        <Nav current={module} />
      </div>
    </>
  );
}

/** "14:05Z", or "3 Dec 14:05Z" when not today (UTC, like the strip). */
function savedTime(at: number): string {
  const d = new Date(at);
  const hm = d.toISOString().slice(11, 16);
  if (d.toISOString().slice(0, 10) === new Date().toISOString().slice(0, 10)) return `${hm}Z`;
  return `${formatDate(d, { day: "numeric", month: "short", timeZone: "UTC" })} ${hm}Z`;
}

/** Offline copies and a waiting new version (src/app/pwa.ts). */
function PwaBanners() {
  const t = useT(frameMessages);
  const pwa = usePwa();
  return (
    <>
      {pwa.offline && (
        <Banner tone="cau" title={t("offlineTitle")}>
          {t("offlineBody", { saved: pwa.savedAt ? t("offlineSaved", { time: savedTime(pwa.savedAt) }) : "" })}
        </Banner>
      )}
      {pwa.updateReady && (
        <Banner
          tone="info"
          title={t("updateReady")}
          action={
            <button type="button" className="btn" onClick={applyUpdate}>
              <Icon name="refresh" />
              {t("reload")}
            </button>
          }
        />
      )}
    </>
  );
}
