import type { Note, NoteSummary } from "@outpost/api-client";
import { useMemo, useState, type CSSProperties } from "react";
import { Dialog } from "../../app/Dialog";
import { Banner } from "../../ui/outpost";
import { buildTree, descendants, flatten, titleOf } from "./tree";

const TOP = "";

/** Pick the note to move this one into, or the top level. Never itself or a note inside it. */
export function MoveDialog({
  note,
  notes,
  busy,
  error,
  onClose,
  onMove,
}: {
  note: Note;
  notes: NoteSummary[];
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onMove: (parentId: string | null) => void;
}) {
  const ids = useMemo(() => new Set(notes.map((n) => n.id)), [notes]);
  const current = note.parentId && ids.has(note.parentId) ? note.parentId : TOP;
  const [choice, setChoice] = useState<string>(current);
  const options = useMemo(() => {
    const blocked = descendants(notes, note.id);
    blocked.add(note.id);
    // a blocked note's subtree is left out with it
    return flatten(buildTree(notes.filter((n) => !blocked.has(n.id))));
  }, [notes, note.id]);

  return (
    <Dialog
      title={`Move “${titleOf(note)}”`}
      onClose={onClose}
      scroll
      onSubmit={() => choice !== current && onMove(choice === TOP ? null : choice)}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || choice === current}>
            Move here
          </button>
        </>
      }
    >
      <p className="help">The note moves with every note inside it.</p>
      <fieldset className="notes-move">
        <legend className="sr-only">New place</legend>
        <label className="check notes-move-option">
          <input type="radio" name="parent" checked={choice === TOP} onChange={() => setChoice(TOP)} />
          <span>Top level</span>
          {current === TOP && <span className="label">Now</span>}
        </label>
        {options.map((o) => (
          <label
            key={o.note.id}
            className="check notes-move-option"
            style={{ "--depth": o.depth + 1 } as CSSProperties}
          >
            <input type="radio" name="parent" checked={choice === o.note.id} onChange={() => setChoice(o.note.id)} />
            <span className="notes-move-name">{titleOf(o.note)}</span>
            {current === o.note.id && <span className="label">Now</span>}
          </label>
        ))}
      </fieldset>
      {error && (
        <Banner tone="crit" title="Not moved">
          {error}
        </Banner>
      )}
    </Dialog>
  );
}
