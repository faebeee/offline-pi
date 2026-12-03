import { createFileRoute, Link } from "@tanstack/react-router";
import { Screen } from "../app/Screen";
import { useMe } from "../app/auth";
import { describe } from "../features/modules/describe";
import { ModuleSwitches } from "../features/modules/ModuleSwitches";
import { useModules } from "../features/modules/useModules";
import { UpdateBanner } from "../features/system/update";
import { Badge, Icon, Illustration } from "../ui/outpost";
import { useT } from "../app/i18n";
import { moduleMessages } from "../features/modules/messages";

export const Route = createFileRoute("/")({ component: Home });

/** Home (hub): every installed module as a tile, and the on/off switches. */
function Home() {
  const t = useT(moduleMessages);
  const { data, isError } = useModules();

  const { isAdmin } = useMe();
  const installed = (data?.modules ?? []).filter((m) => m.installed && (isAdmin || !m.adminOnly));
  const optional = installed.filter((m) => m.optional);
  const running = optional.filter((m) => m.state === "running").length;
  return (
    <Screen module="home" title="Outpost">
      {isAdmin && <UpdateBanner />}
      <section className="hero" aria-labelledby="hero-title">
        <Illustration name="hero" />
        <div className="hero-text">
          <h2 className="hero-title" id="hero-title">
            {isError ? t("signalLost") : data ? t("online") : t("connecting")}
          </h2>
          <span className="label">
            {isError
              ? t("coreNoAnswer")
              : data
                ? t("runningCount", { running, total: optional.length })
                : t("reachingCore")}
          </span>
        </div>
      </section>
      <section aria-labelledby="hub-title">
        <h2 className="sr-only" id="hub-title">
          {t("onThisPi")}
        </h2>
        <div className="hub">
          {installed.map((m) => {
            const d = describe(m);
            const off = m.optional && m.state !== "running";
            return (
              <Link key={m.id} to={m.path} className={`tile${off ? " is-off" : ""}`}>
                <Illustration name={m.id} className="tile-art" off={off} />
                <div className="tile-head">
                  <Icon name={m.icon} />
                  <Badge key={d.badge} state={d.tone} className={`badge-sm${d.busy ? " is-busy" : ""}`}>
                    {d.badge}
                  </Badge>
                </div>
                <div>
                  <div className="tile-name">{m.label}</div>
                  <div className="label">{m.description || d.line}</div>
                </div>
              </Link>
            );
          })}
        </div>
      </section>
      <ModuleSwitches />
    </Screen>
  );
}
