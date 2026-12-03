import { useInfoIndex, useSearchFind, type GlobalSearchHit, type GlobalSearchHitKind } from "@outpost/api-client";
import { useNavigate } from "@tanstack/react-router";
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { Icon } from "../ui/outpost";
import { useModules } from "../features/modules/useModules";
import { useMe } from "./auth";
import { commandMessages } from "./commandMessages";
import { formatList, useT } from "./i18n";
import { frameMessages } from "./messages";

/** One place to go: a screen, a part of one, or a documentation page. */
type Target = {
  key: string;
  label: string;
  /** what kind of place, shown as the meta line ("Module", "Info", ...) */
  group: string;
  /** documentation pages are only listed once something is typed */
  doc?: boolean;
  icon: string;
  /** more words to match (a module's description) */
  words: string;
  /** a line under the title (a found record's snippet) */
  detail?: string | null;
  go: { to: string; params?: Record<string, string>; search?: Record<string, unknown> };
};

/** The most rows shown at once: the docs alone have dozens of pages. */
const MAX_ROWS = 50;

const OpenContext = createContext<(() => void) | null>(null);

/** Opens the menu (for a button). */
export function useOpenCommandMenu(): () => void {
  return useContext(OpenContext) ?? (() => {});
}

/** ⌘K / Ctrl+K on a Mac / elsewhere: the label for buttons and hints. */
export const SHORTCUT = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl+K";

/**
 * The go-to menu: ⌘K (Ctrl+K) anywhere, or the search button in the
 * header, opens a search over every screen the account may open, the
 * documentation pages and, through core's overall search (domain search),
 * places, books, files, board posts, supplies, missions and notes. Arrow
 * keys pick, Enter goes, Escape closes.
 */
export function CommandMenuProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const openMenu = useCallback(() => setOpen(true), []);
  return (
    <OpenContext.Provider value={openMenu}>
      {children}
      {open && <CommandMenu onClose={() => setOpen(false)} />}
    </OpenContext.Provider>
  );
}

/** The header button: opens the menu, for touch screens and the mouse. */
export function CommandMenuButton() {
  const t = useT(commandMessages);
  const open = useOpenCommandMenu();
  const label = t("goTo", { shortcut: SHORTCUT });
  return (
    <button type="button" className="btn btn-icon" aria-label={label} title={label} onClick={open}>
      <Icon name="search" />
    </button>
  );
}

function useTargets(): Target[] {
  const t = useT(commandMessages);
  const home = useT(frameMessages)("home");
  const { data } = useModules();
  const { isAdmin } = useMe();
  const docs = useInfoIndex({ query: { staleTime: 5 * 60_000 } });
  return useMemo(() => {
    const out: Target[] = [
      { key: "home", label: home, group: t("screen"), icon: "hub", words: `${t("homeWords")} hub start modules`, go: { to: "/" } },
    ];
    const installed = (data?.modules ?? []).filter((m) => m.installed && (isAdmin || !m.adminOnly));
    for (const m of installed) {
      out.push({ key: m.id, label: m.label, group: m.nav === "system" ? t("system") : t("module"), icon: m.icon, words: m.description, go: { to: m.path } });
    }
    if (installed.some((m) => m.id === "library")) {
      out.push({ key: "library-catalog", label: t("libraryCatalog"), group: t("library"), icon: "download", words: `${t("catalogWords")} books download add zim`, go: { to: "/library/catalog" } });
    }
    if (installed.some((m) => m.id === "info")) {
      for (const e of docs.data?.entries ?? []) {
        if (!e.slug) continue; // the start page is the Info module itself
        out.push({ key: `info:${e.slug}`, label: e.title, group: t("info"), doc: true, icon: "manual", words: e.slug.replace(/[/-]/g, " "), go: { to: "/info/$", params: { _splat: e.slug } } });
      }
    }
    return out;
  }, [data, isAdmin, docs.data, t, home]);
}

/** Every word of the query must appear; a title that starts with it ranks first. */
function search(targets: Target[], query: string): Target[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const first = words[0];
  if (first === undefined) return targets.filter((t) => !t.doc);
  const scored: { t: Target; score: number }[] = [];
  targets.forEach((t, i) => {
    const label = t.label.toLowerCase();
    const hay = `${label} ${t.group.toLowerCase()} ${t.words.toLowerCase()}`;
    if (!words.every((w) => hay.includes(w))) return;
    const score = (label.startsWith(first) ? 0 : label.includes(first) ? 1 : 2) * 10_000 + (t.doc ? 1000 : 0) + i;
    scored.push({ t, score });
  });
  return scored.sort((a, b) => a.score - b.score).map((s) => s.t);
}

