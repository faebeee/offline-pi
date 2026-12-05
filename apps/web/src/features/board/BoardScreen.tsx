import {
  boardCreate,
  boardRemove,
  boardUpdate,
  getBoardPostsQueryKey,
  getBoardStatusQueryKey,
  useBoardPosts,
  useBoardStatus,
  type BoardPost,
  type BoardPostKind,
  type UpdatePostRequest,
} from "@outpost/api-client";
import { toast } from "@outpost/ui/outpost.js";
import { ago } from "../../app/format";
import type { StatusState } from "@outpost/ui/outpost.js";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { useScrollTarget } from "../../app/target";
import { useMe } from "../../app/auth";
import { Dialog } from "../../app/Dialog";
import { Screen } from "../../app/Screen";
import { Badge, Banner, Icon, Illustration } from "../../ui/outpost";
import { ModuleGate } from "../modules/ModuleGate";
import { isRunning, useModule } from "../modules/useModules";
import "./board.css";
import { useT, type T } from "../../app/i18n";
import { useSocketEvent } from "../../app/realtime";
import { boardMessages } from "./messages";

type BT = T<(typeof boardMessages)["en"]>;

/** Changes arrive live (Socket.IO); polling is only the fallback. */
const POLL_MS = 60_000;
const AUTHOR_KEY = "outpost-board-author";

const TONES: Record<BoardPostKind, StatusState> = { need: "crit", offer: "ok", checkin: "info", notice: "cau" };

/** A kind's words and tone in the language in use. */
function kindOf(t: BT, k: BoardPostKind) {
  return {
    tone: TONES[k],
    label: t(`${k}.label`),
    plural: t(`${k}.plural`),
    hint: t(`${k}.hint`),
    title: t(`${k}.title`),
    done: t(`${k}.done`),
    undo: t(`${k}.undo`),
  };
}

const ORDER: BoardPostKind[] = ["need", "offer", "checkin", "notice"];

function storedAuthor(): string {
  try {
    return localStorage.getItem(AUTHOR_KEY) ?? "";
  } catch {
    return "";
  }
}

function rememberAuthor(name: string) {
  try {
    if (name) localStorage.setItem(AUTHOR_KEY, name);
  } catch {
    // storage blocked: asked again next time
  }
}

/** Board: news, needs, offers and check-ins of everyone on the Pi's network. */
export function BoardScreen({ post }: { post?: number } = {}) {
  const t = useT(boardMessages);
  const running = isRunning(useModule("board"));
  const status = useBoardStatus({ query: { enabled: running, refetchInterval: POLL_MS } }).data;
  const open = (k: BoardPostKind) => status?.kinds[k].open ?? 0;
  const context = status
    ? [t("openNeeds", { count: open("need") }), t("offers", { count: open("offer") }), status.updatedAt ? t("updated", { age: ago(status.updatedAt) }) : null]
        .filter(Boolean)
        .join(" · ")
    : undefined;

  return (
    <Screen module="board" title={t("title")} context={running ? context : undefined}>
      <ModuleGate id="board">
        <Board target={post} />
      </ModuleGate>
    </Screen>
  );
}

type Filter = BoardPostKind | "all";
type Editing = { post: BoardPost | null; kind: BoardPostKind } | null;

