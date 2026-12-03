import { mapsSetup, type Job, type MapsStatus } from "@outpost/api-client";
import { useState } from "react";
import { Badge, Banner } from "../../ui/outpost";
import { JobView } from "./JobView";
import { useT, type T } from "../../app/i18n";
import { mapsMessages } from "./messages";

type Props = {
  status: MapsStatus;
  job: Job | null;
  onJobStarted: (job: Job) => void;
};

/**
 * Shown until the backend can actually serve a map: the pmtiles binary has to
 * be installed and the fonts and sprites vendored. Replaces `npm run setup`.
 */
export function SetupGate({ status, job, onJobStarted }: Props) {
  const t = useT(mapsMessages);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const running = job?.type === "setup" && job.state === "running";

  async function start() {
    setBusy(true);
    setError(null);
    try {
      onJobStarted(await mapsSetup());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const todo = [
    { done: status.pmtiles.installed, label: t("tool"), meta: "PMTILES CLI" },
    {
      done: status.assets.fonts && status.assets.sprites,
      label: t("fonts"),
      meta: "GLYPHS · ICONS",
    },
    { done: status.catalog.ready, label: t("catalog"), meta: "GEOFABRIK INDEX" },
  ];

  const failed = job?.type === "setup" && job.state === "failed";

  return (
    <section className="setup card brackets" aria-labelledby="setup-title">
      <div className="card-head">
        <h2 id="setup-title" className="h2">
          {t("oneTime")}
        </h2>
        <Badge state="cau">{t("needsInternetBadge")}</Badge>
      </div>
      <p className="fg2">{t("setupBody")}</p>

      <ul className="list">
        {todo.map((item) => (
          <li key={item.label}>
            <div className="row">
              <span className={`led ${item.done ? "led-ok" : "led-off"}`} aria-hidden="true" />
              <span className="row-main">
                <span className="row-title">{item.label}</span>
                <span className="row-meta">{item.meta}</span>
              </span>
              {item.done ? <Badge state="ok">{t("ready")}</Badge> : <Badge state="off">{t("toDo")}</Badge>}
            </div>
          </li>
        ))}
      </ul>

      {job?.type === "setup" && <JobView job={job} />}

      {failed && (
        <Banner tone="crit" title={t("setupFailed")}>
          {job.error} {setupHint(t, job.error)}
        </Banner>
      )}
      {error && (
        <Banner tone="crit" title={t("cantStartSetup")}>
          {error}
        </Banner>
      )}

      <button
        type="button"
        className="btn btn-primary btn-block"
        onClick={start}
        disabled={busy || running}
      >
        {running ? t("settingUp") : failed ? t("retrySetup") : t("runSetup")}
      </button>
    </section>
  );
}

/** What to try after a failed setup: the internet only when the error is about the network. */
function setupHint(t: T<(typeof mapsMessages)["en"]>, error: string | null | undefined): string {
  const network = /fetch failed|ENOTFOUND|EAI_AGAIN|ECONN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|socket|TLS|certificate|timed? ?out|HTTP 5\d\d|stream error/i;
  if (!error || network.test(error)) return t("hintNetwork");
  if (/ENOSPC/.test(error)) return t("hintFull");
  if (/EACCES|EPERM|EROFS|ENOTEMPTY|EIO/.test(error)) return t("hintDrive");
  return t("hintLog");
}
