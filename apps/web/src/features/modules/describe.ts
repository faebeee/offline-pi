import type { ModuleStatus } from "@outpost/api-client";
import type { StatusState } from "@outpost/ui/outpost.js";
import { translate } from "../../app/i18n";
import { moduleMessages } from "./messages";

/** State badge + one status line for a module; `busy` while it starts or stops. */
export function describe(
  m: ModuleStatus,
  pending?: "start" | "stop",
): { tone: StatusState; badge: string; line: string; busy: boolean } {
  const t = translate(moduleMessages);
  const r = (tone: StatusState, badge: string, line: string, busy = false) => ({ tone, badge, line, busy });
  if (!m.optional) return r("ok", t("running"), t("alwaysOn"));
  if (!m.installed) return r("off", t("notInstalled"), t("addWithInstall"));
  const busy = pending ?? m.busy;
  if (busy) return r("cau", busy === "start" ? t("starting") : t("stopping"), "", true);
  if (m.missing.length) return r("cau", t("notConfigured"), t("runInstall"));
  // part of core without a process of its own: on while installed
  if (m.inCore && !m.controllable) return r("ok", t("running"), t("partOfOutpost"));
  if (m.state === "missing") return r("crit", t("noContainer"), t("runStart"));
  if (m.state === "running") {
    if (m.health === "unhealthy") return r("crit", t("unhealthy"), t("running"));
    if (m.health === "starting") return r("cau", t("starting"), t("running"), true);
    return r("ok", t("running"), m.enabled ? t("on") : t("onSwitchedOff"));
  }
  if (m.enabled) return r("crit", t("stopped"), m.error || t("onNotRunning"));
  return r("off", t("off"), t("switchedOff"));
}
