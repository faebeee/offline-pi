import {
  getNotesGetQueryKey,
  getNotesListQueryKey,
  notesCreate,
  notesRemove,
  useNotesList,
  type NoteSummary,
} from "@outpost/api-client";
import { toast } from "@outpost/ui/outpost.js";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSocketEvent } from "../../app/realtime";
import { Screen } from "../../app/Screen";
import { Banner, Icon } from "../../ui/outpost";
import { ModuleGate } from "../modules/ModuleGate";
import { isRunning, useModule } from "../modules/useModules";
import { NoteEditor } from "./NoteEditor";
import { NoteTree } from "./NoteTree";
import { ancestors, buildTree, descendants, filterIds, loadExpanded, saveExpanded } from "./tree";
import "./notes.css";

/** Notes: nested notes with simple formatting, shared per note with paired outposts. */
export function NotesScreen({ id }: { id: string | null }) {
  const running = isRunning(useModule("notes"));
  const list = useNotesList({ query: { enabled: running } });
  const notes = list.data;
  const shared = notes?.filter((n) => n.sync).length ?? 0;
  const context = notes
    ? `${notes.length} ${notes.length === 1 ? "note" : "notes"} · ${shared} shared`
    : undefined;

  return (
    <Screen module="notes" title="Notes" context={running ? context : undefined}>
      <ModuleGate id="notes">
        <Notes id={id} notes={notes} loaded={list.isSuccess} error={list.error?.message ?? null} />
      </ModuleGate>
    </Screen>
  );
}

function Notes({
  id,
  notes: maybeNotes,
  loaded,
  error,
}: {
  id: string | null;
  notes: NoteSummary[] | undefined;
  loaded: boolean;
  error: string | null;
}) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const notes = useMemo(() => maybeNotes ?? [], [maybeNotes]);
  const tree = useMemo(() => buildTree(notes), [notes]);
  const [query, setQuery] = useState("");
  const visible = useMemo(() => filterIds(notes, query), [notes, query]);
  const [expanded, setExpanded] = useState(loadExpanded);
  const [fresh, setFresh] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** notes deleted here: their "deleted" event is no news */
  const ownDeletes = useRef(new Set<string>());

  const open = (next: string | null) => {
    setFresh(null);
    void navigate({ to: "/notes", search: next ? { id: next } : {} });
  };

  const expand = (ids: string[]) =>
    setExpanded((old) => {
      if (ids.every((i) => old.has(i))) return old;
      const next = new Set(old);
      for (const i of ids) next.add(i);
      saveExpanded(next);
      return next;
    });

  const toggle = (nid: string) =>
    setExpanded((old) => {
      const next = new Set(old);
      if (next.has(nid)) next.delete(nid);
      else next.add(nid);
      saveExpanded(next);
      return next;
    });

  // the open note is always visible in the tree
  useEffect(() => {
    if (id && notes.length) expand(ancestors(notes, id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, notes]);

  const { connected } = useSocketEvent("/notes", "changed", (d) => {
    void qc.invalidateQueries({ queryKey: getNotesListQueryKey() });
    for (const gone of d.deleted) {
      if (gone !== id) qc.removeQueries({ queryKey: getNotesGetQueryKey(gone) });
    }
    if (id && d.deleted.includes(id) && !ownDeletes.current.has(id)) {
      setNotice("The note you had open was deleted on another device or by someone else.");
      open(null);
    }
  });
  // events missed while disconnected: reload the list once back
  useEffect(() => {
    if (connected) void qc.invalidateQueries({ queryKey: getNotesListQueryKey() });
  }, [connected, qc]);

  const create = useMutation({
    mutationFn: (parentId: string | null) => notesCreate({ title: "", parentId }),
    onSuccess: (note) => {
      qc.setQueryData(getNotesGetQueryKey(note.id), note);
      void qc.invalidateQueries({ queryKey: getNotesListQueryKey() });
      if (note.parentId) expand([note.parentId, ...ancestors(notes, note.parentId)]);
      setQuery("");
      setNotice(null);
      void navigate({ to: "/notes", search: { id: note.id } });
      setFresh(note.id);
    },
  });

  const remove = async (nid: string) => {
    const gone = [nid, ...descendants(notes, nid)];
    for (const g of gone) ownDeletes.current.add(g);
    await notesRemove(nid);
    const name = notes.find((n) => n.id === nid)?.title ?? "Note";
    const parent = notes.find((n) => n.id === nid)?.parentId ?? null;
    toast(gone.length > 1 ? `“${name}” and ${gone.length - 1} inside deleted.` : `“${name}” deleted.`);
    void qc.invalidateQueries({ queryKey: getNotesListQueryKey() });
    if (id && gone.includes(id)) open(parent && notes.some((n) => n.id === parent) ? parent : null);
    setTimeout(() => {
      for (const g of gone) qc.removeQueries({ queryKey: getNotesGetQueryKey(g) });
    }, 0);
  };

  const banners = (
    <>
      {notice && (
        <Banner
          tone="info"
          title="Note deleted elsewhere"
          action={
            <button type="button" className="btn btn-icon btn-ghost" aria-label="Dismiss" onClick={() => setNotice(null)}>
              <Icon name="close" />
            </button>
          }
        >
          {notice}
        </Banner>
      )}
      {error && (
        <Banner tone="crit" title="Could not load the notes">
          {error}
        </Banner>
      )}
      {create.error && (
        <Banner tone="crit" title="Note not created">
          {create.error.message}
        </Banner>
      )}
    </>
  );

  if (loaded && notes.length === 0 && !id) {
    return (
      <div className="notes vstack">
        {banners}
        <div className="empty">
          <Icon name="edit" />
          <p className="empty-title">No notes yet</p>
          <p>
            Write down what matters: plans, contacts, how-tos, who is where. Notes can hold other notes, and each one can be
            shared with paired outposts.
          </p>
          <button type="button" className="btn btn-primary" disabled={create.isPending} onClick={() => create.mutate(null)}>
            <Icon name="plus" />
            New note
          </button>
        </div>
      </div>
    );
  }

  const matches = visible ? notes.filter((n) => visible.has(n.id)).length : null;

  return (
    <div className="notes-wrap vstack">
      {banners}
      <div className={`notes${id ? " has-open" : ""}`}>
        <section className="notes-side" aria-label="All notes">
          <button
            type="button"
            className="btn btn-primary btn-block"
            disabled={create.isPending}
            onClick={() => create.mutate(null)}
          >
            <Icon name="plus" />
            New note
          </button>
          <label className="search">
            <Icon name="search" />
            <span className="sr-only">Filter notes</span>
            <input
              className="input"
              type="search"
              placeholder="Filter by title or text"
              autoComplete="off"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          {matches === 0 && <p className="help">No note matches “{query.trim()}”.</p>}
          {!loaded && !error && <p className="label">Loading</p>}
          <NoteTree
            nodes={tree}
            visible={visible}
            expanded={expanded}
            selected={id}
            busy={create.isPending}
            onToggle={toggle}
            onOpen={open}
            onAdd={(parentId) => create.mutate(parentId)}
          />
        </section>

        <section className="notes-main" aria-label="Open note">
          {id ? (
            <NoteEditor
              key={id}
              id={id}
              notes={notes}
              fresh={fresh === id}
              onBack={() => open(null)}
              onDelete={remove}
            />
          ) : (
            <div className="empty">
              <Icon name="edit" />
              <p className="empty-title">No note open</p>
              <p>Pick a note on the left, or start a new one.</p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
