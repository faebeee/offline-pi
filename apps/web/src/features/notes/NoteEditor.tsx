import {
  ApiError,
  getNotesGetQueryKey,
  getNotesListQueryKey,
  notesGet,
  notesUpdate,
  useNotesGet,
  type Note,
  type NoteSummary,
  type UpdateNoteRequest,
} from "@outpost/api-client";
import { ago, toast, utcDateTime, utcTime } from "@outpost/ui/outpost.js";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { EditorContent, useEditor, type JSONContent } from "@tiptap/react";
import { useEffect, useId, useRef, useState } from "react";
import { Dialog } from "../../app/Dialog";
import { useSocketEvent } from "../../app/realtime";
import { Badge, Banner, Icon } from "../../ui/outpost";
import { MoveDialog } from "./MoveDialog";
import { EXTENSIONS, Toolbar } from "./Toolbar";
import { descendants, titleOf, UNTITLED } from "./tree";

const SAVE_DELAY_MS = 800;
/** fetch keepalive bodies are limited to 64 KB */
const KEEPALIVE_MAX = 60_000;

type Status =
  | { kind: "saved"; at: number | null }
  | { kind: "saving" }
  | { kind: "error"; message: string }
  /** changed elsewhere while there are unsaved edits here: autosave waits */
  | { kind: "held" };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The open note: loads it, then hands it to the editor. */
export function NoteEditor({
  id,
  notes,
  fresh,
  onBack,
  onDelete,
}: {
  id: string;
  notes: NoteSummary[];
  /** just created: focus the title */
  fresh: boolean;
  onBack: () => void;
  onDelete: (id: string) => Promise<void>;
}) {
  const q = useNotesGet(id, { query: { refetchOnWindowFocus: false } });

  if (q.error && !q.data) {
    const gone = q.error instanceof ApiError && q.error.status === 404;
    return (
      <div className="notes-editor vstack">
        <BackButton onBack={onBack} />
        {gone ? (
          <Banner tone="info" title="This note is not here any more">
            It was deleted, or the link is wrong. Pick another note.
          </Banner>
        ) : (
          <Banner
            tone="crit"
            title="Could not load the note"
            action={
              <button type="button" className="btn btn-sm" onClick={() => void q.refetch()}>
                Retry
              </button>
            }
          >
            {q.error.message}
          </Banner>
        )}
      </div>
    );
  }
  if (!q.data) {
    return (
      <div className="notes-editor vstack">
        <BackButton onBack={onBack} />
        <p className="label">Loading</p>
      </div>
    );
  }
  return <NoteBody key={id} note={q.data} notes={notes} fresh={fresh} onBack={onBack} onDelete={onDelete} />;
}

function BackButton({ onBack }: { onBack: () => void }) {
  return (
    <button type="button" className="btn btn-ghost notes-back" onClick={onBack}>
      <Icon name="back" />
      All notes
    </button>
  );
}

/**
 * Title, toolbar and body with autosave: about 800 ms after the last change
 * only what changed is sent. A change made elsewhere is loaded when there
 * is nothing unsaved here, otherwise it waits for the user's choice.
 */
