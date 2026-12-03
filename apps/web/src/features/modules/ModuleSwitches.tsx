import { useState } from "react";
import { useMe } from "../../app/auth";
import { Badge, Banner } from "../../ui/outpost";
import { describe } from "./describe";
import { useControlModule, useModules } from "./useModules";
import { useT } from "../../app/i18n";
import { moduleMessages } from "./messages";

/** "Modules on this Pi": one on/off switch per optional module. */
export function ModuleSwitches() {
  const t = useT(moduleMessages);
  const { data } = useModules();
  const control = useControlModule();
  const { isAdmin } = useMe();
  const [failed, setFailed] = useState<{ label: string; action: string; message: string } | null>(null);
  if (!data) return null;

  const optional = data.modules.filter((m) => m.optional);
  const installed = optional.filter((m) => m.installed);
  const running = installed.filter((m) => m.state === "running").length;
  const pendingId = control.isPending ? control.variables?.id : undefined;

  return (
    <article className="card card-control">
      <div className="card-head">
        <h2 className="h2">{t("onThisPi")}</h2>
        <span className="label">{t("countRunning", { running, total: installed.length })}</span>
      </div>
      {failed && (
        <Banner tone="crit" title={t(failed.action === "start" ? "couldNotStartTitle" : "couldNotStopTitle", { label: failed.label })}>
          {failed.message}
        </Banner>
      )}
      <div className="vstack">
        {optional.map((m) => {
          const pending = m.id === pendingId ? control.variables?.action : undefined;
          const d = describe(m, pending);
          const busy = !!pending || !!m.busy;
          // a module core serves runs without Podman; one without a process of its own can't be switched off
          const can = isAdmin && (data.control || m.inCore) && m.controllable && m.installed && !m.missing.length && !busy;
          const why = !m.installed
            ? t("notInstalledHelp")
            : m.missing.length
              ? t("notConfiguredHelp", { missing: m.missing.join(", ") })
              : !data.control && !m.inCore
                ? data.controlError
                : d.line;
          const on = m.installed && m.enabled;
          return (
            <div className="switch-row" key={m.id}>
              <div className="row-main">
                <div className="row-title">
                  {m.label}{" "}
                  <Badge key={d.badge} state={d.tone} className={`badge-sm${busy || d.busy ? " is-busy" : ""}`}>
                    {d.badge}
                  </Badge>
                </div>
                <div className="row-meta body-sm fg2">{why}</div>
              </div>
              <button
                type="button"
                className="switch"
                role="switch"
                aria-checked={on}
                aria-label={m.label}
                disabled={!can}
                onClick={() => {
                  const action = on ? "stop" : "start";
                  setFailed(null);
                  control.mutate(
                    { id: m.id, action },
                    { onError: (err) => setFailed({ label: m.label, action, message: err.message }) },
                  );
                }}
              />
            </div>
          );
        })}
      </div>
      <p className="body-sm fg2 help">
        {isAdmin ? "" : `${t("onlyAdminSwitch")} `}
        {t("switchHelp")} <span className="mono">./install.sh</span> {t("switchHelpEnd")}
      </p>
    </article>
  );
}
