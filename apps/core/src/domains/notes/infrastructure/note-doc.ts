/**
 * A note's body is a Tiptap / ProseMirror JSON document, never HTML: it is
 * rendered by the editor's schema, so no markup from a request (or another
 * Outpost) ever reaches the page. Still, everything is checked here and
 * reduced to what the editor knows (Tiptap's StarterKit): unknown nodes,
 * marks and attributes are dropped, links must be http(s) or mailto.
 * Plus checklists (Tiptap's TaskList / TaskItem, `checked` true or false).
 */
export type DocNode = { type: string; content?: DocNode[]; text?: string; marks?: { type: string; attrs?: Record<string, unknown> }[]; attrs?: Record<string, unknown> };

const BLOCKS = new Set(['paragraph', 'heading', 'bulletList', 'orderedList', 'listItem', 'taskList', 'taskItem', 'blockquote', 'codeBlock', 'hardBreak', 'horizontalRule', 'text']);
const MARKS = new Set(['bold', 'italic', 'strike', 'code', 'underline', 'link']);
export const MAX_DOC_BYTES = 200_000;
const MAX_DEPTH = 40;

export const emptyDoc = (): DocNode => ({ type: 'doc', content: [{ type: 'paragraph' }] });

function cleanAttrs(type: string, attrs: unknown): Record<string, unknown> | undefined {
  const a = (attrs ?? {}) as Record<string, unknown>;
  if (type === 'heading') {
    const level = Number(a.level);
    return { level: Number.isInteger(level) && level >= 1 && level <= 6 ? level : 1 };
  }
  if (type === 'orderedList') {
    const start = Number(a.start);
    return { start: Number.isInteger(start) && start >= 0 && start <= 100_000 ? start : 1 };
  }
  if (type === 'taskItem') return { checked: a.checked === true };
  if (type === 'codeBlock') {
    return typeof a.language === 'string' && /^[a-z0-9+#-]{1,32}$/i.test(a.language) ? { language: a.language } : undefined;
  }
  return undefined;
}

function cleanMarks(marks: unknown): DocNode['marks'] {
  if (!Array.isArray(marks)) return undefined;
  const out: NonNullable<DocNode['marks']> = [];
  for (const m of marks.slice(0, 10)) {
    const type = (m as { type?: unknown })?.type;
    if (typeof type !== 'string' || !MARKS.has(type)) continue;
    if (type === 'link') {
      const href = (m as { attrs?: { href?: unknown } }).attrs?.href;
      if (typeof href !== 'string' || href.length > 2000 || !/^(https?:\/\/|mailto:)/i.test(href)) continue;
      out.push({ type, attrs: { href } });
    } else {
      out.push({ type });
    }
  }
  return out.length ? out : undefined;
}

function cleanNode(raw: unknown, depth: number): DocNode | null {
  const n = raw as Partial<DocNode> | null;
  if (!n || typeof n !== 'object' || typeof n.type !== 'string' || !BLOCKS.has(n.type) || depth > MAX_DEPTH) return null;
  if (n.type === 'text') {
    if (typeof n.text !== 'string' || !n.text) return null;
    const node: DocNode = { type: 'text', text: n.text };
    const marks = cleanMarks(n.marks);
    if (marks) node.marks = marks;
    return node;
  }
  const node: DocNode = { type: n.type };
  const attrs = cleanAttrs(n.type, n.attrs);
  if (attrs) node.attrs = attrs;
  if (Array.isArray(n.content) && n.type !== 'hardBreak' && n.type !== 'horizontalRule') {
    const content = n.content.map((c) => cleanNode(c, depth + 1)).filter((c): c is DocNode => !!c);
    if (content.length) node.content = content;
  }
  return node;
}

/** The document reduced to what the editor knows; null when it isn't one or is too big. */
export function cleanDoc(raw: unknown): DocNode | null {
  const d = raw as Partial<DocNode> | null;
  if (!d || typeof d !== 'object' || d.type !== 'doc') return null;
  let size: number;
  try {
    size = JSON.stringify(d).length;
  } catch {
    return null;
  }
  if (size > MAX_DOC_BYTES) return null;
  const content = (Array.isArray(d.content) ? d.content : []).map((c) => cleanNode(c, 1)).filter((c): c is DocNode => !!c);
  return { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] };
}

/** The document's plain text (search, excerpts). */
export function docText(doc: DocNode): string {
  const parts: string[] = [];
  const walk = (n: DocNode) => {
    if (n.type === 'text' && n.text) parts.push(n.text);
    if (n.type === 'hardBreak') parts.push(' ');
    for (const c of n.content ?? []) walk(c);
    if (n.type !== 'text' && n.type !== 'doc') parts.push(' ');
  };
  walk(doc);
  return parts.join('').replace(/\s+/g, ' ').trim();
}
