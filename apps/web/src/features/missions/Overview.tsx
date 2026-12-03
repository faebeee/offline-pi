import { missionsDuplicate, type Mission } from "@outpost/api-client";
import { toast, utcDateTime } from "@outpost/ui/outpost.js";
import { ago } from "../../app/format";
import { useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { Dialog } from "../../app/Dialog";
import { Badge, Banner, Icon } from "../../ui/outpost";
import { Field, Seg } from "./form";
import { STATUS_FLOW, STATUS_INFO, titleOf, type MissionStatus } from "./lib";
import type { MissionDraft } from "./useMissionDraft";
import { useT } from "../../app/i18n";
import { missionsMessages } from "./messages";

/** Title is above the tabs; here the rest of the frame of the mission and its actions. */
export function Overview({
  m,
  mission,
  onDuplicated,
  onDelete,
  onPrint,
  preparing,
  onSaveToFiles,
}: {
  m: MissionDraft;
  mission: Mission;
  onDuplicated: (copy: Mission) => void;
  onDelete: (mission: Mission) => Promise<void>;
  onPrint: () => void;
  /** map images being made for the print (progress) */
  preparing: { done: number; total: number } | null;
  /** writes the briefing into Files and returns its path */
  onSaveToFiles: () => Promise<string>;
}) {
  const t = useT(missionsMessages);
  const STATUS_OPTIONS = STATUS_FLOW.map((s) => ({ value: s, label: STATUS_INFO[s].label }));
  const { draft } = m;
  const syncId = useId();
  const [deleting, setDeleting] = useState(false);

  const save = useMutation({
    mutationFn: onSaveToFiles,
    onSuccess: () => toast(t("briefingSaved")),
  });
  const duplicate = useMutation({
    mutationFn: async () => {
      await m.flush();
      return missionsDuplicate(mission.id);
    },
    onSuccess: (copy) => {
      toast(t("copyCreated", { title: titleOf(copy) }));
      onDuplicated(copy);
    },
  });

  const endBeforeStart = !!draft.start && !!draft.end && draft.end < draft.start;

  return (
    <div className="mission-section">
      <div className="field">
        <span className="label">{t("status")}</span>
        <Seg<MissionStatus> label={t("status")} value={draft.status} options={STATUS_OPTIONS} onChange={(status) => m.change({ status })} />
      </div>

      <Field label={t("objective")} help={t("objectiveHelp")}>
        {(id) => (
          <textarea
            id={id}
            className="textarea"
            rows={3}
            maxLength={1000}
            value={draft.objective}
            onChange={(e) => m.change({ objective: e.target.value })}
          />
        )}
      </Field>

      <div className="mission-pair">
        <Field label={t("start")} help={t("localTime")}>
          {(id) => (
            <input
              id={id}
              className="input mono"
              type="datetime-local"
              value={draft.start ?? ""}
              max={draft.end ?? undefined}
              onChange={(e) => m.change({ start: e.target.value.slice(0, 16) || null })}
            />
          )}
        </Field>
        <Field label={t("end")} error={endBeforeStart ? t("endBeforeStart") : null} help={t("localTime")}>
          {(id) => (
            <input
              id={id}
              className="input mono"
              type="datetime-local"
              value={draft.end ?? ""}
              min={draft.start ?? undefined}
              aria-invalid={endBeforeStart || undefined}
              onChange={(e) => m.change({ end: e.target.value.slice(0, 16) || null })}
            />
          )}
        </Field>
      </div>

      <Field label={t("area")} help={t("areaHelp")}>
        {(id) => (
          <input
            id={id}
            className="input"
            maxLength={200}
            autoComplete="off"
            value={draft.area}
            onChange={(e) => m.change({ area: e.target.value })}
          />
        )}
      </Field>

      <section className="card mission-meta" aria-label={t("about")}>
        <div className="switch-row">
          <div className="row-main">
            <span className="row-title" id={syncId}>
              {t("share")}
            </span>
            <span className="row-meta body-sm fg2 mission-wrap">{t("shareHelp")}</span>
          </div>
          <button
            type="button"
            className="switch"
            role="switch"
            aria-checked={draft.sync}
            aria-labelledby={syncId}
            title={mission.canShare ? undefined : t("shareOwner")}
            disabled={!mission.canShare}
            onClick={() => m.change({ sync: !draft.sync })}
          />
        </div>

        <dl className="kv">
          {mission.origin && (
            <>
              <dt>{t("fromLabel")}</dt>
              <dd>
                <Badge state="info" className="badge-sm">
                  {mission.origin.name}
                </Badge>
              </dd>
            </>
          )}
          <dt>{t("createdBy")}</dt>
          <dd>{mission.createdBy ?? (mission.origin ? t("someoneOn", { name: mission.origin.name }) : t("unknown"))}</dd>
          <dt>{t("created")}</dt>
          <dd className="data">{utcDateTime(mission.createdAt * 1000)}</dd>
          <dt>{t("updated")}</dt>
          <dd className="data">
            {utcDateTime(mission.updatedAt * 1000)} · {ago(mission.updatedAt)}
          </dd>
        </dl>

        {save.isSuccess && (
          <Banner tone="ok" title={t("savedToFiles")}>
            <Link to="/files" search={{ path: save.data.slice(0, save.data.lastIndexOf("/")) }}>
              {save.data}
            </Link>
            {t("savedToFilesBody")}
          </Banner>
        )}
        {save.error && (
          <Banner tone="crit" title={t("notSavedToFiles")}>
            {save.error.message}
          </Banner>
        )}
        {duplicate.error && (
          <Banner tone="crit" title={t("notDuplicated")}>
            {duplicate.error.message}
          </Banner>
        )}

        <div className="mission-actions">
          <button type="button" className="btn" disabled={duplicate.isPending} onClick={() => duplicate.mutate()}>
            {duplicate.isPending ? t("duplicating") : t("duplicate")}
          </button>
          <button type="button" className="btn" onClick={onPrint} disabled={!!preparing} aria-live="polite">
            {preparing && !save.isPending ? t("preparing", { done: preparing.done, total: preparing.total }) : t("print")}
          </button>
          <button type="button" className="btn" onClick={() => save.mutate()} disabled={!!preparing || save.isPending} aria-live="polite">
            <Icon name="folder" />
            {save.isPending
              ? preparing
                ? t("preparing", { done: preparing.done, total: preparing.total })
                : t("saving")
              : t("saveToFiles")}
          </button>
          {mission.canDelete && (
            <button type="button" className="btn btn-ghost" onClick={() => setDeleting(true)}>
              <Icon name="trash" />
              {t("delete")}
            </button>
          )}
        </div>
        <p className="help">{t("duplicateHelp")}</p>
      </section>

      {deleting && <DeleteDialog mission={mission} onClose={() => setDeleting(false)} onDelete={() => onDelete(mission)} />}
    </div>
  );
}

function DeleteDialog({ mission, onClose, onDelete }: { mission: Mission; onClose: () => void; onDelete: () => Promise<void> }) {
  const t = useT(missionsMessages);
  const del = useMutation({ mutationFn: onDelete });
  return (
    <Dialog
      title={t("deleteMission")}
      onClose={onClose}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t("cancel")}
          </button>
          <button type="button" className="btn btn-crit" disabled={del.isPending} onClick={() => del.mutate()}>
            <Icon name="trash" />
            {t("delete")}
          </button>
        </>
      }
    >
      <p>{t("deleteBody", { title: titleOf(mission) })}</p>
      {del.error && (
        <Banner tone="crit" title={t("notDeleted")}>
          {del.error.message}
        </Banner>
      )}
    </Dialog>
  );
}