function NoteBody({
  note,
  notes,
  fresh,
  onBack,
  onDelete,
}: {
  /** the latest copy (meta); the body is read from it once */
  note: Note;
  notes: NoteSummary[];
  fresh: boolean;
  onBack: () => void;
  onDelete: (id: string) => Promise<void>;
}) {
  const qc = useQueryClient();
  const id = note.id;
  const key = getNotesGetQueryKey(id);
  const titleId = useId();

  const [initial] = useState(note);
  const initTitle = initial.title === UNTITLED ? "" : initial.title;
  const [title, setTitle] = useState(initTitle);
  const [status, setStatus] = useState<Status>({ kind: "saved", at: null });
  const [remote, setRemote] = useState<Note | null>(null);
  const [moving, setMoving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const titleRef = useRef(initTitle);
  const content = useRef<JSONContent | null>(null);
  /** what core has from this editor: compared to find what changed */
  const base = useRef({ title: initTitle, content: "" });
  /** core's copy as last seen (to tell a real change elsewhere from an echo) */
  const server = useRef({ title: initial.title, content: JSON.stringify(initial.content), updatedAt: initial.updatedAt });
  const timer = useRef<number | undefined>(undefined);
  const inflight = useRef(false);
  const again = useRef(false);
  const checkLater = useRef(false);
  const held = useRef<Note | null>(null);
  const savedAt = useRef<number | null>(null);
  const alive = useRef(true);

  /** what changed since the last save, or null */
  const changes = (): UpdateNoteRequest | null => {
    const p: UpdateNoteRequest = {};
    const t = titleRef.current.trim();
    if (t !== base.current.title.trim()) p.title = t;
    if (content.current) {
      const c = JSON.stringify(content.current);
      if (c !== base.current.content) p.content = content.current as Record<string, unknown>;
    }
    return p.title !== undefined || p.content !== undefined ? p : null;
  };

  const save = async (keepalive = false) => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    if (held.current) return;
    if (inflight.current) {
      again.current = true;
      return;
    }
    const p = changes();
    if (!p) {
      if (alive.current) setStatus((s) => (s.kind === "saving" ? { kind: "saved", at: savedAt.current } : s));
      return;
    }
    inflight.current = true;
    if (alive.current) setStatus({ kind: "saving" });
    let ok = false;
    try {
      const small = JSON.stringify(p).length < KEEPALIVE_MAX;
      const res = await notesUpdate(id, p, keepalive && small ? { keepalive: true } : undefined);
      if (p.title !== undefined) base.current.title = p.title;
      if (p.content !== undefined) base.current.content = JSON.stringify(p.content);
      server.current = { title: res.title, content: JSON.stringify(res.content), updatedAt: res.updatedAt };
      qc.setQueryData(key, res);
      void qc.invalidateQueries({ queryKey: getNotesListQueryKey() });
      savedAt.current = Date.now();
      ok = true;
      if (alive.current) setStatus({ kind: "saved", at: savedAt.current });
    } catch (e) {
      if (alive.current) setStatus({ kind: "error", message: message(e) });
    } finally {
      inflight.current = false;
    }
    if (checkLater.current) {
      checkLater.current = false;
      void checkRemote();
    }
    if (ok && again.current) {
      again.current = false;
      void save();
    }
  };

  const schedule = () => {
    if (held.current) return;
    window.clearTimeout(timer.current);
    if (alive.current) setStatus({ kind: "saving" });
    timer.current = window.setTimeout(() => void saveRef.current(), SAVE_DELAY_MS);
  };

  /** core's copy, as given, into the editor (drops unsaved edits here) */
  const apply = (n: Note) => {
    if (editor && !editor.isDestroyed) {
      editor.commands.setContent(n.content as JSONContent, { emitUpdate: false });
      content.current = editor.getJSON();
      base.current.content = JSON.stringify(content.current);
    }
    const t = n.title === UNTITLED ? "" : n.title;
    titleRef.current = t;
    base.current.title = t;
    setTitle(t);
    server.current = { title: n.title, content: JSON.stringify(n.content), updatedAt: n.updatedAt };
    held.current = null;
    setRemote(null);
    setStatus({ kind: "saved", at: savedAt.current });
    qc.setQueryData(key, n);
  };

  /** the note changed on core: an echo of a save here, a meta change, or a real change elsewhere */
  const checkRemote = async () => {
    if (inflight.current) {
      checkLater.current = true;
      return;
    }
    let fresh: Note;
    try {
      fresh = await notesGet(id);
    } catch {
      return; // deleted (the screen closes it) or unreachable (the next change tries again)
    }
    if (!alive.current) return;
    if (inflight.current) {
      checkLater.current = true;
      return;
    }
    if (fresh.updatedAt < server.current.updatedAt) return;
    qc.setQueryData(key, fresh);
    const sameBody = fresh.title === server.current.title && JSON.stringify(fresh.content) === server.current.content;
    if (sameBody) {
      server.current.updatedAt = fresh.updatedAt;
      return;
    }
    if (changes() || timer.current !== undefined) {
      window.clearTimeout(timer.current);
      timer.current = undefined;
      held.current = fresh;
      setRemote(fresh);
      setStatus({ kind: "held" });
      return;
    }
    apply(fresh);
  };

  /** keep the edits here and save them over the other version */
  const keepMine = () => {
    const other = held.current;
    if (other) server.current = { title: other.title, content: JSON.stringify(other.content), updatedAt: other.updatedAt };
    held.current = null;
    setRemote(null);
    // send everything again: the other version may differ in both
    base.current = { title: `${base.current.title}\u0000`, content: "" };
    void save();
  };

  const saveRef = useRef(save);
  saveRef.current = save;
  const scheduleRef = useRef(schedule);
  scheduleRef.current = schedule;

  const editor = useEditor({
    extensions: EXTENSIONS,
    content: initial.content as JSONContent,
    editorProps: {
      attributes: { class: "doc notes-doc", "aria-label": "Note text", "aria-multiline": "true", role: "textbox" },
    },
    onCreate: ({ editor: e }) => {
      content.current = e.getJSON();
      base.current.content = JSON.stringify(content.current);
    },
    onUpdate: ({ editor: e }) => {
      content.current = e.getJSON();
      scheduleRef.current();
    },
  });

  useSocketEvent("/notes", "changed", (d) => {
    if (d.changed.includes(id)) void checkRemote();
  });

  // best effort: save when the page is hidden or closed, and when leaving the note
  useEffect(() => {
    const onVisibility = () => document.visibilityState === "hidden" && void saveRef.current(true);
    const onPageHide = () => void saveRef.current(true);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, []);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      window.clearTimeout(timer.current);
      timer.current = undefined;
      if (held.current) return;
      if (inflight.current) {
        again.current = true; // the running save sends the rest when it is done
        return;
      }
      void saveRef.current();
    };
  }, []);

  const titleInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (fresh) titleInput.current?.focus();
  }, [fresh]);

  const update = useMutation({
    mutationFn: (data: UpdateNoteRequest) => notesUpdate(id, data),
    onSuccess: (res) => {
      qc.setQueryData(key, res);
      void qc.invalidateQueries({ queryKey: getNotesListQueryKey() });
    },
  });

  const inside = descendants(notes, id).size;
  const parent = note.parentId ? notes.find((n) => n.id === note.parentId) : undefined;

  return (
    <article className="notes-editor" aria-labelledby={titleId}>
      <div className="notes-editor-head">
        <BackButton onBack={onBack} />
        <SaveStatus status={status} updatedAt={note.updatedAt} onRetry={() => void save()} />
      </div>

      {remote && (
        <Banner
          tone="cau"
          title="Changed elsewhere"
          action={
            <span className="notes-banner-actions">
              <button type="button" className="btn btn-sm" onClick={() => apply(remote)}>
                Reload
              </button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={keepMine}>
                Keep mine
              </button>
            </span>
          }
        >
          Someone changed this note while you were editing it. Reload shows their version and drops your unsaved edits; Keep
          mine saves yours over it.
        </Banner>
      )}

      <h2 className="sr-only" id={titleId}>
        {titleOf({ title })}
      </h2>
      <input
        ref={titleInput}
        className="input notes-title-input"
        aria-label="Title"
        placeholder={UNTITLED}
        maxLength={200}
        autoComplete="off"
        value={title}
        onChange={(e) => {
          setTitle(e.target.value);
          titleRef.current = e.target.value;
          schedule();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            editor?.commands.focus("start");
          }
        }}
      />

      {parent && (
        <p className="label notes-path">
          Inside{" "}
          <span className="notes-path-name">{titleOf(parent)}</span>
        </p>
      )}

      <div className="notes-body">
        <Toolbar editor={editor} />
        <EditorContent editor={editor} className="notes-content" />
      </div>

      <section className="card notes-meta" aria-label="About this note">
        <div className="switch-row">
          <div className="row-main">
            <span className="row-title" id={`${titleId}-sync`}>
              Share with paired outposts
            </span>
            <span className="row-meta body-sm fg2">
              Only notes with this on are sent and received when this outpost syncs with another one, and only if Notes is
              shared in Sync.
            </span>
          </div>
          <button
            type="button"
            className="switch"
            role="switch"
            aria-checked={note.sync}
            aria-labelledby={`${titleId}-sync`}
            title={note.canShare ? undefined : "Only an admin or whoever wrote it can change this"}
            disabled={update.isPending || !note.canShare}
            onClick={() => update.mutate({ sync: !note.sync })}
          />
        </div>

        <dl className="kv notes-kv">
          {note.origin && (
            <>
              <dt>From</dt>
              <dd>
                <Badge state="info" className="badge-sm">
                  {note.origin.name}
                </Badge>
              </dd>
            </>
          )}
          <dt>Created by</dt>
          <dd>{note.createdBy ?? (note.origin ? `Someone on ${note.origin.name}` : "Unknown")}</dd>
          <dt>Created</dt>
          <dd className="data">{utcDateTime(note.createdAt * 1000)}</dd>
          <dt>Updated</dt>
          <dd className="data">
            {utcDateTime(note.updatedAt * 1000)} · {ago(note.updatedAt)}
          </dd>
        </dl>

        {update.error && (
          <Banner tone="crit" title="Not changed">
            {update.error.message}
          </Banner>
        )}

        <div className="notes-meta-actions">
          <button type="button" className="btn" onClick={() => setMoving(true)}>
            Move
          </button>
          {note.canDelete && (
            <button type="button" className="btn btn-ghost" onClick={() => setDeleting(true)}>
              <Icon name="trash" />
              Delete
            </button>
          )}
        </div>
      </section>

      {moving && (
        <MoveDialog
          note={note}
          notes={notes}
          busy={update.isPending}
          error={update.error?.message ?? null}
          onClose={() => {
            update.reset();
            setMoving(false);
          }}
          onMove={(parentId) =>
            update.mutate(
              { parentId },
              {
                onSuccess: () => {
                  setMoving(false);
                  toast("Note moved.");
                },
              },
            )
          }
        />
      )}
      {deleting && <DeleteDialog note={note} inside={inside} onClose={() => setDeleting(false)} onDelete={() => onDelete(id)} />}
    </article>
  );
}

