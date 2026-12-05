// The project's documentation (docs/) as a page of the landing site
// (docs.html), rendered at build time: the same Markdown files the app's
// Info module shows, in the same order (apps/core/src/domains/info/
// infrastructure/docs.reader.ts), as plain HTML that reads fine without
// JavaScript. src/docs.ts then shows one page at a time.
//
// Every page is a <section id="<slug>">, its headings get the ids
// "<slug>--<heading>", and links between the docs point there; files of
// the project outside docs/ link to the repository on GitHub.
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Marked, type Tokens } from "marked";
import type { Plugin } from "vite";

const DOCS_DIR = resolve(import.meta.dirname, "../../docs");
const REPO_URL = "https://github.com/faebeee/offline-pi";
const README = "README.md";

export interface DocPage {
  /** "installation/install"; the docs' own README is "start" */
  id: string;
  title: string;
  depth: number;
  /** path below docs/, e.g. "02-installation/01-install.md" */
  file: string;
  markdown: string;
}

/** "02-installation" -> "installation", "01-install.md" -> "install" */
const plain = (name: string) => name.replace(/\.md$/i, "").replace(/^\d+[-_]/, "");

/** "# Install `foo` [bar](x)" -> "Install foo bar" */
function plainText(markdown: string): string {
  return markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*_~]/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** GitHub's heading anchors: "## Storage and SSD" -> "storage-and-ssd" (as the Info module). */
function headingId(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s/g, "-");
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Every Markdown file of docs/ in reading order: a folder's README first, then its files and folders by name. */
export function readDocs(root = DOCS_DIR): DocPage[] {
  const walk = (rel: string, depth: number): DocPage[] => {
    const entries = readdirSync(join(root, rel), { withFileTypes: true })
      .filter((e) => !e.name.startsWith("."))
      .filter((e) => e.isDirectory() || /\.md$/i.test(e.name))
      .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
    const out: DocPage[] = [];
    const readme = entries.find((e) => e.isFile() && e.name === README);
    if (readme) out.push(read(rel, README, depth));
    for (const e of entries) {
      if (e === readme) continue;
      if (e.isDirectory()) out.push(...walk(rel ? `${rel}/${e.name}` : e.name, depth + 1));
      else out.push(read(rel, e.name, depth + 1));
    }
    return out;
  };
  const read = (rel: string, name: string, depth: number): DocPage => {
    const file = rel ? `${rel}/${name}` : name;
    const markdown = readFileSync(join(root, file), "utf8");
    const parts = rel ? rel.split("/").map(plain) : [];
    if (name !== README) parts.push(plain(name));
    const fallback = plain(name === README ? (rel.split("/").pop() ?? "Documentation") : name).replace(/-/g, " ");
    const m = /^#\s+(.+?)\s*#*\s*$/m.exec(markdown);
    return { id: parts.join("/") || "start", title: m?.[1] ? plainText(m[1]) : fallback || "Documentation", depth, file, markdown };
  };
  return walk("", 0);
}

/** Where a link in docs/<file> points (as resolveLink in the Info module). */
function linkTarget(href: string, file: string, pages: DocPage[]): { href: string; external: boolean } {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return { href, external: true };
  const page = pages.find((p) => p.file === file)!;
  if (href.startsWith("#")) return { href: `#${page.id}--${href.slice(1)}`, external: false };
  const url = new URL(href, `http://docs/${file}`);
  const path = decodeURIComponent(url.pathname).replace(/^\//, "");
  const hash = url.hash ? url.hash.slice(1) : "";
  const asFile = path === "" || path.endsWith("/") ? `${path}${README}` : path;
  const hit = pages.find((p) => p.file === asFile) ?? pages.find((p) => p.file === `${asFile}/${README}`);
  if (hit) return { href: hash ? `#${hit.id}--${hash}` : `#${hit.id}`, external: false };
  // a file of the project outside docs/ (e.g. ../AGENTS.md): on GitHub
  const outside = new URL(href, `http://repo/docs/${file}`).pathname.replace(/^\//, "");
  return { href: `${REPO_URL}/blob/main/${outside}`, external: true };
}

/** One page's Markdown as HTML: ids per page, links resolved, no raw HTML. */
function renderPage(page: DocPage, pages: DocPage[]): string {
  const seen = new Map<string, number>();
  const marked = new Marked({ gfm: true });
  marked.use({
    renderer: {
      heading(this: { parser: { parseInline(t: Tokens.Generic[]): string } }, { tokens, depth, text }: Tokens.Heading) {
        let id = headingId(plainText(text));
        const n = seen.get(id) ?? 0;
        seen.set(id, n + 1);
        if (n > 0) id += `-${n}`;
        return `<h${depth} id="${escapeHtml(`${page.id}--${id}`)}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
      },
      link(this: { parser: { parseInline(t: Tokens.Generic[]): string } }, { href, title, tokens }: Tokens.Link) {
        const t = linkTarget(href, page.file, pages);
        const extra = t.external ? ' target="_blank" rel="noreferrer noopener"' : "";
        const tip = title ? ` title="${escapeHtml(title)}"` : "";
        return `<a href="${escapeHtml(t.href)}"${tip}${extra}>${this.parser.parseInline(tokens)}</a>`;
      },
      // the docs have no raw HTML (docs/06-development/09-documentation.md);
      // anything that looks like it (<pi>) is shown as text
      html({ text }: Tokens.HTML | Tokens.Tag) {
        return escapeHtml(text);
      },
      // no images yet: their text, as the Info module shows them
      image({ text }: Tokens.Image) {
        return `<span class="doc-file">${escapeHtml(text || "image")}</span>`;
      },
    },
  });
  return (marked.parse(page.markdown, { async: false }) as string)
    .replace(/<table>/g, '<div class="table-wrap"><table class="table">')
    .replace(/<\/table>/g, "</table></div>");
}

/** The navigation and every page, for docs.html's two placeholders. */
export function renderDocs(root = DOCS_DIR): { nav: string; content: string } {
  const pages = readDocs(root);
  const nav = pages
    .map((p) => `<li class="lp-docs-depth-${p.depth}"><a href="#${escapeHtml(p.id)}">${escapeHtml(p.title)}</a></li>`)
    .join("\n");
  const content = pages
    .map(
      (p) =>
        `<section class="lp-doc-page doc" id="${escapeHtml(p.id)}" data-title="${escapeHtml(p.title)}">\n${renderPage(p, pages)}` +
        `<p class="lp-doc-source"><a href="${REPO_URL}/blob/main/docs/${escapeHtml(p.file)}" target="_blank" rel="noreferrer noopener">docs/${escapeHtml(p.file)}</a></p>\n</section>`,
    )
    .join("\n");
  return { nav: `<ul>\n${nav}\n</ul>`, content };
}

/** Fills docs.html's <!-- outpost:docs-nav --> and <!-- outpost:docs-content -->; reloads in dev when docs/ changes. */
export function docsPlugin(): Plugin {
  return {
    name: "outpost-docs",
    transformIndexHtml: {
      order: "pre",
      handler(html, ctx) {
        if (!ctx.filename.endsWith("docs.html")) return html;
        const { nav, content } = renderDocs();
        return html.replace("<!-- outpost:docs-nav -->", nav).replace("<!-- outpost:docs-content -->", content);
      },
    },
    configureServer(server) {
      server.watcher.add(DOCS_DIR);
      server.watcher.on("change", (path) => {
        if (path.startsWith(DOCS_DIR)) server.ws.send({ type: "full-reload" });
      });
    },
  };
}
