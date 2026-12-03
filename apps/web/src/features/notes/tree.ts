import type { NoteSummary } from "@outpost/api-client";
import { translate } from "../../app/i18n";
import { notesMessages } from "./messages";

/** One note in the tree with the notes inside it. */
export type TreeNode = { note: NoteSummary; children: TreeNode[]; depth: number };

/** What core stores for an empty title. */
export const UNTITLED = "Untitled";

/** "Untitled" in the UI's language. */
export const untitled = () => translate(notesMessages)("untitled");

/** The title to show: core stores an empty title as "Untitled". */
export const titleOf = (n: { title: string }) => {
  const t = n.title.trim();
  return !t || t === UNTITLED ? untitled() : t;
};

/**
 * The flat list as a tree. A parentId that is not in the list counts as top
 * level (its parent was deleted, or not shared). The list's order (by title)
 * is kept within each level. A cycle can't come from core, but is broken
 * anyway: a note is placed once.
 */
export function buildTree(notes: NoteSummary[]): TreeNode[] {
  const ids = new Set(notes.map((n) => n.id));
  const kids = new Map<string | null, NoteSummary[]>();
  for (const n of notes) {
    const parent = n.parentId && ids.has(n.parentId) && n.parentId !== n.id ? n.parentId : null;
    const list = kids.get(parent);
    if (list) list.push(n);
    else kids.set(parent, [n]);
  }
  const placed = new Set<string>();
  const build = (parent: string | null, depth: number): TreeNode[] =>
    (kids.get(parent) ?? [])
      .filter((n) => !placed.has(n.id) && (placed.add(n.id), true))
      .map((note) => ({ note, depth, children: build(note.id, depth + 1) }));
  const roots = build(null, 0);
  // notes caught in a cycle (never reached from the top): show them at the top
  for (const n of notes) {
    if (!placed.has(n.id)) {
      placed.add(n.id);
      roots.push({ note: n, depth: 0, children: build(n.id, 1) });
    }
  }
  return roots;
}

/** Ids of every note inside `id` (not `id` itself). */
export function descendants(notes: NoteSummary[], id: string): Set<string> {
  const out = new Set<string>();
  const queue = [id];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const n of notes) {
      if (n.parentId === cur && n.id !== id && !out.has(n.id)) {
        out.add(n.id);
        queue.push(n.id);
      }
    }
  }
  return out;
}

/** Ids of the notes `id` is inside, nearest first. */
export function ancestors(notes: NoteSummary[], id: string): string[] {
  const byId = new Map(notes.map((n) => [n.id, n]));
  const out: string[] = [];
  let cur = byId.get(id)?.parentId ?? null;
  while (cur && byId.has(cur) && !out.includes(cur) && cur !== id) {
    out.push(cur);
    cur = byId.get(cur)!.parentId;
  }
  return out;
}

/** Notes matching the filter (title or excerpt) plus their ancestors; null: no filter. */
export function filterIds(notes: NoteSummary[], query: string): Set<string> | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const out = new Set<string>();
  for (const n of notes) {
    if (n.title.toLowerCase().includes(q) || n.excerpt.toLowerCase().includes(q)) {
      out.add(n.id);
      for (const a of ancestors(notes, n.id)) out.add(a);
    }
  }
  return out;
}

/** The tree in display order, flattened (for the Move dialog). */
export function flatten(tree: TreeNode[]): TreeNode[] {
  const out: TreeNode[] = [];
  const walk = (nodes: TreeNode[]) => {
    for (const n of nodes) {
      out.push(n);
      walk(n.children);
    }
  };
  walk(tree);
  return out;
}

const EXPANDED_KEY = "outpost-notes-expanded";

/** Expanded notes, remembered per browser. */
export function loadExpanded(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(EXPANDED_KEY) ?? "[]") as unknown;
    return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function saveExpanded(ids: Set<string>) {
  try {
    localStorage.setItem(EXPANDED_KEY, JSON.stringify([...ids]));
  } catch {
    // private window or storage blocked: not remembered, still works
  }
}