function Board({ target }: { target?: number }) {
  const t = useT(boardMessages);
  const qc = useQueryClient();
  const [filter, setFilter] = useState<Filter>("all");
  const [showDone, setShowDone] = useState(false);
  const [editing, setEditing] = useState<Editing>(null);
  const posts = useBoardPosts(undefined, { query: { refetchInterval: POLL_MS } });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: getBoardPostsQueryKey() });
    void qc.invalidateQueries({ queryKey: getBoardStatusQueryKey() });
  };
  // live: another phone (or a sync) changed something; and once more after a reconnect (missed events)
  const { connected } = useSocketEvent("/board", "changed", refresh);
  useEffect(() => {
    if (connected) refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected]);

  const all = posts.data ?? [];
  // a post a link points at is shown even when filtered out or done
  const pointed = target ? all.find((p) => p.id === target) : undefined;
  useEffect(() => {
    if (!pointed) return;
    setFilter("all");
    if (pointed.done) setShowDone(true);
  }, [pointed?.id, pointed?.done]);
  const shown = all.filter((p) => (filter === "all" || p.kind === filter) && (showDone || !p.done));
  const doneCount = all.filter((p) => p.done && (filter === "all" || p.kind === filter)).length;

  return (
    <div className="board vstack">
      <div className="board-bar">
        <div className="chips" role="group" aria-label={t("show")}>
          <button type="button" className="chip" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>
            {t("all")}
          </button>
          {ORDER.map((k) => (
            <button key={k} type="button" className="chip" aria-pressed={filter === k} onClick={() => setFilter(k)}>
              {t(`${k}.plural`)}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setEditing({ post: null, kind: filter === "all" ? "notice" : filter })}
        >
          <Icon name="plus" />
          {t("newPost")}
        </button>
      </div>

      {posts.error && (
        <Banner tone="crit" title={t("loadFailed")}>
          {posts.error.message}
        </Banner>
      )}

      {posts.isSuccess && all.length === 0 ? (
        <div className="empty">
          <Illustration name="board" />
          <p className="empty-title">{t("empty")}</p>
          <p>{t("emptyBody")}</p>
        </div>
      ) : (
        <>
          {posts.isSuccess && shown.length === 0 && (
            <p className="help">{filter === "all" ? t("nothing") : t("nothingUnder", { kind: t(`${filter}.plural`) })}</p>
          )}
          <ul className="board-list">
            {shown.map((p) => (
              <PostCard key={p.id} post={p} target={p.id === target} onEdit={() => setEditing({ post: p, kind: p.kind })} onChanged={refresh} />
            ))}
          </ul>
          {doneCount > 0 && (
            <button type="button" className="btn btn-ghost board-more" onClick={() => setShowDone((v) => !v)}>
              {showDone ? t("hideDone") : t("showDone", { count: doneCount })}
            </button>
          )}
        </>
      )}

      {editing && <PostDialog editing={editing} onClose={() => setEditing(null)} onSaved={refresh} />}
    </div>
  );
}

function PostCard({ post: p, target = false, onEdit, onChanged }: { post: BoardPost; target?: boolean; onEdit: () => void; onChanged: () => void }) {
  const t = useT(boardMessages);
  const ref = useScrollTarget<HTMLLIElement>(target);
  const k = kindOf(t, p.kind);
  const update = useMutation({
    mutationFn: (body: UpdatePostRequest) =>
      boardUpdate(p.id, body),
    onSettled: onChanged,
  });
  const remove = useMutation({
    mutationFn: () => boardRemove(p.id),
    onSuccess: () => toast(t("deleted")),
    onSettled: onChanged,
  });
  const error = update.error ?? remove.error;
  const { isAdmin } = useMe();

  return (
    <li ref={ref} className={`card board-post${p.done ? " is-done" : ""}${p.pinned ? " is-pinned" : ""}${target ? " is-target" : ""}`}>
      <div className="board-post-head">
        <Badge state={p.done ? "off" : k.tone} className="badge-sm">
          {k.label}
        </Badge>
        {p.pinned && <span className="badge badge-sm badge-acc">{t("pinned")}</span>}
        {p.done && <span className="label">{t("done")}</span>}
        {p.origin && (
          <span className="badge badge-sm" title={t("cameFrom", { name: p.origin.name })}>
            <Icon name="refresh" />
            {t("from", { name: p.origin.name })}
          </span>
        )}
        <span className="board-post-meta label">
          {[
            p.author,
            // the typed name may be anyone's: show the account when it differs
            p.createdBy && p.createdBy !== p.author ? t("account", { name: p.createdBy }) : null,
            ago(p.createdAt),
            p.updatedAt - p.createdAt > 60 ? t("edited", { age: ago(p.updatedAt) }) : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </div>
      <h3 className="board-post-title">{p.title}</h3>
      {p.body && <p className="board-post-body">{p.body}</p>}
      <div className="board-post-actions">
        <button type="button" className="btn btn-sm" disabled={update.isPending} onClick={() => update.mutate({ done: !p.done })}>
          <Icon name={p.done ? "refresh" : "ok"} />
          {p.done ? k.undo : k.done}
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={!p.canEdit}
          title={p.canEdit ? undefined : t("onlyOwnerEdit")}
          onClick={onEdit}
        >
          <Icon name="edit" />
          {t("edit")}
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={update.isPending || !isAdmin}
          title={isAdmin ? undefined : t("onlyAdminPin")}
          aria-pressed={p.pinned}
          onClick={() => update.mutate({ pinned: !p.pinned })}
        >
          <Icon name="waypoint" />
          {p.pinned ? t("unpin") : t("pin")}
        </button>
        <button
          type="button"
          className="btn btn-sm btn-icon"
          aria-label={t("deletePost")}
          title={p.canEdit ? t("delete") : t("onlyOwnerDelete")}
          disabled={remove.isPending || !p.canEdit}
          onClick={() => window.confirm(t("confirmDelete", { title: p.title })) && remove.mutate()}
        >
          <Icon name="trash" />
        </button>
      </div>
      {error && (
        <Banner tone="crit" title={t("didNotWork")}>
          {error.message}
        </Banner>
      )}
    </li>
  );
}

function PostDialog({ editing, onClose, onSaved }: { editing: NonNullable<Editing>; onClose: () => void; onSaved: () => void }) {
  const t = useT(boardMessages);
  const p = editing.post;
  const [kind, setKind] = useState<BoardPostKind>(editing.kind);
  const [title, setTitle] = useState(p?.title ?? "");
  const [body, setBody] = useState(p?.body ?? "");
  const [author, setAuthor] = useState(p ? (p.author ?? "") : storedAuthor());
  const ids = { title: useId(), body: useId(), author: useId() };
  const k = kindOf(t, kind);

  const save = useMutation({
    mutationFn: () => {
      const data = { kind, title: title.trim(), body: body.trim(), author: author.trim() };
      return p ? boardUpdate(p.id, data) : boardCreate(data);
    },
    onSuccess: () => {
      rememberAuthor(author.trim());
      onSaved();
      onClose();
      toast(p ? t("saved") : t("posted"));
    },
  });

  useEffect(() => {
    document.getElementById(ids.title)?.focus();
  }, [ids.title]);

  return (
    <Dialog
      title={p ? t("editPost") : t("newPost")}
      onClose={onClose}
      onSubmit={() => title.trim() && save.mutate()}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t("cancel")}
          </button>
          <button type="submit" className="btn btn-primary" disabled={save.isPending || !title.trim()}>
            <Icon name="send" />
            {p ? t("save") : t("post")}
          </button>
        </>
      }
    >
      <div className="seg" role="group" aria-label={t("kind")}>
        {ORDER.map((o) => (
          <button key={o} type="button" aria-pressed={kind === o} onClick={() => setKind(o)}>
            {t(`${o}.label`)}
          </button>
        ))}
      </div>
      <p className="help">{k.hint}</p>
      <div className="field">
        <label className="label" htmlFor={ids.title}>
          {k.title}
        </label>
        <input id={ids.title} className="input" required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div className="field">
        <label className="label" htmlFor={ids.body}>
          {t("details")}
        </label>
        <textarea
          id={ids.body}
          className="textarea"
          rows={4}
          maxLength={4000}
          placeholder={t("detailsPlaceholder")}
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
      </div>
      <div className="field">
        <label className="label" htmlFor={ids.author}>
          {t("yourName")}
        </label>
        <input id={ids.author} className="input" maxLength={60} autoComplete="name" value={author} onChange={(e) => setAuthor(e.target.value)} />
      </div>
      {save.error && (
        <Banner tone="crit" title={t("notSaved")}>
          {save.error.message}
        </Banner>
      )}
    </Dialog>
  );
}
