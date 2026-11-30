import { missionsDuplicate, type Mission } from "@outpost/api-client";
import { ago, toast, utcDateTime } from "@outpost/ui/outpost.js";
import { useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { Dialog } from "../../app/Dialog";
import { Badge, Banner, Icon } from "../../ui/outpost";
import { Field, Seg } from "./form";
import { STATUS_FLOW, STATUS_INFO, titleOf, type MissionStatus } from "./lib";
import type { MissionDraft } from "./useMissionDraft";

const STATUS_OPTIONS = STATUS_FLOW.map((s) => ({ value: s, label: STATUS_INFO[s].label }));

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
  const { draft } = m;
  const syncId = useId();
  const [deleting, setDeleting] = useState(false);

  const save = useMutation({
    mutationFn: onSaveToFiles,
    onSuccess: () => toast("Briefing saved to Files."),
  });
  const duplicate = useMutation({
    mutationFn: async () => {
      await m.flush();
      return missionsDuplicate(mission.id);
    },
    onSuccess: (copy) => {
      toast(`Copy “${titleOf(copy)}” created.`);
      onDuplicated(copy);
    },
  });

  const endBeforeStart = !!draft.start && !!draft.end && draft.end < draft.start;

  return (
    <div className="mission-section">
      <div className="field">
        <span className="label">Status</span>
        <Seg<MissionStatus> label="Status" value={draft.status} options={STATUS_OPTIONS} onChange={(status) => m.change({ status })} />
      </div>

      <Field label="Objective" help="What the mission is for and when it is done.">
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
        <Field label="Start" help="Local time.">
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
        <Field label="End" error={endBeforeStart ? "Ends before it starts. Check the dates." : null} help="Local time.">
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

      <Field label="Area" help="Where, in words, or the name of a map region.">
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

      <section className="card mission-meta" aria-label="About this mission">
        <div className="switch-row">
          <div className="row-main">
            <span className="row-title" id={syncId}>
              Share with paired outposts
            </span>
            <span className="row-meta body-sm fg2 mission-wrap">
              Only missions with this on are sent and received when this outpost syncs with another one, and only if
              Missions is shared in Sync.
            </span>
          </div>
          <button
            type="button"
            className="switch"
            role="switch"
            aria-checked={draft.sync}
            aria-labelledby={syncId}
            title={mission.canShare ? undefined : "Only an admin or whoever created it can change this"}
            disabled={!mission.canShare}
            onClick={() => m.change({ sync: !draft.sync })}
          />
        </div>

        <dl className="kv">
          {mission.origin && (
            <>
              <dt>From</dt>
              <dd>
                <Badge state="info" className="badge-sm">
                  {mission.origin.name}
                </Badge>
              </dd>
            </>
          )}
          <dt>Created by</dt>
          <dd>{mission.createdBy ?? (mission.origin ? `Someone on ${mission.origin.name}` : "Unknown")}</dd>
          <dt>Created</dt>
          <dd className="data">{utcDateTime(mission.createdAt * 1000)}</dd>
          <dt>Updated</dt>
          <dd className="data">
            {utcDateTime(mission.updatedAt * 1000)} · {ago(mission.updatedAt)}
          </dd>
        </dl>

        {save.isSuccess && (
          <Banner tone="ok" title="Saved to Files">
            <Link to="/files" search={{ path: save.data.slice(0, save.data.lastIndexOf("/")) }}>
              {save.data}
            </Link>
            : one page with the map images, to download, share and open or print in any browser.
          </Banner>
        )}
        {save.error && (
          <Banner tone="crit" title="Not saved to Files">
            {save.error.message}
          </Banner>
        )}
        {duplicate.error && (
          <Banner tone="crit" title="Not duplicated">
            {duplicate.error.message}
          </Banner>
        )}

        <div className="mission-actions">
          <button type="button" className="btn" disabled={duplicate.isPending} onClick={() => duplicate.mutate()}>
            {duplicate.isPending ? "Duplicating" : "Duplicate"}
          </button>
          <button type="button" className="btn" onClick={onPrint} disabled={!!preparing} aria-live="polite">
            {preparing && !save.isPending ? `Preparing map images ${preparing.done}/${preparing.total}` : "Print briefing"}
          </button>
          <button type="button" className="btn" onClick={() => save.mutate()} disabled={!!preparing || save.isPending} aria-live="polite">
            <Icon name="folder" />
            {save.isPending ? (preparing ? `Preparing map images ${preparing.done}/${preparing.total}` : "Saving") : "Save to Files"}
          </button>
          {mission.canDelete && (
            <button type="button" className="btn btn-ghost" onClick={() => setDeleting(true)}>
              <Icon name="trash" />
              Delete
            </button>
          )}
        </div>
        <p className="help">Duplicate starts a similar mission: times, status and done marks are reset.</p>
      </section>

      {deleting && <DeleteDialog mission={mission} onClose={() => setDeleting(false)} onDelete={() => onDelete(mission)} />}
    </div>
  );
}

function DeleteDialog({ mission, onClose, onDelete }: { mission: Mission; onClose: () => void; onDelete: () => Promise<void> }) {
  const del = useMutation({ mutationFn: onDelete });
  return (
    <Dialog
      title="Delete mission"
      onClose={onClose}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-crit" disabled={del.isPending} onClick={() => del.mutate()}>
            <Icon name="trash" />
            Delete
          </button>
        </>
      }
    >
      <p>
        Delete “{titleOf(mission)}” with its briefing, waypoints, timetable, team, checklist, comms and risks? This can't be
        undone. Linked notes are kept.
      </p>
      {del.error && (
        <Banner tone="crit" title="Not deleted">
          {del.error.message}
        </Banner>
      )}
    </Dialog>
  );
}
