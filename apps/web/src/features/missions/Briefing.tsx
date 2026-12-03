import { getNotesListQueryKey, useNotesList, type NoteSummary } from "@outpost/api-client";
import { useQueryClient } from "@tanstack/react-query";
import { EditorContent, useEditor, type JSONContent } from "@tiptap/react";
import { Link } from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";
import { useSocketEvent } from "../../app/realtime";
import { Icon } from "../../ui/outpost";
import { isRunning, useModule } from "../modules/useModules";
import { EXTENSIONS, Toolbar } from "../notes/Toolbar";
import { titleOf as noteTitle } from "../notes/tree";
import "../notes/notes.css";
import { LIMITS } from "./lib";
import type { MissionDraft } from "./useMissionDraft";
import { useT } from "../../app/i18n";
import { missionsMessages } from "./messages";

/** The briefing (rich text, the Notes editor) and the notes the mission refers to. */
export function Briefing({ m }: { m: MissionDraft }) {
  return (
    <div className="mission-section">
      <div className="notes-body">
        {/* a new editor when core's copy replaced the draft (Reload, change elsewhere) */}
        <BriefingEditor key={m.version} m={m} />
      </div>
      <LinkedNotes m={m} />
    </div>
  );
}

function BriefingEditor({ m }: { m: MissionDraft }) {
  const t = useT(missionsMessages);
  const ref = useRef(m);
  ref.current = m;
  const editor = useEditor({
    extensions: EXTENSIONS,
    content: m.draft.briefing as JSONContent,
    editorProps: {
      attributes: { class: "doc notes-doc", "aria-label": t("briefing"), "aria-multiline": "true", role: "textbox" },
    },
    onCreate: ({ editor: e }) => ref.current.settleBriefing(e.getJSON() as Record<string, unknown>),
    onUpdate: ({ editor: e }) => ref.current.change({ briefing: e.getJSON() as Record<string, unknown> }),
  });
  return (
    <>
      <Toolbar editor={editor} />
      <EditorContent editor={editor} className="notes-content mission-briefing" />
    </>
  );
}

function LinkedNotes({ m }: { m: MissionDraft }) {
  const t = useT(missionsMessages);
  const running = isRunning(useModule("notes"));
  const list = useNotesList({ query: { enabled: running } });
  const qc = useQueryClient();
  // notes added, renamed or deleted elsewhere while this is open
  useSocketEvent("/notes", "changed", () => void qc.invalidateQueries({ queryKey: getNotesListQueryKey() }));
  const notes = useMemo(() => list.data ?? [], [list.data]);
  const [query, setQuery] = useState("");
  const ids = m.draft.noteIds;
  const full = ids.length >= LIMITS.notes;

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return notes.filter((n) => !ids.includes(n.id) && noteTitle(n).toLowerCase().includes(q)).slice(0, 8);
  }, [notes, ids, query]);

  const add = (n: NoteSummary) => {
    m.change((d) => (d.noteIds.includes(n.id) ? {} : { noteIds: [...d.noteIds, n.id] }));
    setQuery("");
  };
  const remove = (nid: string) => m.change((d) => ({ noteIds: d.noteIds.filter((x) => x !== nid) }));

  return (
    <section className="card" aria-labelledby="mission-notes-title">
      <div className="card-head">
        <h3 className="label" id="mission-notes-title">
          {t("linkedNotes", { count: ids.length })}
        </h3>
      </div>

      {ids.length > 0 ? (
        <ul className="list">
          {ids.map((nid) => {
            const note = notes.find((n) => n.id === nid);
            return (
              <li key={nid} className="row-actions">
                {note ? (
                  <Link className="row" to="/notes" search={{ id: nid }}>
                    <Icon name="edit" />
                    <span className="row-main">
                      <span className="row-title">{noteTitle(note)}</span>
                      {note.sync && <span className="row-meta">{t("shared")}</span>}
                    </span>
                  </Link>
                ) : (
                  <span className="row static">
                    <Icon name="offline" />
                    <span className="row-main">
                      <span className="row-title fg2">{list.isSuccess ? t("notHere") : t("noteWord")}</span>
                      <span className="row-meta">
                        {list.isSuccess ? t("notSynced") : running ? t("loading") : t("notesNotRunning")}
                      </span>
                    </span>
                  </span>
                )}
                <button
                  type="button"
                  className="btn btn-icon"
                  aria-label={t("removeLink", { title: note ? noteTitle(note) : t("thisNote") })}
                  onClick={() => remove(nid)}
                >
                  <Icon name="close" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="help">{t("linkHelp")}</p>
      )}

      {running ? (
        <div className="vstack">
          <label className="search">
            <Icon name="search" />
            <span className="sr-only">{t("findNote")}</span>
            <input
              className="input"
              type="search"
              placeholder={full ? t("atMostNotes", { count: LIMITS.notes }) : t("findNote")}
              autoComplete="off"
              disabled={full}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          {query.trim() && matches.length === 0 && <p className="help">{t("noOtherNote", { q: query.trim() })}</p>}
          {matches.length > 0 && (
            <ul className="list" aria-label={t("notesToLink")}>
              {matches.map((n) => (
                <li key={n.id}>
                  <button type="button" className="row" onClick={() => add(n)}>
                    <Icon name="plus" />
                    <span className="row-main">
                      <span className="row-title">{noteTitle(n)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <p className="help">{t("cantLink")}</p>
      )}
    </section>
  );
}
