import type { TimetableEntry } from "@outpost/api-client";
import { useEffect, useState } from "react";
import { Icon } from "../../ui/outpost";
import { EntryDialog, Field, listOps, SectionEmpty } from "./form";
import { fmtTime, LIMITS, localNow, newId } from "./lib";
import type { MissionDraft } from "./useMissionDraft";

/** Local now, refreshed every 30 s (for "next" and "overdue"). */
function useNow(): string {
  const [now, setNow] = useState(localNow);
  useEffect(() => {
    const t = window.setInterval(() => setNow(localNow()), 30_000);
    return () => window.clearInterval(t);
  }, []);
  return now;
}

/** Steps in time order; the next open one and overdue ones stand out (in words too). */
export function Timetable({ m }: { m: MissionDraft }) {
  const ops = listOps(m, "timetable", "Step");
  const { timetable, waypointList, team } = m.draft;
  const full = timetable.length >= LIMITS.timetable;
  const now = useNow();
  const [editing, setEditing] = useState<TimetableEntry | "new" | null>(null);
  const next = timetable.find((e) => !e.done && e.at >= now)?.id ?? null;
  const done = timetable.filter((e) => e.done).length;

  return (
    <div className="mission-section">
      <div className="mission-list-head">
        <h3 className="label">
          Timetable · {done}/{timetable.length} done
        </h3>
        <button type="button" className="btn btn-sm" disabled={full} onClick={() => setEditing("new")}>
          <Icon name="plus" />
          Add step
        </button>
      </div>
      <p className="help">Times are local, as entered. Overdue: open steps whose time has passed.</p>

      {timetable.length === 0 ? (
        <SectionEmpty icon="list" title="No steps yet">
          Plan when the team leaves, meets, arrives and checks in.
        </SectionEmpty>
      ) : (
        <ol className="list">
          {timetable.map((e) => {
            const overdue = !e.done && e.at < now;
            const place = waypointList.find((w) => w.id === e.waypointId)?.name;
            const who = team.find((t) => t.id === e.assigneeId)?.name;
            const meta = [place, who].filter(Boolean).join(" · ");
            return (
              <li
                key={e.id}
                className={`row-actions mission-step${e.id === next ? " is-next" : ""}${overdue ? " is-overdue" : ""}${e.done ? " is-done" : ""}`}
              >
                <label className="check mission-check">
                  <input
                    type="checkbox"
                    checked={e.done}
                    aria-label={`Done: ${e.title}`}
                    onChange={(ev) => ops.patch(e.id, { done: ev.target.checked })}
                  />
                </label>
                <button type="button" className="row" onClick={() => setEditing(e)}>
                  <span className="row-value mission-step-time">{fmtTime(e.at)}</span>
                  <span className="row-main">
                    <span className="row-title">{e.title}</span>
                    {meta && <span className="row-meta">{meta}</span>}
                    {e.note && <span className="body-sm fg2 mission-excerpt">{e.note}</span>}
                  </span>
                  {e.id === next && (
                    <span className="badge badge-sm badge-info">
                      <Icon name="info" />
                      Next
                    </span>
                  )}
                  {overdue && (
                    <span className="badge badge-sm badge-cau">
                      <Icon name="caution" />
                      Overdue
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ol>
      )}

      {editing && (
        <StepDialog
          key={editing === "new" ? "new" : editing.id}
          entry={editing === "new" ? null : editing}
          m={m}
          defaultAt={timetable.at(-1)?.at ?? m.draft.start ?? now}
          onSave={(e) => ops.save(e)}
          onDelete={editing !== "new" ? () => ops.remove(editing.id) : undefined}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function StepDialog({
  entry,
  m,
  defaultAt,
  onSave,
  onDelete,
  onClose,
}: {
  entry: TimetableEntry | null;
  m: MissionDraft;
  defaultAt: string;
  onSave: (e: TimetableEntry) => void;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const { waypointList, team } = m.draft;
  const [at, setAt] = useState(entry?.at ?? defaultAt);
  const [title, setTitle] = useState(entry?.title ?? "");
  const [waypointId, setWaypointId] = useState(entry?.waypointId ?? "");
  const [assigneeId, setAssigneeId] = useState(entry?.assigneeId ?? "");
  const [note, setNote] = useState(entry?.note ?? "");
  const [done, setDone] = useState(entry?.done ?? false);
  const validAt = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at);
  const valid = validAt && !!title.trim();

  return (
    <EntryDialog
      title={entry ? "Edit step" : "New step"}
      saveLabel={entry ? "Save step" : "Add step"}
      valid={valid}
      onClose={onClose}
      onDelete={onDelete}
      onSave={() =>
        onSave({
          id: entry?.id ?? newId(),
          at,
          title: title.trim(),
          waypointId: waypointId || null,
          assigneeId: assigneeId || null,
          note: note.trim(),
          done,
        })
      }
    >
      <Field label="Time" help="Local time." error={at && !validAt ? "Pick a date and a time." : null}>
        {(id) => (
          <input
            id={id}
            className="input mono"
            type="datetime-local"
            required
            value={at}
            onChange={(e) => setAt(e.target.value.slice(0, 16))}
          />
        )}
      </Field>
      <Field label="What">
        {(id) => (
          <input
            id={id}
            className="input"
            maxLength={120}
            autoComplete="off"
            autoFocus
            required
            placeholder="Leave base"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        )}
      </Field>
      <div className="mission-pair">
        <Field label="Where" help={waypointList.length ? undefined : "Add waypoints in Map to pick one."}>
          {(id) => (
            <select id={id} className="select" value={waypointId} onChange={(e) => setWaypointId(e.target.value)}>
              <option value="">None</option>
              {waypointList.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Who" help={team.length ? undefined : "Add people in Team to pick one."}>
          {(id) => (
            <select id={id} className="select" value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
              <option value="">None</option>
              {team.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                  {t.callsign ? ` (${t.callsign.toUpperCase()})` : ""}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      <Field label="Note">
        {(id) => <textarea id={id} className="textarea" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />}
      </Field>
      <label className="check">
        <input type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} />
        Done
      </label>
    </EntryDialog>
  );
}
