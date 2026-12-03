import type { ReactNode } from "react";
import { useMe } from "../../app/auth";
import { Banner, Illustration } from "../../ui/outpost";
import { isRunning, useControlModule, useModules } from "./useModules";
import { useT } from "../../app/i18n";
import { moduleMessages } from "./messages";

/**
 * Renders a module's screen only while its container runs. Otherwise it
 * explains why (not installed, not configured, stopped) and offers START;
 * the screen appears as soon as the module is up.
 */
export function ModuleGate({ id, children }: { id: string; children: ReactNode }) {
  return (
    <Gate
      id={id}
      fallback={(node, art) => (
        <div className="module-gate vstack">
          <Illustration name={art} className="gate-art" off={art !== "lost"} />
          {node}
        </div>
      )}
    >
      {children}
    </Gate>
  );
}

function Gate({
  id,
  children,
  fallback,
}: {
  id: string;
  children: ReactNode;
  /** what to show instead, with the scene to draw ("lost" when core is gone) */
  fallback: (node: ReactNode, art: string) => ReactNode;
}) {
  const t = useT(moduleMessages);
  const { data, error } = useModules();
  const control = useControlModule();
  const { isAdmin } = useMe();

  if (error && !data) {
    return fallback(
      <Banner tone="crit" title={t("coreUnreachable")}>
        {error.message}
      </Banner>,
      "lost",
    );
  }
  if (!data) return fallback(<p className="label">{t("loading")}</p>, id);

  const m = data.modules.find((x) => x.id === id);
  if (isRunning(m)) return <>{children}</>;

  if (!m || !m.installed) {
    return fallback(
      <Banner tone="info" title={t("isNotInstalled", { label: m?.label ?? id })}>
        {t("addByInstall")}
      </Banner>,
      id,
    );
  }
  if (m.missing.length) {
    return fallback(
      <Banner tone="cau" title={t("isNotConfigured", { label: m.label })}>
        {t("needs", { missing: m.missing.join(", ") })}
      </Banner>,
      id,
    );
  }
  const starting = control.isPending || m.busy === "start" || (m.state === "running" && m.health === "starting");
  // a module core serves starts without Podman
  const canControl = (data.control || m.inCore) && m.controllable;
  return fallback(
    <div className="vstack">
      <Banner
        tone="info"
        title={t("isNotRunning", { label: m.label })}
        action={
          canControl &&
          isAdmin && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={starting}
              onClick={() => control.mutate({ id: m.id, action: "start" })}
            >
              {starting ? t("startingDots") : t("startLabel", { label: m.label })}
            </button>
          )
        }
      >
        {!canControl
          ? m.inCore
            ? m.error || t("partOfOutpostStopped")
            : data.controlError
          : isAdmin
            ? t("startHere")
            : t("askAdminStart")}
      </Banner>
      {control.error && (
        <Banner tone="crit" title={t("couldNotStart", { label: m.label })}>
          {control.error.message}
        </Banner>
      )}
    </div>,
    id,
  );
}
