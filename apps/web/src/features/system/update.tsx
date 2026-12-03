import { getSystemUpdateQueryKey, useSystemCheckUpdate, useSystemUpdate, type UpdateStatus } from "@outpost/api-client";
import { utcDate } from "@outpost/ui/outpost.js";
import { ago } from "../../app/format";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Dialog } from "../../app/Dialog";
import { useSocketEvent } from "../../app/realtime";
import { Markdown } from "../info/Markdown";
import { Banner, Icon } from "../../ui/outpost";
import { Kv } from "./parts";
import "./update.css";
import { useT } from "../../app/i18n";
import { systemMessages } from "./messages";

/**
 * The update check's result (core asks GitHub once a day), kept current by
 * the /system event "update". Admins only: the system namespace and
 * /api/system/update refuse everyone else, so render its users only for
 * admins.
 */
export function useUpdateStatus() {
  const qc = useQueryClient();
  const query = useSystemUpdate({ query: { staleTime: 5 * 60_000, refetchOnWindowFocus: false } });
  useSocketEvent("/system", "update", (status) => qc.setQueryData(getSystemUpdateQueryKey(), status));
  return query;
}

/** "Later" hides the banner for one version, per browser. */
const DISMISS_KEY = "outpost-update-dismissed";
function readDismissed(): string | null {
  try {
    return localStorage.getItem(DISMISS_KEY);
  } catch {
    return null;
  }
}

const UPDATE_COMMAND = "./update.sh";

/** The release's notes, rendered like a docs page (its links stay text). */
function NotesDialog({ status, onClose }: { status: UpdateStatus; onClose: () => void }) {
  const t = useT(systemMessages);
  return (
    <Dialog title={t("whatsNewIn", { version: status.latest ?? "" })} onClose={onClose} scroll>
      {status.notes ? (
        <Markdown markdown={status.notes} file="07-changelog.md" entries={[]} />
      ) : (
        <p className="label">{t("noNotes")}</p>
      )}
      <p className="label">
        {t("installWith")} <code>{UPDATE_COMMAND}</code> {t("installWithEnd")}
      </p>
    </Dialog>
  );
}

/** Home: an info banner (caution when the release needs action) while a newer release exists. Admins only. */
export function UpdateBanner() {
  const t = useT(systemMessages);
  const { data } = useUpdateStatus();
  const [dismissed, setDismissed] = useState(readDismissed);
  const [notes, setNotes] = useState(false);
  if (!data?.available || !data.latest || dismissed === data.latest) return null;

  const later = () => {
    try {
      localStorage.setItem(DISMISS_KEY, data.latest!);
    } catch {
      /* storage unavailable: hidden until the next page load */
    }
    setDismissed(data.latest);
  };

  return (
    <>
      <Banner
        tone={data.actionNeeded ? "cau" : "info"}
        title={t("available2", { version: data.latest })}
        action={
          <div className="update-actions">
            <button type="button" className="btn" onClick={() => setNotes(true)}>
              {t("whatsNew")}
            </button>
            <button type="button" className="btn" onClick={later}>
              {t("later")}
            </button>
          </div>
        }
      >
        {t("installed")}: {data.installed ?? t("unknown")}
        {data.releasedAt ? t("released", { date: utcDate(data.releasedAt) }) : ""}
        {data.actionNeeded ? t("actionNeeded") : ""}
        {t("onPiRun")} <code>{UPDATE_COMMAND}</code>.
      </Banner>
      {notes && <NotesDialog status={data} onClose={() => setNotes(false)} />}
    </>
  );
}

/** System: the installed version, the newest release and "Check now". */
export function UpdateCard() {
  const t = useT(systemMessages);
  const qc = useQueryClient();
  const { data, error } = useUpdateStatus();
  const check = useSystemCheckUpdate({
    mutation: { onSuccess: (status) => qc.setQueryData(getSystemUpdateQueryKey(), status) },
  });
  const [notes, setNotes] = useState(false);
  const busy = check.isPending || !!data?.checking;

  let line: string;
  if (!data) line = error ? error.message : t("loading");
  else if (!data.enabled) line = t("checkOff");
  else if (data.available) line = t("availableRun", { version: data.latest ?? "", command: UPDATE_COMMAND });
  else if (data.checkedAt && !data.latest) line = t("noRelease");
  else if (data.checkedAt) line = t("upToDate");
  else line = t("notChecked");

  return (
    <article className="card">
      <div className="card-head">
        <h2 className="h2">{t("version")}</h2>
      </div>
      <p className="label">{line}</p>
      {data && (
        <Kv
          rows={[
            [t("installed"), data.installed ?? t("unknown")],
            [t("newest"), data.latest ? `${data.latest}${data.releasedAt ? ` (${utcDate(data.releasedAt)})` : ""}` : null],
            [t("lastChecked"), data.enabled ? (data.checkedAt ? ago(data.checkedAt / 1000) : t("never")) : null],
            [t("lastError"), data.error],
          ]}
        />
      )}
      {check.error && <Banner tone="crit" title={t("notCheckedTitle")}>{check.error.message}</Banner>}
      <div className="update-actions">
        {data?.enabled && (
          <button type="button" className="btn" onClick={() => check.mutate()} disabled={busy}>
            <Icon name="refresh" />
            {busy ? t("checking") : t("checkNow")}
          </button>
        )}
        {data?.latest && data.notes && (
          <button type="button" className="btn" onClick={() => setNotes(true)}>
            {data.available ? t("whatsNew") : t("releaseNotes")}
          </button>
        )}
      </div>
      {notes && data && <NotesDialog status={data} onClose={() => setNotes(false)} />}
    </article>
  );
}