/** "Saving", "Saved 14:32Z", "Not saved: <error>" with Retry. */
function SaveStatus({ status, updatedAt, onRetry }: { status: Status; updatedAt: number; onRetry: () => void }) {
  let led = "led-ok";
  let text: string;
  switch (status.kind) {
    case "saving":
      led = "led-cau";
      text = "Saving";
      break;
    case "saved":
      text = `Saved ${utcTime(status.at ?? updatedAt * 1000)}`;
      break;
    case "error":
      led = "led-crit";
      text = `Not saved: ${status.message}`;
      break;
    case "held":
      led = "led-cau";
      text = "Not saved: changed elsewhere";
      break;
  }
  return (
    <div className="notes-status">
      <span className="status" role="status">
        <span className={`led ${led}`} aria-hidden="true" />
        {text}
      </span>
      {status.kind === "error" && (
        <button type="button" className="btn btn-sm" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  );
}

function DeleteDialog({
  note,
  inside,
  onClose,
  onDelete,
}: {
  note: Note;
  inside: number;
  onClose: () => void;
  onDelete: () => Promise<void>;
}) {
  const del = useMutation({ mutationFn: onDelete });
  const name = titleOf(note);
  return (
    <Dialog
      title="Delete note"
      onClose={onClose}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-crit" disabled={del.isPending} onClick={() => del.mutate()}>
            <Icon name="trash" />
            {inside ? `Delete ${inside + 1} notes` : "Delete"}
          </button>
        </>
      }
    >
      <p>
        Delete “{name}”
        {inside ? ` and the ${inside === 1 ? "note" : `${inside} notes`} inside it` : ""}? This can't be undone.
      </p>
      {del.error && (
        <Banner tone="crit" title="Not deleted">
          {del.error.message}
        </Banner>
      )}
    </Dialog>
  );
}