/** VALUE once it has stayed the same for MS (no request per key). */
function useDebounced<T>(value: T, ms: number): T {
  const [out, setOut] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setOut(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return out;
}

/** Records of the overall search (domain search): kind -> label, icon, where it opens. */
type KindKey = "place" | "book" | "file" | "folder" | "post" | "supply" | "mission" | "note";
const KINDS: Record<GlobalSearchHitKind, { label: KindKey; icon: string; go: (id: string) => Target["go"] }> = {
  place: { label: "place", icon: "map", go: (id) => ({ to: "/maps", search: { place: id } }) },
  book: { label: "book", icon: "library", go: (id) => ({ to: "/library/read", search: { url: id } }) },
  file: {
    label: "file",
    icon: "folder",
    go: (id) => {
      const cut = id.lastIndexOf("/");
      return { to: "/files", search: { ...(cut > 0 ? { path: id.slice(0, cut) } : {}), file: id.slice(cut + 1) } };
    },
  },
  folder: { label: "folder", icon: "folder", go: (id) => ({ to: "/files", search: { path: id } }) },
  post: { label: "post", icon: "board", go: (id) => ({ to: "/board", search: { post: Number(id) } }) },
  supply: { label: "supply", icon: "crate", go: (id) => ({ to: "/supplies", search: { item: Number(id) } }) },
  mission: { label: "mission", icon: "waypoint", go: (id) => ({ to: "/missions", search: { id } }) },
  note: { label: "note", icon: "edit", go: (id) => ({ to: "/notes", search: { id } }) },
};

function hitTarget(h: GlobalSearchHit, t: (k: KindKey) => string): Target {
  const k = KINDS[h.kind];
  return { key: `${h.kind}:${h.id}`, label: h.title, group: t(k.label), icon: k.icon, words: "", detail: h.detail, go: k.go(h.id) };
}

/** Screens shown above the records once something is typed. */
const MAX_SCREENS = 8;

function CommandMenu({ onClose }: { onClose: () => void }) {
  const t = useT(commandMessages);
  const ref = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const targets = useTargets();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const id = useId();

  // the records: core searches places, books, files, posts, supplies,
  // missions and notes once the query has 2 letters and typing pauses
  const q = useDebounced(query.trim(), 200);
  const searching = q.length >= 2;
  const found = useSearchFind({ q }, { query: { enabled: searching, staleTime: 10_000, placeholderData: (prev) => prev } });
  const pending = searching && (q !== query.trim() || found.isFetching);

  const screens = useMemo(() => {
    const all = search(targets, query);
    return query.trim() ? all.slice(0, MAX_SCREENS) : all.slice(0, MAX_ROWS);
  }, [targets, query]);
  const records = useMemo(
    () => (searching && query.trim().length >= 2 ? (found.data?.hits ?? []).map((h) => hitTarget(h, t)) : []),
    [searching, query, found.data, t],
  );
  const shown = useMemo(() => [...screens, ...records], [screens, records]);
  const current = Math.min(active, Math.max(shown.length - 1, 0));

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${current}"]`)?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const go = (target: Target | undefined) => {
    if (!target) return;
    onClose();
    void navigate(target.go as never);
  };

  const onKeyDown = (e: ReactKeyboardEvent) => {
    const n = shown.length;
    if (e.key === "ArrowDown" && n) setActive((current + 1) % n);
    else if (e.key === "ArrowUp" && n) setActive((current - 1 + n) % n);
    else if (e.key === "Enter") go(shown[current]);
    else return;
    e.preventDefault();
  };

  const optionId = (i: number) => `${id}-opt-${i}`;
  const row = (r: Target, i: number) => (
    <li
      key={r.key}
      id={optionId(i)}
      data-index={i}
      role="option"
      aria-selected={i === current}
      className="row"
      onMouseMove={() => i !== current && setActive(i)}
      onClick={() => go(r)}
    >
      <Icon name={r.icon} />
      <span className="row-main">
        <span className="row-title">{r.label}</span>
        <span className="row-meta">{r.group}</span>
        {r.detail && <span className="cmdk-detail">{r.detail}</span>}
      </span>
      <Icon name="chevron" />
    </li>
  );

  const skipped = searching ? (found.data?.skipped ?? []) : [];
  const typed = query.trim();
  return (
    <dialog
      ref={ref}
      className="dialog dialog-scroll cmdk"
      aria-label={t("goToTitle")}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="cmdk-head">
        <div className="search">
          <Icon name="search" />
          <input
            className="input"
            type="text"
            autoFocus
            autoComplete="off"
            spellCheck={false}
            placeholder={t("placeholder")}
            role="combobox"
            aria-expanded="true"
            aria-controls={`${id}-list`}
            aria-activedescendant={shown.length ? optionId(current) : undefined}
            aria-autocomplete="list"
            aria-busy={pending || undefined}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
          />
        </div>
        <button type="button" className="btn btn-icon" aria-label={t("close")} onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      <div className="dialog-body cmdk-body">
        <div className="cmdk-list" id={`${id}-list`} role="listbox" aria-label={t("results")} ref={list}>
          {screens.length > 0 && (
            <ul role="group" aria-labelledby={`${id}-screens`}>
              <li role="presentation" className="cmdk-group" id={`${id}-screens`}>
                {t("screens")}
              </li>
              {screens.map((r, i) => row(r, i))}
            </ul>
          )}
          {records.length > 0 && (
            <ul role="group" aria-labelledby={`${id}-found`}>
              <li role="presentation" className="cmdk-group" id={`${id}-found`}>
                {t("found")}
              </li>
              {records.map((r, i) => row(r, screens.length + i))}
            </ul>
          )}
        </div>
        <div className="cmdk-status" role="status">
          {typed.length === 1
            ? t("oneMore")
            : pending && !records.length
              ? t("searching")
              : found.isError && searching
                ? t("failed", { error: found.error.message })
                : typed && !shown.length && !pending
                  ? t("nothing", { query: typed })
                  : null}
          {skipped.length > 0 && !pending && <span>{t("skipped", { what: formatList(skipped) })}</span>}
        </div>
      </div>
      <div className="cmdk-foot" aria-hidden="true">
        <span>
          <kbd>↑</kbd> <kbd>↓</kbd> {t("pick")}
        </span>
        <span>
          <kbd>Enter</kbd> {t("go")}
        </span>
        <span>
          <kbd>Esc</kbd> {t("close")}
        </span>
        <span>
          <kbd>{SHORTCUT}</kbd> {t("anywhere")}
        </span>
      </div>
    </dialog>
  );
}
