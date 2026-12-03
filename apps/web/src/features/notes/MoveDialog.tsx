import type { Note, NoteSummary } from "@outpost/api-client";
import { useMemo, useState, type CSSProperties } from "react";
import { Dialog } from "../../app/Dialog";
import { Banner } from "../../ui/outpost";
import { buildTree, descendants, flatten, titleOf } from "./tree";
import { useT } from "../../app/i18n";
import { notesMessages } from "./messages";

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
  const t = useT(notesMessages);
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
      title={t("move", { title: titleOf(note) })}
      onClose={onClose}
      scroll
      onSubmit={() => choice !== current && onMove(choice === TOP ? null : choice)}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t("cancel")}
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || choice === current}>
            {t("moveHere")}
          </button>
        </>
      }
    >
      <p className="help">{t("movesWith")}</p>
      <fieldset className="notes-move">
        <legend className="sr-only">{t("newPlace")}</legend>
        <label className="check notes-move-option">
          <input type="radio" name="parent" checked={choice === TOP} onChange={() => setChoice(TOP)} />
          <span>{t("topLevel")}</span>
          {current === TOP && <span className="label">{t("now")}</span>}
        </label>
        {options.map((o) => (
          <label
            key={o.note.id}
            className="check notes-move-option"
            style={{ "--depth": o.depth + 1 } as CSSProperties}
          >
            <input type="radio" name="parent" checked={choice === o.note.id} onChange={() => setChoice(o.note.id)} />
            <span className="notes-move-name">{titleOf(o.note)}</span>
            {current === o.note.id && <span className="label">{t("now")}</span>}
          </label>
        ))}
      </fieldset>
      {error && (
        <Banner tone="crit" title={t("notMoved")}>
          {error}
        </Banner>
      )}
    </Dialog>
  );
}
