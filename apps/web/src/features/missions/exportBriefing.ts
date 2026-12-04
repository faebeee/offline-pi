import { filesCreateFolder, type Mission } from "@outpost/api-client";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { rawUrl } from "../files/upload";
import { getLocale, translate } from "../../app/i18n";
import { titleOf, type Draft } from "./lib";
import { missionsMessages } from "./messages";
import type { MapShots } from "./mapShots";
import { BriefingSheet, type LinkedNote } from "./PrintBriefing";

/** The Files folder briefings are saved in. */
export const BRIEFING_FOLDER = "Missions";

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** "Supply run / Thun" -> "Supply run - Thun" (a valid Files name) */
function fileTitle(title: string): string {
  return title.replace(/[/\\\0-\x1f]/g, "-").replace(/^\.+/, "").replace(/\s+/g, " ").trim().slice(0, 80) || translate(missionsMessages)("mission");
}

/**
 * The app's own styles, for the standalone file: every rule of the page's
 * stylesheets except web fonts (their URLs would not resolve outside the
 * Pi; system fonts take over).
 */
function pageCss(): string {
  const out: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // not readable (another origin): there are none, but be safe
    }
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSFontFaceRule) continue;
      out.push(rule.cssText);
    }
  }
  return out.join("\n");
}

/** The sheet shown on screen in the file (in the app it only exists while printing). */
const SCREEN_CSS = `
body { margin: 0; background: #e5e5e5; }
.mission-print { display: flex !important; flex-direction: column; gap: 16px; box-sizing: border-box;
  max-width: 210mm; margin: 16px auto; padding: 15mm; background: var(--s1); color: var(--fg);
  font: 400 11pt/1.4 var(--font-body); box-shadow: 0 1px 4px rgba(0, 0, 0, 0.2); }
@media print { body { background: none; } .mission-print { margin: 0; padding: 0; max-width: none; box-shadow: none; } }
`;

/**
 * The briefing as one self-contained HTML page: the same sheet as the
 * printout (map images embedded as data URLs, styles inline, no scripts),
 * so it opens and prints in any browser, without the Pi or the internet.
 */
export function briefingHtml(sheet: { mission: Mission; draft: Draft; shots: MapShots | null; shotsError: string | null; notes: LinkedNote[] }): string {
  const body = renderToStaticMarkup(createElement(BriefingSheet, sheet));
  const title = translate(missionsMessages)("sheetFile", { title: titleOf(sheet.draft) });
  return `<!doctype html>
<html lang="${getLocale()}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Outpost">
<title>${escapeHtml(title)}</title>
<style>${pageCss()}</style>
<style>${SCREEN_CSS}</style>
</head>
<body class="mission-printing">
${body}
</body>
</html>
`;
}

/**
 * Saves the briefing into Files (Missions/<title> briefing <date>.html) and
 * returns its path. Raw bytes like the Files screen's uploads (PUT
 * /api/files/raw/..., the CSRF header); never overwrites: the time is in
 * the name.
 */
export async function saveBriefingToFiles(html: string, title: string): Promise<string> {
  try {
    await filesCreateFolder({ path: BRIEFING_FOLDER });
  } catch {
    // there already (409), or the upload below says what is wrong
  }
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}${pad(d.getMinutes())}`;
  const path = `${BRIEFING_FOLDER}/${fileTitle(title)} briefing ${stamp}.html`;
  const res = await fetch(rawUrl(path), {
    method: "PUT",
    headers: { "X-Pi-Monitor": "1", "Content-Type": "application/octet-stream" },
    body: new Blob([html], { type: "text/html" }),
  });
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const b = (await res.json()) as { message?: unknown; detail?: unknown };
      const m = b.detail ?? b.message;
      if (typeof m === "string") message = m;
    } catch {
      // not JSON
    }
    throw new Error(message);
  }
  return path;
}
