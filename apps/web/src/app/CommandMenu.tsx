import { useInfoIndex, useSearchFind, type GlobalSearchHit, type GlobalSearchHitKind } from "@outpost/api-client";
import { useNavigate } from "@tanstack/react-router";
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { Icon } from "../ui/outpost";
import { useModules } from "../features/modules/useModules";
import { useMe } from "./auth";

/** One place to go: a screen, a part of one, or a documentation page. */
type Target = {
  key: string;
  label: string;
  /** what kind of place, shown as the meta line ("Module", "Info", ...) */
  group: string;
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
  const open = useOpenCommandMenu();
  return (
    <button type="button" className="btn btn-icon" aria-label={`Go to (${SHORTCUT})`} title={`Go to (${SHORTCUT})`} onClick={open}>
      <Icon name="search" />
    </button>
  );
}

function useTargets(): Target[] {
  const { data } = useModules();
  const { isAdmin } = useMe();
  const docs = useInfoIndex({ query: { staleTime: 5 * 60_000 } });
  return useMemo(() => {
    const out: Target[] = [
      { key: "home", label: "Home", group: "Screen", icon: "hub", words: "hub start modules", go: { to: "/" } },
    ];
    const installed = (data?.modules ?? []).filter((m) => m.installed && (isAdmin || !m.adminOnly));
    for (const m of installed) {
      out.push({ key: m.id, label: m.label, group: m.nav === "system" ? "System" : "Module", icon: m.icon, words: m.description, go: { to: m.path } });
    }
    if (installed.some((m) => m.id === "library")) {
      out.push({ key: "library-catalog", label: "Library catalog", group: "Library", icon: "download", words: "books download add zim", go: { to: "/library/catalog" } });
    }
    if (installed.some((m) => m.id === "info")) {
      for (const e of docs.data?.entries ?? []) {
        if (!e.slug) continue; // the start page is the Info module itself
        out.push({ key: `info:${e.slug}`, label: e.title, group: "Info", icon: "manual", words: e.slug.replace(/[/-]/g, " "), go: { to: "/info/$", params: { _splat: e.slug } } });
      }
    }
    return out;
  }, [data, isAdmin, docs.data]);
}

/** Every word of the query must appear; a title that starts with it ranks first. */
function search(targets: Target[], query: string): Target[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const first = words[0];
  if (first === undefined) return targets.filter((t) => t.group !== "Info");
  const scored: { t: Target; score: number }[] = [];
  targets.forEach((t, i) => {
    const label = t.label.toLowerCase();
    const hay = `${label} ${t.group.toLowerCase()} ${t.words.toLowerCase()}`;
    if (!words.every((w) => hay.includes(w))) return;
    const score = (label.startsWith(first) ? 0 : label.includes(first) ? 1 : 2) * 10_000 + (t.group === "Info" ? 1000 : 0) + i;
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
const KINDS: Record<GlobalSearchHitKind, { label: string; icon: string; go: (id: string) => Target["go"] }> = {
  place: { label: "Place", icon: "map", go: (id) => ({ to: "/maps", search: { place: id } }) },
  book: { label: "Book", icon: "library", go: (id) => ({ to: "/library/read", search: { url: id } }) },
  file: {
    label: "File",
    icon: "folder",
    go: (id) => {
      const cut = id.lastIndexOf("/");
      return { to: "/files", search: { ...(cut > 0 ? { path: id.slice(0, cut) } : {}), file: id.slice(cut + 1) } };
    },
  },
  folder: { label: "Folder", icon: "folder", go: (id) => ({ to: "/files", search: { path: id } }) },
  post: { label: "Board", icon: "board", go: (id) => ({ to: "/board", search: { post: Number(id) } }) },
  supply: { label: "Supplies", icon: "crate", go: (id) => ({ to: "/supplies", search: { item: Number(id) } }) },
  mission: { label: "Mission", icon: "waypoint", go: (id) => ({ to: "/missions", search: { id } }) },
  note: { label: "Note", icon: "edit", go: (id) => ({ to: "/notes", search: { id } }) },
};

function hitTarget(h: GlobalSearchHit): Target {
  const k = KINDS[h.kind];
  return { key: `${h.kind}:${h.id}`, label: h.title, group: k.label, icon: k.icon, words: "", detail: h.detail, go: k.go(h.id) };
}

/** Screens shown above the records once something is typed. */
const MAX_SCREENS = 8;

function CommandMenu({ onClose }: { onClose: () => void }) {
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
    () => (searching && query.trim().length >= 2 ? (found.data?.hits ?? []).map(hitTarget) : []),
    [searching, query, found.data],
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

  const go = (t: Target | undefined) => {
    if (!t) return;
    onClose();
    void navigate(t.go as never);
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
  const row = (t: Target, i: number) => (
    <li
      key={t.key}
      id={optionId(i)}
      data-index={i}
      role="option"
      aria-selected={i === current}
      className="row"
      onMouseMove={() => i !== current && setActive(i)}
      onClick={() => go(t)}
    >
      <Icon name={t.icon} />
      <span className="row-main">
        <span className="row-title">{t.label}</span>
        <span className="row-meta">{t.group}</span>
        {t.detail && <span className="cmdk-detail">{t.detail}</span>}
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
      aria-label="Go to"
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
            placeholder="Search screens, places, notes, files…"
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
        <button type="button" className="btn btn-icon" aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      <div className="dialog-body cmdk-body">
        <div className="cmdk-list" id={`${id}-list`} role="listbox" aria-label="Results" ref={list}>
          {screens.length > 0 && (
            <ul role="group" aria-labelledby={`${id}-screens`}>
              <li role="presentation" className="cmdk-group" id={`${id}-screens`}>
                Screens
              </li>
              {screens.map((t, i) => row(t, i))}
            </ul>
          )}
          {records.length > 0 && (
            <ul role="group" aria-labelledby={`${id}-found`}>
              <li role="presentation" className="cmdk-group" id={`${id}-found`}>
                Found
              </li>
              {records.map((t, i) => row(t, screens.length + i))}
            </ul>
          )}
        </div>
        <div className="cmdk-status" role="status">
          {typed.length === 1
            ? "Type one more letter to search places, books, files, posts, supplies, missions and notes."
            : pending && !records.length
              ? "Searching…"
              : found.isError && searching
                ? `Search failed: ${found.error.message}`
                : typed && !shown.length && !pending
                  ? `Nothing matches “${typed}”.`
                  : null}
          {skipped.length > 0 && !pending && <span>{skipped.join(" and ")} not searched: switched off or not answering.</span>}
        </div>
      </div>
      <div className="cmdk-foot" aria-hidden="true">
        <span>
          <kbd>↑</kbd> <kbd>↓</kbd> pick
        </span>
        <span>
          <kbd>Enter</kbd> go
        </span>
        <span>
          <kbd>Esc</kbd> close
        </span>
        <span>
          <kbd>{SHORTCUT}</kbd> anywhere
        </span>
      </div>
    </dialog>
  );
}
