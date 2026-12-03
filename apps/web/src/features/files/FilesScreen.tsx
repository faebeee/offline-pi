import {
  filesCreateFolder,
  filesMove,
  filesRemove,
  getFilesListQueryKey,
  getFilesStatusQueryKey,
  useFilesList,
  useFilesStatus,
  type FileEntry,
} from "@outpost/api-client";
import { toast } from "@outpost/ui/outpost.js";
import { ago, bytes } from "../../app/format";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useRef, useState, type DragEvent } from "react";
import { useMe } from "../../app/auth";
import { PromptDialog } from "../../app/Dialog";
import { RowActions } from "../../app/RowActions";
import { Screen } from "../../app/Screen";
import { Badge, Banner, Icon, Illustration, Progress } from "../../ui/outpost";
import { ModuleGate } from "../modules/ModuleGate";
import { isRunning, useModule } from "../modules/useModules";
import { QrDialog, useShareOrigin } from "../connect/share";
import { joinPath, useUploads, type Upload } from "./upload";
import "./files.css";
import { useT } from "../../app/i18n";
import { filesMessages } from "./messages";

/** Files: a shared folder on the Pi for everyone on its network. */
export function FilesScreen({ path, file }: { path: string; file?: string }) {
  const t = useT(filesMessages);
  const running = isRunning(useModule("files"));
  const status = useFilesStatus({ query: { enabled: running, refetchInterval: 30_000 } }).data;
  const context = status
    ? [
        t("files", { count: status.files }),
        bytes(status.usedBytes),
        status.freeBytes != null ? t("free", { size: bytes(status.freeBytes) }) : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : undefined;

  return (
    <Screen module="files" title={t("title")} context={running ? context : undefined}>
      <ModuleGate id="files">
        <Folder path={path} file={file} maxUpload={status?.maxUploadBytes ?? null} />
      </ModuleGate>
    </Screen>
  );
}

type Dialog = { kind: "folder" } | { kind: "rename"; entry: FileEntry } | { kind: "qr"; entry: FileEntry } | null;

function Folder({ path, file, maxUpload }: { path: string; file?: string; maxUpload: number | null }) {
  const t = useT(filesMessages);
  const origin = useShareOrigin();
  const qc = useQueryClient();
  const listing = useFilesList({ path: path || undefined }, { query: { refetchInterval: 15_000 } });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: getFilesListQueryKey() });
    void qc.invalidateQueries({ queryKey: getFilesStatusQueryKey() });
  };
  const { uploads, add, overwrite, cancel, clear } = useUploads(refresh);
  const input = useRef<HTMLInputElement>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [dragging, setDragging] = useState(false);

  const change = useMutation({
    mutationFn: async (v: { kind: "folder"; name: string } | { kind: "rename"; entry: FileEntry; name: string }) => {
      if (v.kind === "folder") return filesCreateFolder({ path: joinPath(path, v.name) });
      const parent = v.entry.path.includes("/") ? v.entry.path.slice(0, v.entry.path.lastIndexOf("/")) : "";
      return filesMove({ from: v.entry.path, to: joinPath(parent, v.name) });
    },
    onSuccess: () => {
      setDialog(null);
      refresh();
    },
  });

  const remove = useMutation({
    mutationFn: (e: FileEntry) => filesRemove({ path: e.path }),
    onSuccess: (_, e) => toast(t("deleted", { name: e.name })),
    onSettled: refresh,
  });

  const pick = (files: FileList | null) => {
    if (!files?.length) return;
    const list = [...files];
    const big = maxUpload ? list.filter((f) => f.size > maxUpload) : [];
    if (big.length) toast(t("tooBig", { names: big.map((f) => f.name).join(", "), size: bytes(maxUpload) }));
    add(
      list.filter((f) => !big.includes(f)),
      path,
    );
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    pick(e.dataTransfer.files);
  };

  const confirmDelete = (e: FileEntry) => {
    const what =
      e.kind === "folder"
        ? e.items
          ? t("deleteFolderItems", { name: e.name, count: e.items })
          : t("deleteFolder", { name: e.name })
        : t("deleteFile", { name: e.name });
    if (window.confirm(what)) remove.mutate(e);
  };

  const entries = listing.data?.entries ?? [];
  // the file a link or QR code points at
  const target = file ? entries.find((e) => e.kind === "file" && e.name === file) : undefined;

  return (
    <div
      className={`files vstack${dragging ? " is-dragging" : ""}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={onDrop}
    >
      {target?.url && (
        <Banner
          tone="info"
          title={target.name}
          action={
            <a className="btn btn-primary" href={`${target.url}?download=true`} download={target.name}>
              <Icon name="download" />
              {t("download")}
            </a>
          }
        >
          {t("pointed", { size: bytes(target.size) })}
        </Banner>
      )}
      {file && listing.isSuccess && !target && (
        <Banner tone="info" title={t("notFound")}>
          {t("notFoundBody", { name: file })}
        </Banner>
      )}
      <div className="files-bar">
        <Crumbs path={path} />
        <div className="files-buttons">
          <button type="button" className="btn" onClick={() => setDialog({ kind: "folder" })}>
            <Icon name="plus" />
            {t("folder")}
          </button>
          <button type="button" className="btn btn-primary" onClick={() => input.current?.click()}>
            <Icon name="download" className="i-up" />
            {t("upload")}
          </button>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              pick(e.target.files);
              e.target.value = "";
            }}
          />
        </div>
      </div>

      <Uploads uploads={uploads} onOverwrite={overwrite} onCancel={cancel} onClear={clear} />

      {listing.error && (
        <Banner
          tone={listing.error.status === 404 ? "info" : "crit"}
          title={listing.error.status === 404 ? t("gone") : t("readFailed")}
          action={
            <Link to="/files" className="btn">
              {t("top")}
            </Link>
          }
        >
          {listing.error.message}
        </Banner>
      )}
      {remove.error && (
        <Banner tone="crit" title={t("deleteFailed")}>
          {remove.error.message}
        </Banner>
      )}

      {listing.isSuccess && entries.length === 0 ? (
        <div className="empty">
          {path ? <Icon name="folder" /> : <Illustration name="files" />}
          <p className="empty-title">{path ? t("emptyFolder") : t("nothingShared")}</p>
          <p>{t("emptyBody")}</p>
        </div>
      ) : (
        <ul className="list files-list" aria-busy={listing.isFetching}>
          {entries.map((e) => (
            <li key={e.path} className={e === target ? "is-target" : undefined}>
              <div className="row-actions">
                <EntryLink e={e} />
                <RowActions
                  title={e.name}
                  actions={[
                    !!e.url && { key: "dl", icon: "download", label: t("download"), name: t("downloadName", { name: e.name }), href: `${e.url}?download=true`, download: e.name },
                    e.kind === "file" && {
                      key: "qr",
                      icon: "qr",
                      label: t("qr"),
                      name: t("qrName", { name: e.name }),
                      title: t("qrTitle"),
                      onClick: () => setDialog({ kind: "qr", entry: e }),
                    },
                    { key: "rename", icon: "edit", label: t("rename"), name: t("renameName", { name: e.name }), onClick: () => setDialog({ kind: "rename", entry: e }) },
                    {
                      key: "delete",
                      icon: "trash",
                      label: t("delete"),
                      name: t("deleteName", { name: e.name }),
                      crit: true,
                      disabled: remove.isPending,
                      onClick: () => confirmDelete(e),
                    },
                  ]}
                />
              </div>
            </li>
          ))}
        </ul>
      )}

      {dragging && (
        <div className="files-drop" aria-hidden="true">
          <Icon name="download" className="i-up" />
          <span>{t("dropTo", { where: path ? `“${path.split("/").pop()}”` : t("topFolder") })}</span>
        </div>
      )}

      {dialog?.kind === "folder" && (
        <PromptDialog
          title={t("newFolder")}
          label={t("name")}
          confirm={t("create")}
          maxLength={255}
          busy={change.isPending}
          error={change.error?.message}
          onDone={(name) => (name ? change.mutate({ kind: "folder", name }) : (setDialog(null), change.reset()))}
        />
      )}
      {dialog?.kind === "rename" && (
        <PromptDialog
          title={dialog.entry.kind === "folder" ? t("renameFolder") : t("renameFile")}
          label={t("newName")}
          initial={dialog.entry.name}
          confirm={t("rename")}
          maxLength={255}
          busy={change.isPending}
          error={change.error?.message}
          onDone={(name) =>
            name ? change.mutate({ kind: "rename", entry: dialog.entry, name }) : (setDialog(null), change.reset())
          }
        />
      )}
      {dialog?.kind === "qr" && (
        <QrDialog
          title={dialog.entry.name}
          text={`${origin}/files?${new URLSearchParams({ ...(path ? { path } : {}), file: dialog.entry.name })}`}
          label={t("qrLabel", { name: dialog.entry.name })}
          onClose={() => setDialog(null)}
        >
          {t("qrBody")}
        </QrDialog>
      )}
    </div>
  );
}

/** Top › Photos › 2026, each a link up. */
function Crumbs({ path }: { path: string }) {
  const t = useT(filesMessages);
  const parts = path ? path.split("/") : [];
  return (
    <nav className="files-crumbs" aria-label={t("crumbs")}>
      <Link to="/files" className="btn btn-sm btn-ghost" aria-current={parts.length ? undefined : "page"}>
        <Icon name="folder" />
        {t("shared")}
      </Link>
      {parts.map((p, i) => {
        const to = parts.slice(0, i + 1).join("/");
        const last = i === parts.length - 1;
        return (
          <span key={to} className="files-crumb">
            <Icon name="chevron" />
            <Link to="/files" search={{ path: to }} className="btn btn-sm btn-ghost" aria-current={last ? "page" : undefined}>
              {p}
            </Link>
          </span>
        );
      })}
    </nav>
  );
}

const KIND_MONO: [RegExp, string][] = [
  [/^image\//, "IMG"],
  [/^video\//, "VID"],
  [/^audio\//, "AUD"],
  [/pdf$/, "PDF"],
  [/^text\//, "TXT"],
  [/(zip|tar|gzip|7z|rar)/, "ZIP"],
];

function monogram(e: FileEntry): string {
  const ext = e.name.includes(".") ? e.name.split(".").pop()!.slice(0, 3).toUpperCase() : "";
  return KIND_MONO.find(([re]) => e.mime && re.test(e.mime))?.[1] ?? (ext || "FILE");
}

function EntryLink({ e }: { e: FileEntry }) {
  const t = useT(filesMessages);
  const meta =
    e.kind === "folder"
      ? [e.items == null ? null : t("items", { count: e.items }), ago(e.modified)]
      : [bytes(e.size), ago(e.modified)];
  const body = (
    <>
      <span className="monogram" aria-hidden="true">
        {e.kind === "folder" ? <Icon name="folder" /> : monogram(e)}
      </span>
      <span className="row-main">
        <span className="row-title files-name">{e.name}</span>
        <span className="row-meta">{meta.filter(Boolean).join(" · ")}</span>
      </span>
    </>
  );
  if (e.kind === "folder") {
    return (
      <Link to="/files" search={{ path: e.path }} className="row has-mono">
        {body}
        <Icon name="chevron" />
      </Link>
    );
  }
  return (
    <a href={e.url ?? undefined} target="_blank" rel="noopener" className="row has-mono" title={t("open", { name: e.name })}>
      {body}
    </a>
  );
}

function Uploads({
  uploads,
  onOverwrite,
  onCancel,
  onClear,
}: {
  uploads: Upload[];
  onOverwrite: (u: Upload) => void;
  onCancel: (id: number) => void;
  onClear: () => void;
}) {
  // replacing a file loses the old one like a delete: admins only (core checks)
  const t = useT(filesMessages);
  const { isAdmin } = useMe();
  if (!uploads.length) return null;
  const active = uploads.filter((u) => u.state === "queued" || u.state === "sending").length;
  return (
    <section className="card files-uploads" aria-label={t("uploads")} aria-live="polite">
      <div className="card-head">
        <span className="label">{active ? t("uploading", { count: active }) : t("uploads")}</span>
        {!active && (
          <button type="button" className="btn btn-sm" onClick={onClear}>
            {t("clear")}
          </button>
        )}
      </div>
      <ul className="files-upload-list">
        {uploads.map((u) => (
          <li key={u.id} className="files-upload">
            <div className="files-upload-head">
              <span className="files-name">{u.name}</span>
              <UploadBadge u={u} />
            </div>
            {u.state === "sending" && <Progress ratio={u.size ? u.sent / u.size : 0} />}
            <div className="files-upload-meta body-sm fg2">
              <span>{u.state === "sending" ? t("sentOf", { sent: bytes(u.sent), total: bytes(u.size) }) : bytes(u.size)}</span>
              {u.error && <span>{u.error}</span>}
              <span className="files-upload-actions">
                {u.state === "exists" && isAdmin && (
                  <button type="button" className="btn btn-sm" onClick={() => onOverwrite(u)}>
                    {t("replace")}
                  </button>
                )}
                {(u.state === "queued" || u.state === "sending") && (
                  <button type="button" className="btn btn-sm" onClick={() => onCancel(u.id)}>
                    {t("cancel")}
                  </button>
                )}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function UploadBadge({ u }: { u: Upload }) {
  const t = useT(filesMessages);
  switch (u.state) {
    case "queued":
      return <Badge state="info" className="badge-sm">{t("queued")}</Badge>;
    case "sending":
      return <Badge state="info" className="badge-sm is-busy">{t("uploadingBadge")}</Badge>;
    case "done":
      return <Badge state="ok" className="badge-sm">{t("done")}</Badge>;
    case "exists":
      return <Badge state="cau" className="badge-sm">{t("exists")}</Badge>;
    case "cancelled":
      return <Badge state="off" className="badge-sm">{t("cancelled")}</Badge>;
    default:
      return <Badge state="crit" className="badge-sm">{t("failed")}</Badge>;
  }
}
