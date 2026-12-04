import { backupCancelRestore, backupRemove, backupStatus, getBackupStatusQueryKey, useBackupStart, useBackupStatus } from "@outpost/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { ago, bytes } from "../../app/format";
import { formatDate, translate, useT } from "../../app/i18n";
import { Rich } from "../../app/Rich";
import { Banner, HoldButton, Icon, Progress } from "../../ui/outpost";
import { systemMessages } from "./messages";
import { Kv } from "./parts";
import "./update.css";

/** What the restore part of the card is doing. */
type Restore =
  | { step: "idle" }
  | { step: "chosen"; file: File }
  | { step: "uploading"; file: File; sent: number }
  | { step: "restarting" }
  | { step: "failed"; error: string };

const dateTime = (ms: number) => formatDate(ms, { dateStyle: "medium", timeStyle: "short" });

/**
 * Backup and restore (System screen, admins): a zip of what can't be
 * downloaded again, made on the Pi and downloaded; restoring one uploads
 * it, core checks it and restarts to apply it.
 */
export function BackupCard() {
  const t = useT(systemMessages);
  const qc = useQueryClient();
  const status = useBackupStatus({
    query: { refetchInterval: (q) => (q.state.data?.state === "building" ? 1000 : false) },
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: getBackupStatusQueryKey() });
  const start = useBackupStart({ mutation: { onSuccess: (s) => qc.setQueryData(getBackupStatusQueryKey(), s) } });
  const remove = useMutation({ mutationFn: () => backupRemove(), onSettled: refresh });
  const cancelPending = useMutation({ mutationFn: () => backupCancelRestore(), onSettled: refresh });
  const [withFiles, setWithFiles] = useState(false);
  const [restore, setRestore] = useState<Restore>({ step: "idle" });
  const input = useRef<HTMLInputElement>(null);
  const xhr = useRef<XMLHttpRequest | null>(null);
  const b = status.data;
  const building = b?.state === "building";
  const last = b?.lastRestore;

  useEffect(() => () => xhr.current?.abort(), []);

  // core restarts to apply the restore: wait until it answers, then load the app again
  useEffect(() => {
    if (restore.step !== "restarting") return;
    let stop = false;
    const wait = async () => {
      await new Promise((r) => setTimeout(r, 4000));
      while (!stop) {
        try {
          await backupStatus();
          break;
        } catch (err) {
          // an answer (a 401: the restored accounts) means it is up
          if ((err as { status?: number }).status) break;
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
      if (!stop) window.location.reload();
    };
    void wait();
    return () => {
      stop = true;
    };
  }, [restore.step]);

  const upload = (file: File) => {
    const req = new XMLHttpRequest();
    xhr.current = req;
    // raw bytes with progress, like Files' uploads; X-Pi-Monitor is the CSRF guard
    req.open("PUT", "/api/system/backup/restore");
    req.setRequestHeader("X-Pi-Monitor", "1");
    req.setRequestHeader("Content-Type", "application/octet-stream");
    req.upload.onprogress = (e) => setRestore({ step: "uploading", file, sent: e.loaded });
    req.onload = () => {
      xhr.current = null;
      if (req.status >= 200 && req.status < 300) {
        const staged = JSON.parse(req.responseText) as { restarting: boolean };
        if (staged.restarting) setRestore({ step: "restarting" });
        else {
          setRestore({ step: "idle" });
          refresh();
        }
        return;
      }
      let message = `HTTP ${req.status}`;
      try {
        const body = JSON.parse(req.responseText) as { detail?: unknown; message?: unknown };
        const m = body.detail ?? body.message;
        if (typeof m === "string") message = m;
      } catch {
        // not JSON
      }
      setRestore({ step: "failed", error: message });
    };
    req.onerror = () => {
      xhr.current = null;
      setRestore({ step: "failed", error: translate(systemMessages)("connectionLost") });
    };
    req.onabort = () => {
      xhr.current = null;
      setRestore({ step: "idle" });
    };
    setRestore({ step: "uploading", file, sent: 0 });
    req.send(file);
  };

  return (
    <article className="card">
      <div className="card-head">
        <h2 className="h2">{t("backupTitle")}</h2>
      </div>
      <p className="body-sm fg2">{t("backupIntro")}</p>
      {b && (
        <Kv
          rows={[
            [t("backupData"), bytes(b.coreBytes)],
            [t("backupFiles"), bytes(b.filesBytes)],
            [t("made"), b.state === "ready" && b.createdAt ? `${dateTime(b.createdAt)} · ${ago(b.createdAt / 1000)}` : null],
            [t("size"), b.state === "ready" && b.size != null ? `${bytes(b.size)}${b.files ? ` · ${t("withFiles")}` : ""}` : null],
            [
              t("lastRestore"),
              last ? (last.ok ? t("restoredOn", { when: dateTime(last.at), made: last.created ? dateTime(last.created) : "?" }) : t("restoreFailedOn", { when: dateTime(last.at) })) : null,
            ],
          ]}
        />
      )}
      {building && (
        <div className="vstack">
          <Progress ratio={b?.progress ?? 0} />
          <span className="label">{t("backupMaking", { pct: Math.round((b?.progress ?? 0) * 100) })}</span>
        </div>
      )}
      {b?.state === "failed" && (
        <Banner tone="crit" title={t("noBackup")}>
          {b.error}
        </Banner>
      )}
      {(start.error || remove.error || status.error) && (
        <Banner tone="crit" title={t("didNotWork")}>
          {(start.error ?? remove.error ?? status.error)?.message}
        </Banner>
      )}
      {!building && b && (
        <label className="check">
          <input type="checkbox" checked={withFiles} onChange={(e) => setWithFiles(e.target.checked)} />
          <span className="body-sm">{t("includeFiles", { size: bytes(b.filesBytes) })}</span>
        </label>
      )}
      <div className="update-actions">
        {b?.state === "ready" && b.fileName && (
          <a className="btn btn-primary" href="/api/system/backup/download" download={b.fileName}>
            <Icon name="download" />
            {t("downloadBackup")}
          </a>
        )}
        {!building && (
          <button type="button" className="btn" disabled={start.isPending || !b} onClick={() => start.mutate({ data: { files: withFiles } })}>
            <Icon name={b?.state === "ready" ? "refresh" : "plus"} />
            {b?.state === "ready" ? t("makeBackupAgain") : t("makeBackup")}
          </button>
        )}
        {(building || b?.state === "ready") && (
          <button
            type="button"
            className="btn"
            disabled={remove.isPending}
            onClick={() => (building || window.confirm(t("confirmDeleteBackup"))) && remove.mutate()}
          >
            <Icon name={building ? "close" : "trash"} />
            {building ? t("cancel") : t("delete")}
          </button>
        )}
      </div>
      <p className="body-sm fg2 help">{t("backupPrivate")}</p>

      <h3 className="h2 backup-restore">{t("restoreTitle")}</h3>
      <p className="body-sm fg2">{t("restoreIntro")}</p>
      {last && !last.ok && (
        <Banner tone="crit" title={t("restoreFailed")}>
          {last.error}
        </Banner>
      )}
      {last?.ok && last.warning && (
        <Banner tone="cau" title={t("restorePartly")}>
          {last.warning}
        </Banner>
      )}
      {b?.restorePending && restore.step !== "restarting" && (
        <Banner
          tone="cau"
          title={t("restoreWaits")}
          action={
            <div className="update-actions">
              <button type="button" className="btn" disabled={cancelPending.isPending} onClick={() => cancelPending.mutate()}>
                <Icon name="close" />
                {t("cancel")}
              </button>
            </div>
          }
        >
          {t("restoreWaitsBody")}
        </Banner>
      )}
      {restore.step === "restarting" && (
        <Banner tone="info" title={t("restoreRestarting")}>
          {t("restoreRestartingBody")}
        </Banner>
      )}
      {restore.step === "failed" && (
        <Banner tone="crit" title={t("restoreRefused")}>
          {restore.error}
        </Banner>
      )}
      {restore.step === "uploading" && (
        <div className="vstack">
          <Progress ratio={restore.file.size ? restore.sent / restore.file.size : 0} />
          <span className="label">{t("restoreUploading", { pct: Math.round((restore.sent / (restore.file.size || 1)) * 100) })}</span>
        </div>
      )}
      {restore.step === "chosen" && (
        <p className="body-sm">
          <Rich text={t("restoreChosen", { name: restore.file.name.replace(/\*/g, ""), size: bytes(restore.file.size) })} />
        </p>
      )}
      <div className="update-actions">
        {restore.step === "chosen" ? (
          <>
            <HoldButton label={t("restoreConfirm")} onConfirm={() => upload(restore.file)} />
            <button type="button" className="btn" onClick={() => setRestore({ step: "idle" })}>
              <Icon name="close" />
              {t("cancel")}
            </button>
          </>
        ) : restore.step === "uploading" ? (
          <button type="button" className="btn" onClick={() => xhr.current?.abort()}>
            <Icon name="close" />
            {t("cancel")}
          </button>
        ) : (
          <button type="button" className="btn" disabled={restore.step === "restarting" || !b} onClick={() => input.current?.click()}>
            <Icon name="download" className="i-up" />
            {t("restoreChoose")}
          </button>
        )}
        <input
          ref={input}
          type="file"
          accept=".zip,application/zip"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) setRestore({ step: "chosen", file });
            e.target.value = "";
          }}
        />
      </div>
      {b && !b.canRestart && <p className="body-sm fg2 help">{t("restoreManualRestart")}</p>}
    </article>
  );
}
