# OUTPOST Design System

Frontend guide for the Outpost suite: offline-first apps for disasters, emergencies and off-grid use (offline maps, Kiwix library, shared files, notice board, supplies, and future modules).

**Audience:** coding agents and developers building any Outpost app UI. Follow this file exactly. If something is not covered here, extend it in the same spirit and note the addition at the end of this file.

---

## 1. Non-negotiable rules

1. **Offline is the default.** No runtime requests to CDNs, Google Fonts, analytics, icon services or external APIs. Every font, icon, script and style ships inside the app.
2. **Use tokens only.** Never hard-code a hex color, font or spacing value in a component. Reference the CSS custom properties in section 3.
3. **Every theme must work.** Every screen is tested in `.t-dark` (default), `.t-light`, the neon themes (1.0) and the field themes (1.3).
4. **Never rely on color alone.** Every status = color + icon shape + written label.
5. **Touch targets are at least 44 x 44 px.** The main action on a screen is 56 px tall.
6. **One primary (amber) action per view.** Amber is reserved for the main action, the user's own position, the active nav item and focus rings.
7. **Motion and art serve the signal.** Motion follows state or a screen change (boot-in, a live LED, a pressed control); continuous loops only in illustrations and live indicators. Glow (`--glow-*`) only on live or active elements, dark theme only. No blur, emoji or stock imagery; illustrations come from `packages/ui/illustrations.js` (see 0.6).
8. **Respect `prefers-reduced-motion`** and `html.motion-off` (low power): everything stops. Feedback transitions stay at `--dur-fast` (120 ms); entrances at most `--dur-slow`. Animate transform and opacity; never delay the user (the boot screen is skippable and once per session).
9. **Status is always visible.** Every screen shows the same status strip (link to core, host vitals, UTC time).
10. **Text contrast is at least 4.5:1** in every theme, including small mono labels.

---

## 2. Look and feel

A field terminal that survived the collapse: cyberpunk signal light on post-apocalyptic ground. Tactical and modern, never noisy. Think salvaged military instrument with a working screen, not video game.

| Motif | Use |
| --- | --- |
| Grid background (24 px) | Behind scrolling content areas |
| Corner brackets (amber, 12 px) | Marks the live or focused element: hero card, current-position panel, selected tile |
| Chamfered corner (10 px) | Decorative panels only, never focusable elements (it clips the focus ring) |
| Caution hatch (45° stripes) | Left edge of caution banners, warning zones |
| Status light (8 to 10 px dot) | Link, node and system state |
| Monospace uppercase labels | All metadata, units, coordinates, timestamps |
| Scanlines (static, `--scan`) | Over the whole frame, dark theme only |
| Signal sweep | The header's bottom line lights up once when a screen opens; titles lock in with a short glitch |
| Line-art illustrations | Ruins, the outpost mast, one scene per module; empty states, gates, the Home hero, faint in tiles |

Shape: radius `2px` for controls, `0` for panels. Depth comes from stepping surfaces (`--s1`, `--s2`, `--s3`) plus 1 px lines. No drop shadows; the only shadow is signal glow (`--glow-*`).

---

## 3. Tokens

Copy this into `tokens.css` and load it in every app. Put the theme class on `<html>` or the app root.

```css
:root, .t-dark {
  /* Surfaces */
  --bg: #0A0E0D;        /* app ground */
  --s1: #111715;        /* cards, headers, nav */
  --s2: #18201D;        /* inputs, nested panels */
  --s3: #222C28;        /* tracks, disabled, empty cells */
  --line: #2B3833;      /* dividers */
  --line2: #405049;     /* control borders */
  /* Text */
  --fg: #E4ECE8;
  --fg2: #A9B9B2;       /* secondary */
  --fg3: #82958D;       /* labels, placeholders */
  /* Signal (primary accent) */
  --acc: #FFB020;       /* fills, rings, brackets */
  --acc-ink: #FFB020;   /* amber text/icons */
  --on-acc: #1A1100;    /* text on amber */
  --acc-soft: rgba(255,176,32,.12);
  /* Status */
  --info: #4CC9E0;  --info-soft: rgba(76,201,224,.12);
  --ok:   #3FD68A;  --ok-soft:   rgba(63,214,138,.12);
  --cau:  #FFD84A;  --cau-soft:  rgba(255,216,74,.12);
  --crit: #FF5A52;  --crit-soft: rgba(255,90,82,.14);
  --on-crit: #1A0302;
  /* Misc */
  --grid: rgba(140,190,165,.06);
  --map: #0E1412;
  /* Glow (0.6): live and active elements, dark theme only */
  --glow-acc: 0 0 10px rgba(255,176,32,.45);
  --glow-ok: 0 0 8px rgba(63,214,138,.5);
  --glow-info: 0 0 8px rgba(76,201,224,.45);
  --glow-crit: 0 0 10px rgba(255,90,82,.55);
  --scan: rgba(140,190,165,.035);   /* CRT scanlines over the frame */
}

.t-light {
  --bg: #E8ECE9;
  --s1: #FFFFFF;
  --s2: #F2F5F3;
  --s3: #E1E7E3;
  --line: #C8D1CC;
  --line2: #97A69F;
  --fg: #0C1210;
  --fg2: #3A4843;
  --fg3: #55645E;
  --acc: #FFA51F;
  --acc-ink: #8A5200;   /* amber is too light for text on light ground */
  --on-acc: #1A1100;
  --acc-soft: rgba(255,165,31,.16);
  --info: #0A6F82;  --info-soft: rgba(10,111,130,.10);
  --ok:   #0F7A45;  --ok-soft:   rgba(15,122,69,.10);
  --cau:  #7A5C00;  --cau-soft:  rgba(230,180,0,.18);
  --crit: #B8231E;  --crit-soft: rgba(184,35,30,.10);
  --on-crit: #FFFFFF;
  --grid: rgba(20,60,40,.06);
  --map: #F1F3EC;
  /* no glow or scanlines in daylight */
  --glow-acc: 0 0 0 transparent;
  --glow-ok: 0 0 0 transparent;
  --glow-info: 0 0 0 transparent;
  --glow-crit: 0 0 0 transparent;
  --scan: transparent;
}

:root {
  /* Type */
  --font-display: 'Chakra Petch', system-ui, sans-serif;
  --font-body: 'IBM Plex Sans', system-ui, sans-serif;
  --font-mono: 'JetBrains Mono', ui-monospace, monospace;
  /* Space (4 px base) */
  --space-1: 4px;  --space-2: 8px;  --space-3: 12px; --space-4: 16px;
  --space-5: 24px; --space-6: 32px; --space-7: 48px; --space-8: 64px;
  /* Shape */
  --radius: 2px;
  --chamfer: 10px;
  --bracket: 12px;
  /* Sizing */
  --target: 44px;
  --target-primary: 56px;
  --strip-h: 32px;
  --nav-h: 64px;
  /* Motion (0.6) */
  --dur-fast: 120ms;   /* feedback: hover, press, toggles */
  --dur: 240ms;        /* entrances, state changes */
  --dur-slow: 600ms;   /* screen boot-in, signal sweep */
  --ease-out: cubic-bezier(.16, 1, .3, 1);
  --ease-snap: cubic-bezier(.3, 1.5, .5, 1);
}
```

### Token usage

| Need | Token |
| --- | --- |
| Page background | `--bg` (+ `.grid-bg` for content areas) |
| Card / header / bottom nav | `--s1` with `1px solid var(--line)` |
| Input, nested panel, icon button | `--s2` with `1px solid var(--line2)` |
| Track, disabled, empty segment | `--s3` |
| Primary button | bg `--acc`, text `--on-acc` |
| Amber text or icon | `--acc-ink` (never `--acc` for text) |
| Row / banner state tint | `--*-soft` background + `--*` border |
| Badge / LED | solid `--ok`, `--info`, `--cau`, `--crit` |

### Theme switching

- Default to `.t-dark`. Persist the user's choice locally (e.g. `localStorage` key `outpost.theme`, wrapped in try/catch).
- Optionally follow `prefers-color-scheme` on first run.
- The theme button is a 44 px icon button in the header: moon icon in dark themes, sun icon in light, `aria-label="Theme: <name>. Change theme"`. It opens the theme picker (a `.dialog` with `.theme-list`); a choice applies at once.
- Themes (`THEMES` in `ui/outpost.js`): Outpost (`dark`, default), Daylight (`light`), and the neon themes (1.0) Neon (`neon`, magenta on violet), Netrunner (`netrun`, cyan on deep blue, violet info) and Toxic (`toxic`, acid lime on black, purple info), and the field themes (1.3) Night vision (`red`, red and orange only, faint glow, map tiles and images tinted red), Terminal (`term`, phosphor green on black, headings in mono) and Paper (`paper`, ink on warm paper, light). Such a theme is a class next to its mode class (`.t-dark`, or `.t-light` for Paper) on `<html>` that redefines every colour token (block below); its status colours stay distinct from its accent (Night vision: by brightness and hue within red and orange, so badges rely on their icon and label).
- A new theme (for example `.t-red`, red-only night vision) redefines the same tokens; components must not change.

```css
.t-neon {
  --bg: #0B0712; --s1: #130C1E; --s2: #1B1229; --s3: #261A38; --line: #30214A; --line2: #4A3768;
  --fg: #F3E9FF; --fg2: #C4B2DD; --fg3: #9C88BA;
  --acc: #FF2BD6; --acc-ink: #FF5BE0; --on-acc: #1A0016; --acc-soft: rgba(255,43,214,.14);
  --info: #2DE2FF; --ok: #3DFFA8; --cau: #FFE45C; --crit: #FF5A3C; --on-crit: #1A0500;
  /* -soft = colour at .12-.14; --grid, --map, --glow-*, --scan in the accent hue */
}
.t-netrun {
  --bg: #050A12; --s1: #0A1220; --s2: #0F1A2C; --s3: #17253B; --line: #1D2E48; --line2: #2F4768;
  --fg: #E2F4FF; --fg2: #A6C3D9; --fg3: #7F9CB5;
  --acc: #00E5FF; --acc-ink: #3DEBFF; --on-acc: #001A1F; --acc-soft: rgba(0,229,255,.12);
  --info: #A78BFF; --ok: #2BFF88; --cau: #FFD23F; --crit: #FF3D6E; --on-crit: #1A0008;
}
.t-toxic {
  --bg: #08080A; --s1: #101014; --s2: #17171D; --s3: #212129; --line: #2A2A34; --line2: #44444F;
  --fg: #F0F2E6; --fg2: #B9BDA8; --fg3: #8E9280;
  --acc: #C6FF1A; --acc-ink: #D4FF4D; --on-acc: #141A00; --acc-soft: rgba(198,255,26,.12);
  --info: #B26BFF; --ok: #19F5B0; --cau: #FFB020; --crit: #FF3B5C; --on-crit: #1A0006;
}
.t-red {
  --bg: #000000; --s1: #0B0101; --s2: #140303; --s3: #1F0505; --line: #2A0707; --line2: #4A0D0D;
  --fg: #FF6B57; --fg2: #F04A36; --fg3: #DC3E2C;
  --acc: #FF3B24; --acc-ink: #FF6A50; --on-acc: #000000; --acc-soft: rgba(255,59,36,.14);
  --info: #FF7F5C; --ok: #FFA07A; --cau: #FFB347; --crit: #FF1F3A; --on-crit: #000000;
  /* glow faint (acc, crit) or none; html.t-red tints .maplibregl-canvas and img red */
}
.t-term {
  --bg: #020502; --s1: #061006; --s2: #0A170A; --s3: #112211; --line: #163016; --line2: #275027;
  --fg: #B8FFC4; --fg2: #7FDB8F; --fg3: #5FB56F;
  --acc: #33FF66; --acc-ink: #4DFF7A; --on-acc: #001A06; --acc-soft: rgba(51,255,102,.12);
  --info: #5CC8FF; --ok: #2FE0C0; --cau: #FFC83D; --crit: #FF4F4F; --on-crit: #1A0000;
  --font-display: 'JetBrains Mono', ui-monospace, monospace;
}
.t-paper {
  --bg: #EFE9DC; --s1: #FBF8F1; --s2: #F4EFE4; --s3: #E6DECD; --line: #D9CFBC; --line2: #A39780;
  --fg: #1E1A14; --fg2: #4A4236; --fg3: #5E5443;
  --acc: #D9531E; --acc-ink: #9A330A; --on-acc: #1A0800; --acc-soft: rgba(217,83,30,.14);
  --info: #1D5E8A; --ok: #2E6B34; --cau: #7A5600; --crit: #A61C1C; --on-crit: #FFFFFF;
  /* no glow or scanlines, like .t-light */
}
```

---

## 4. Typography

Self-host WOFF2 files (all three fonts are under the SIL Open Font License). Use `font-display: swap`.

| Role | Font | Weight | Size / line | Notes |
| --- | --- | --- | --- | --- |
| display | Chakra Petch | 700 | 56/60 | Splash, big readouts. Letter spacing .02em |
| h1 | Chakra Petch | 600-700 | 22-32 / 26-36 | UPPERCASE, letter spacing .04-.06em |
| h2 | Chakra Petch | 600 | 20-22 / 28 | Section titles |
| body | IBM Plex Sans | 400 | 16/24 | Default text. Never smaller than 15 px for reading |
| body-sm | IBM Plex Sans | 400 | 14/20 | Secondary lines, helper text |
| label | JetBrains Mono | 500 | 11/16 | UPPERCASE, letter spacing .12em, color `--fg3` |
| data | JetBrains Mono | 500 | 14-28 | `font-variant-numeric: tabular-nums` |
| button | Chakra Petch | 600-700 | 14-16 | UPPERCASE, letter spacing .08em |

Rules:

- All numbers, coordinates, frequencies, times and IDs use mono with tabular figures.
- Times are shown in UTC with a `Z` suffix (`14:32Z`) unless the module says otherwise.
- Coordinates: `47.37690 N · 008.54170 E` (5 decimals, zero-padded longitude, middle dot separator).
- Callsigns and node names: mono, uppercase (`DELTA-2`).

---

## 5. Icons

- 24 px grid, `fill="none"`, `stroke="currentColor"`, `stroke-width="1.75"`, `stroke-linecap="square"`.
- Inline SVG or a bundled sprite. No icon fonts loaded from the web.
- Decorative icons: `aria-hidden="true"`. Icon-only buttons: `aria-label` on the button.
- Status shapes are fixed and must not be swapped:

| State | Shape | Color |
| --- | --- | --- |
| Info | circle with "i" | `--info` |
| OK | check mark | `--ok` |
| Caution | triangle with "!" | `--cau` |
| Critical / SOS | octagon with "!" or "x" | `--crit` |
| Offline | wifi arc with slash | `--fg2` |

Core set: map, library (open book), hub (2x2 squares), locate (crosshair circle), waypoint (pin), layers, search, send, download, plus, minus, back chevron, sun, moon.

---

## 6. Layout and app frame

Every app screen has this structure, top to bottom:

```
┌ Status strip      32 px   --bg, mono 11 px: link to core · host vitals · UTC
├ Header            ~64 px  --s1: back (44), label + H1, actions (44)
├ [Context bar]     40 px   optional --s2: zoom/coordinates/sync info
├ [Pinned alert]            optional critical banner (e.g. active SOS)
├ Content           flex 1, scrolls, .grid-bg, 16 px padding, 16 px gap
├ [Action]                  optional sticky action area
└ Bottom nav        64 px   --s1, 4 to 5 module links
```

- Phone first (390 px reference width). On tablets and desktop, the bottom nav becomes a left rail (`flex-wrap` layout, content `flex: 999 1 560px`), but it is never sticky to `100vh`.
- Content padding 16 px on phones, 24 to 32 px on larger screens.
- Use flex or grid with `gap`, never margins between siblings.
- Status strip example: `● CORE · LIVE    NET ONLINE  TEMP 52°C  VOLT 5.08 V  CPU 4%  MEM 7%  DISK 23/57 GB    14:32Z`. Since 0.9 it is the same on every screen; a screen's own facts go in its context line. The square LED shows the app's link to its own local data source: `--ok` when connected or loaded, `--cau` while connecting, reconnecting or stale, `--crit` on failure (see the 0.2 changelog).

---

## 7. Components

Specs below are the contract. Build them once in a shared package and reuse them in every app.

### Buttons

| Variant | Height | Background | Text | Border |
| --- | --- | --- | --- | --- |
| Primary | 56 | `--acc` | `--on-acc`, 700 | none |
| Secondary | 44 (56 in action bars) | transparent | `--fg`, 600 | `1px --line2` |
| Ghost | 44 | transparent | `--fg2`, 600 | none |
| Critical | 44 | `--crit` | `--on-crit`, 700 | none |
| Disabled | 44 | `--s3` | `--fg3` | `1px dashed --line2` |
| Icon | 44 x 44 | `--s2` | `--fg` | `1px --line2` |
| Icon (active) | 44 x 44 | `--acc-soft` | `--acc-ink` | `1px --acc` |

- Label is a verb, uppercase: `SAVE WAYPOINT`, `GO TO WP-014`, `SEND`.
- Disabled buttons explain why in the label or next to it (`SYNC · NO LINK`).
- **Hold to confirm** for irreversible or broadcast actions (SOS, wipe, delete region): 64 px, `--crit-soft` bg, `--crit` border and text, fill bar grows over ~3 s, shows elapsed time (`1.2 / 3.0 S`). Releasing early cancels. Must also work by keyboard (hold Space/Enter).

### Inputs

- Height 48, bg `--s2`, border `1px --line2`, radius 2, 16 px text (prevents zoom on mobile).
- Label above in `label` style, linked with `for`/`id`. Helper text below, 13 px `--fg3`.
- Error: bg `--crit-soft`, border `--crit`, label in `--crit`, message with octagon icon, `aria-invalid="true"`.
- Search field: leading search icon, optional trailing scope badge (`LOCAL`).
- Data entry fields (callsign, frequency) use mono.

### Toggle switch

`<button role="switch" aria-checked>` 64 x 36. Off: track `--s3`, knob `--fg3`. On: track `--acc`, knob `--on-acc`, knob right. Row has title (16 px, 500) and description (13 px `--fg2`).

### Segmented control

Container `--s2` with border and 3 px padding. Segments are buttons, 40 px tall, mono 12 px uppercase. Active: `--acc` bg, `--on-acc` text, `aria-pressed="true"`.

### Chips / filters

36 px tall (min 44 px wide hit area), mono 11 px uppercase. Active as segmented. Inactive `--s1` bg with `--line2` border.

### Checkbox

Native `<input type="checkbox">` 20 px with `accent-color: var(--acc)`, inside a `<label>` row at least 44 px tall.

### Badges

28 px tall, mono 11 px uppercase, icon 14 px + word. Soft bg + solid border + colored text: `SYNCED` (ok), `SYNCING` (info), `LOW BATTERY` (cau), `OFFLINE` (neutral `--s3`). `SOS` is the only solid-fill badge (`--crit` bg).

### Telemetry readouts

Card `--s2`, label on top, big mono value (28 px) with small unit in `--fg3`, then a visual:

- **Power:** 10 segment cells, lit `--ok` (switch to `--cau` at ≤30%, `--crit` at ≤10%).
- **Link / SNR:** 5 ascending bars.
- **GNSS:** status LED + satellite count + accuracy.
Use corner brackets on the readout that is currently most important.

### Progress and storage

- Progress: segmented bar (e.g. 32 cells, 2 px gaps), lit `--info`. Title left, `62% · 1.4 / 2.3 GB` right in mono.
- Storage: one stacked bar with a fixed color per module (maps `--acc`, library `--info`, free `--s3`) plus a mono legend.

### Banners

Full width, icon + title (15 px 600) + body (14 px `--fg2`) + optional action.

- Info: `--info-soft` bg, `1px --info` border.
- Caution: `--s2` bg, `1px --cau` border, 12 px hatched strip on the left.
- Critical: `--crit-soft` bg, **2 px** `--crit` border, solid critical action button. Critical banners can be pinned under the header and stay until resolved.

### Toast

52 px tall, inverted colors (`--fg` bg, `--bg` text), check icon, message, optional `UNDO`. Auto-dismiss after 5 s, never for critical information. Use `aria-live="polite"`.

### Empty state

Dashed `--line2` border on grid background, large thin icon (40 px, `--fg3`), title in display font 18 px, one sentence saying what will happen or what to do.

### Cards and readouts

- Card: `--s1`, `1px --line`, 14 to 16 px padding, label at top.
- Position readout: label + `LIVE` LED, coordinates in mono 22 to 28 px, then a row of cells split by 1 px lines (ALT, ACC, HDG, distance and bearing to target).

### Lists

Row min 60 px (72 px with avatar/monogram), 1 px bottom line, structure: LED or 40 px mono monogram → title + mono meta line → right value (mono) → chevron. Whole row is one `<a>` or `<button>`.

### Tabs

`role="tablist"`, tab buttons 48 px tall, mono 12 px uppercase. Active: `--fg` text + 2 px `--acc` bottom border, `aria-selected="true"`. Inactive `--fg3`.

### Module tile (Hub)

`<a>`, min 124 px tall, `--s1` bg, `1px --line2` border. Icon 28 px top left, name (display 18 px uppercase) + mono status line at the bottom. Optional count badge top right (`1 SOS` in solid crit). "Add module" tile: transparent with dashed border and `--fg3` text.

### Bottom navigation

`<nav aria-label="Modules">`, 64 px, equal columns, icon 22 px + mono 11 px label. Active item: `--acc-ink` color, 2 px amber line on top (`box-shadow: inset 0 2px 0 var(--acc)`), `aria-current="page"`. Two groups: Home and the apps (optional modules) first, then the system screens (System, Logs, Info, Settings, Diagnostics); the first system item (`.nav-split`) has a 1 px `--line` before it, and on the left rail it is pushed to the bottom.

### Map

- Map background `--map`; contour lines `--line2` (index contours 1.75 px); grid `--line`; water `--info`; roads `--fg3`.
- Own position: amber heading arrow + accuracy circle (`--acc-soft` fill, `--acc` stroke). Only the user's position and active route are amber.
- Waypoints: diamond (route target, amber stroke) or square (saved place, info stroke) with mono uppercase label and a halo (`paint-order: stroke`, stroke `--map`).
- Alerts (SOS): crit octagon with dashed ring.
- Controls: right column of 44 px icon buttons (panel, zoom group, compass), a 52 px amber locate button above the bottom sheet, scale bar bottom left.
- Show a cache badge (`TILES CACHED · <REGION>`) so users know what works offline.
- Night map style must be dark; never show a bright map in `.t-dark`.

---

## 8. Content and copy

- Short, direct, action first. Sentence case for body text, UPPERCASE for buttons, labels and badges.
- Say what works offline and what does not. Example: "Running offline. Content last synced 3 days ago."
- Always give the age of data (`3 MIN AGO`, `2026-09`).
- Errors: what happened + what to do. "Outside the band for region EU_868." not "Invalid input".
- No jokes, no exclamation marks, no emoji.
- Units: metric by default (m, km, km/h), user can switch. Bearings as three digits with degree sign (`038°`).

---

## 9. Accessibility

- Semantic HTML: real `<button>`, `<a href>`, `<input>` + `<label>`, `<nav>`, `<main>`, `<header>`. Never click handlers on `<div>`.
- Visible focus everywhere: `outline: 2px solid var(--acc); outline-offset: 2px` on `:focus-visible`.
- Live regions for incoming updates and alerts (`aria-live="polite"`; critical SOS uses `role="alert"`).
- Support 200% text zoom without horizontal scrolling on phones.
- Usable with gloves: no gestures without a button alternative, no tiny close icons.
- Test both themes for contrast after any token change.

---

## 10. Performance and offline

- Ship as a PWA or local web app served from the Outpost node. Precache app shell, fonts and icons with a service worker.
- Show stale data with its age rather than an empty screen.
- Queue outgoing actions (messages, waypoints) locally and show their state (`QUEUED`, `SENT`, `ACK`).
- Keep bundles small; avoid heavy UI frameworks for simple modules. No external runtime dependencies.
- Pause expensive work (map rendering, polling) when the app is hidden or in low-power mode.
- Low-power mode: dim UI, stop animations (`html.motion-off`), reduce GNSS and sync polling. Expose it as a global setting.
- Motion is CSS only (no animation library, no requestAnimationFrame loops); browsers pause it in hidden tabs.

---

## 11. Adding a new module

1. Pick a module number and name (`Module 04 · <Name>`), an icon from the 24 px set (or a new one in the same style) and a one-line mono status for its Hub tile.
2. Reuse the app frame from section 6: status strip, header, optional context bar, content, bottom nav.
3. Build only from the components in section 7. If you need a new one, define it with tokens only, give it dark and light states, and document it below.
4. Define the module's offline story: what is cached, how stale data is shown, how actions are queued.
5. Check: both themes, 44 px targets, status never color-only, no network requests at runtime.

### Review checklist

- [ ] No hard-coded colors, fonts or spacing
- [ ] Works in `.t-dark` and `.t-light`
- [ ] Status strip present and correct
- [ ] One amber primary action per view
- [ ] Every status has icon + label + color
- [ ] All targets ≥ 44 px, primary action 56 px
- [ ] Numbers in mono with tabular figures; times in UTC `Z`
- [ ] Keyboard and screen reader usable; visible focus
- [ ] Zero external network requests
- [ ] Data age and offline state are visible

---

## 12. Reference

The visual reference (foundations, components, Hub, Maps and Library screens) lives in the Outpost design canvas. When the canvas and this file disagree, this file wins; update both together.

## Changelog

- 0.1 (2026-11): initial tokens, components, app frame, Hub / Maps / Library / Mesh patterns.
- 0.2 (2026-11): shared implementation in `packages/ui` (see `packages/ui/README.md`). Additions:
  - **Dialog** (`.dialog`): modal sheet on `<dialog>`, `--s1` with `1px --line2`, head / body / actions split by 1 px lines.
  - **Table** (`.table`): dense mono table for system data, header in label style, 1 px row lines.
  - **Key/value list** (`.kv`): label-style keys, mono values; used in popups and detail panels.
  - **Map markers** (`.mk`): DOM markers with a shape (`.mk-shape`: square = saved place / node, `.mk-diamond` = route target, `.mk-own` = own position, `.mk-sos`) and a mono uppercase label with a `--map` halo; `.is-stale` dims old data.
  - **Status strip items** are shown only when the app has a source for them. A Raspberry Pi without GNSS or battery shows link state and UTC time rather than invented values.
  - **Module nav**: Maps, Mesh map, Mesh, Library, System (`MODULES` in `ui/outpost.js`), linking to each app on the same hostname at its default port. There is no Hub app yet. Each module has a number (Maps 01, Mesh map 02, Mesh 03, Library 04, System 05); the header label is `moduleLabel(id)` → `Module 03 · Mesh`, filled into `[data-module-label]` by `frame()`. The header H1 is the current view or title, and every header has the theme toggle.
  - **Status strip link rule**, the same in every app: the LED shows the app's link to its own local data source, written `<SOURCE> · <STATE>`. ok = connected / loaded (`LOCAL · 3 REGIONS`, `MESH · LIVE`, `RADIO · LINKED`, `LOCAL · LIVE`, `LOCAL · 12 BOOKS`); cau = connecting, reconnecting or stale (`LOCAL · CONNECTING`, the default); crit = failed, with a short reason (`LOCAL · NO ANSWER`, `RADIO · PI UNREACHABLE`). Other facts go in the strip items.
  - **Theme boot** (`ui/theme-boot.js`): a classic script in `<head>`, before the CSS, applies the stored theme before first paint. Bundled apps inline the same snippet.
  - **OK banner** (`.banner-ok`): `--ok-soft` bg, `1px --ok` border, check icon, for all-clear summaries. Banners take an optional trailing button; a 44 px dismiss icon tucks into the padding.
  - **Progress tones** (`.progress.is-cau/.is-crit`, `progress(el, ratio, cells, tone)`): a bar lit `--cau` or `--crit`, e.g. a nearly full disk.
  - **Static row** (`.row.static`): list row that is information only (logs, events), no hover. **Table wrap** (`.table-wrap`) scrolls wide tables sideways.
  - **Row extras**: `.row-mk` (saved-place square as the list lead, same shape as the map marker); `.row-actions` (a row plus trailing 44 px icon buttons such as export and delete).
  - **Status word** (`.status` > `.led` + word): LED plus uppercase mono label, so status is never colour alone in rows and popups.
  - **Map stage and panel** (`.map-stage`, `.map-view`, `.map-panel`, `.map-panel-head` [`.is-tabs`], `.map-panel-title`, `.map-panel-body` [`.flush`], `.map-panel-actions`): from 720 px a 360 px `--s1` side panel next to the map (side by DOM order), below that a bottom sheet under the map (max 55 % height), so the locate button stays above the sheet.
  - **Map extras**: `.map-compass` (the compass icon rotates by `--map-bearing` so it points north), `.map-badge-text` (cache badge truncates with an ellipsis), round node markers `.mk-node` with age by stroke (`.is-fresh` `--ok`, `.is-old` `--cau`, `.is-stale` `--fg3` and dimmed; the label also states the age), popup content `.map-popup` whose head clears the 44 px close button.
  - **Icons** `fit` (frame all) and `list` (show the list panel).
- 0.3 (2026-11): Outpost becomes one app; every module is served under a path on one port.
  - **Module nav** is path based: Home (`/`), Maps (`/maps/`), Mesh map (`/mesh-map/`), Mesh (`/mesh/`), Library (`/library/`), System (`/system/`). `frame()` draws the built-in list right away, then redraws it from core's `/api/modules` (installed modules only, from the module manifests), so a new module needs no change in `packages/ui`. Home has no number; its header label is just "Home". A module that is installed but stopped stays in the nav, dimmed (`.nav-item.is-off`, `--fg3`), and leads to its START on the home page.
  - **Hub** (home page, core): the module tiles from 0.1 (`a.tile`), each with a state badge, plus a card of `.switch-row`s to switch modules on and off. Opening a stopped or missing module shows an info banner there with its START button.
- 0.4 (2026-11): one web app. Every screen is a route of `apps/web` (React, TanStack Router), served by core at `/`; modules have no UI of their own any more.
  - **React bindings** live in `apps/web/src/ui/outpost.tsx` (`Icon`, `Badge`, `Banner`, `HoldButton`, `Progress`, `ThemeToggle`, `useTheme`) and `apps/web/src/app/` (`Screen` = header + content + nav, `StripProvider`/`useStripLink`/`useStripItems`, `Nav`). The markup and classes are the package's; nothing is restyled.
  - **Status strip** stays mounted across screens (one clock); each screen sets its link and items while it is shown.
  - **Module nav** is rendered by React from `/api/modules` with router links (no page reloads); same classes, same order, same dimmed `.is-off` state.
  - **Module gate**: a module's route shows, instead of its screen, an info banner with its START button when it is stopped, and says how to install or configure it otherwise (it was on the home page in 0.3).
- 0.5 (2026-11): Logs module (`/logs`, served by core, number 06).
  - **Icon** `logs` (terminal frame with prompt and cursor line), the Logs module's nav and tile icon.
  - **Log lines** (`apps/web/src/features/logs/logs.css`, tokens only): mono 12 px lines in a scrolling `--bg` box with a `--line` border; each line is UTC time (`HH:MM:SS.mmm`, `--fg3`), the level written out in uppercase, then `[context]` (`--fg2`) and the message (pre-wrapped). Warnings get a 2 px `--cau` left edge, a caution icon and a `--cau` level word; errors and fatal a 2 px `--crit` edge, `--crit-soft` background, a critical icon and a `--crit` level word; debug and verbose messages are `--fg2`. The level is always written, so it is never colour alone. The view sticks to the newest line unless the user scrolled up.
- 0.6 (2026-11): motion and illustrations; the look becomes "field terminal after the collapse" (section 2). Rules 7 and 8 rewritten: motion and art are allowed when they serve the signal.
  - **Tokens**: `--glow-acc/ok/info/crit` (dark only, `transparent` in light), `--scan`, `--dur-fast/--dur/--dur-slow`, `--ease-out`, `--ease-snap`.
  - **Motion** (`packages/ui/motion.css`, imported by `outpost.css`): screen content rises in a beat apart; the header's bottom line sweeps amber once and the H1 locks in with a short glitch (slices + `--info`/`--crit` colour split); the strip LED pings while live (ok), blinks while connecting (cau), pings fast on failure (crit), and any `.led.is-live` does the same; nav icons lift on hover, the current one glows and flickers on; buttons press down, the primary one glows and a band of light crosses it on hover, icon buttons tilt; switches snap with an overshoot and glow when on; badges pop in, `.badge.is-busy` (starting, stopping) crawls with hazard stripes; the progress cell being filled blinks; rows show a `--line2` edge on hover; banners reveal from the left, critical ones pulse their border three times; toasts rise; dialogs open like a CRT (a line, then the picture); empty states get one info scan bar; tiles close corner brackets in on hover/focus, glow their icon and colour-split their name, and hub tiles power on one after another. Static scanlines (`--scan`) cover the frame.
  - **Illustrations** (`packages/ui/illustrations.js` + `illustrations.css`): line art in the icon style, stroked by token class (`l` far / `f` near / `a` amber = own post and route only / `i` / `o` / `c`, `g` = filled with `--il-bg` to hide what is behind), animated by class (`pulse`, `blink`, `march`, `draw`, `type`, `scan`, `float`, `flicker`, `spin`). Scenes: `hero` (the outpost at dusk: ruins, a slit sun, the mast with signal arcs, mesh nodes linked over the ruins, a drone, 960 x 220), one per module (`maps`, `library`/`knowledge`, `mesh`, `mesh-map`, `system`, `logs`), `lost` (signal lost), `generic` (mast). `illustration(name)` returns the markup; React: `Illustration` in `apps/web/src/ui/outpost.tsx`. `.il.is-off` greys a scene out and stops it (module not running). Always decorative (`aria-hidden`), never carries information.
  - **Placements**: `.hero` on the login and first-run screens (Home is the dashboard since 1.15), `.tile-art` (the module's scene, faint, behind the tile text), `.gate-art` above a module gate's banner (not installed / not running) and on "not found", `.empty .il` instead of the 40 px icon in empty states.
  - **Boot screen** (`.boot`, apps/web `Boot`): the terminal powers up once per browser session: mast, glitching name, four status lines. Fades by itself after ~1.5 s, ends on tap or key, skipped with reduced motion or `motion-off`. Its lines only state facts the app knows.
- 0.7 (2026-11): Info module (`/info`, served by core, number 07): the project documentation, rendered from `docs/*.md`.
  - **Document** (`.doc`): long-form text rendered from Markdown, max 76 ch. H1 display 28 px uppercase, its first paragraph as a lead in `--fg2`; H2 display 21 px with a 1 px `--line` rule above; H3 display 17 px; H4 in label style. Links `--acc-ink`, underlined. Inline code mono on `--s2` with a `--line` border; code blocks on `--s2` with a 2 px `--line2` left edge. Blockquotes as an info note (`--info-soft`, `--info` border). Tables use `.table` in `.table-wrap`, in body font. A link to a project file outside the docs (`.doc-file`) is plain `--fg2` text with a dashed underline, since the app can't open it. Prose is the one place siblings are spaced with margins (`.doc > * + *`), because the Markdown decides the children.
  - **Icon** `manual` (a bound field manual with text lines), the Info module's nav and tile icon. **Illustration** `info`: the open field manual with the mast's schematic and a bookmark.
- 0.8 (2026-11): Mesh map merged into Maps. The Meshtastic nodes are a layer of the offline map, not a module of their own.
  - **Layer switch**: an icon button `nodes` in the map's control column (`.map-ctrls`, `aria-pressed` while shown), only when Mesh is installed. The choice is remembered per browser.
  - **Nodes tab** in the map panel next to Regions and Places while the layer is shown: one row per positioned node (monogram, name, heard/hops, age LED), "Show all nodes" fits them in view. Node markers (`.mk-node`, `.is-fresh/.is-old/.is-stale`) and the node popup (`.map-popup` + `.kv`) are unchanged.
  - **Module numbers**: Maps 01, Mesh 02, Library 03, System 04, Logs 05, Info 06. The `mesh-map` illustration is gone.
- 0.9 (2026-11): one status strip for every screen, with the host vitals. It replaces the per-screen link and items of 0.2 and 0.4: the LED is the link to core (`CORE · LIVE` ok, `CORE · CONNECTING` cau, `CORE · OFFLINE` crit), then the vitals, then UTC. A screen's own state (its data source, counts, GNSS, download or sync progress) moves to its context line or a banner.
  - **Strip host group** (`.strip-host`, `strip.setHost()`): `TEMP`, `VOLT`, `CPU`, `MEM`, `DISK` between the link and the screen's items, most important first. It takes the room that is left and shows whole items only (the rest wraps onto a hidden line). Below 720 px it becomes a second strip row of 24 px with a 1 px `--line` above, items spread across it, letter-spacing 0.04em.
  - **Item tone**: a strip item's value may be `.is-cau` (`--cau`) or `.is-crit` (`--crit`), using the System screen's thresholds.
  - **Scrolling dialog** (`.dialog.dialog-scroll`): for long lists (e.g. every power event); the head and actions stay in place, only `.dialog-body` scrolls.
- 1.0 (2026-11): theme picker and three neon themes. The header's theme button opens a `.dialog` with **`.theme-list`**: one **`.theme-option`** per theme (`role="radio"`, `aria-checked`; checked = `--acc` border, `--acc-soft` ground, `--glow-acc`), each with a **`.theme-swatch`** that carries its theme's class and so shows that theme's ground, text, accent, info, ok and crit. New themes Neon, Netrunner and Toxic (tokens in section 3, theme switching); every text token keeps at least 4.5:1. `getThemeMode()` gives the light/dark family for the map style; `themeToggle()` (pages without the picker) now steps through every theme.
- 1.1 (2026-11): the status strip starts its host group with **`NET`** (outgoing internet from the Pi, checked by core): `ONLINE` in `--ok`, `OFFLINE` plain (an offline box is normal, not a fault), `...` while checking, hidden when the check is off. Strip items take `tone: "ok"` (`.strip-item.is-ok`) besides `cau` and `crit`. New icons **`sliders`** (Settings module) and **`pulse`** (Diagnostics module).
- 1.3 (2026-11): three field themes in the picker: **Night vision** (`.t-red`), **Terminal** (`.t-term`) and **Paper** (`.t-paper`, the first extra theme in the light family: `<html class="t-light t-paper">`). Tokens in section 3; every text token keeps at least 4.5:1. Night vision tints map tiles and images red (`html.t-red .maplibregl-canvas, html.t-red img`), Terminal sets `--font-display` to the mono font.
- 1.2 (2026-11): the module nav is split in two groups, apps on top and the system screens at the bottom of the rail (`.nav-split` marks the first system item; on the bottom bar a 1 px line separates the groups). The rail is a flex column and scrolls when it doesn't fit.
- 1.4 (2026-11): three new modules, Files (05), Board (06, served by core but listed with the apps: manifest `"nav": "apps"`) and Supplies (07); the system screens move to 08 (System) to 12 (Diagnostics).
  - **Icons** `folder` (a folder with a tab, Files), `board` (a notice board on legs with text lines and a pin, Board) and `crate` (a box in three-quarter view, Supplies), in the 24 px set's style.
  - No new components: the three screens build on cards, `.list` rows with `.row-actions`, `.kv`, badges, banners, `.dialog` and `.progress`. Board posts and supply items state their kind or warning in words with a badge (NEED, OFFER, EXPIRED, LOW), never by colour alone.
  - **Library**: an "In an emergency" index on the library home, topic rows grouped like the catalog (Act now, Injuries and exposure, Illness, Water, food and hygiene), each naming the article it opens.
- 1.5 (2026-11): Mesh removed: the Mesh module, its screen and chat component (.chat), the Meshtastic nodes layer of Maps with its node markers (.mk-node) and the icons mesh and nodes and the mesh illustration are gone. **Module numbers**: Maps 01, Library 02, Network 03, Files 04, Board 05, Supplies 06, System 07, Logs 08, Info 09, Settings 10, Diagnostics 11.
- 1.6 (2026-11): accounts. Login and first-run setup screens (`.auth`: the hero illustration above one centred card, header with the theme picker), an account button (icon `user`) in every header next to the theme button, opening a `.dialog` with the role, password change and log out; the Users screen (icon `users`, admins only). Control actions are for admins; the control PIN is gone.
- 1.7 (2026-12): Connect. Icon `qr` (three finder squares and data dots, in the 24 px set's style). QR codes (`.qr`) are SVG, black modules on a white panel with a quiet zone of 4 modules in both themes (many phone cameras can't read light-on-dark codes), at least 200 px wide, never tinted. The Connect poster prints black on white without the app frame.
- 1.8 (2026-12): installed app. **App icon** (`apps/web/icons/mark.svg`, PNGs rendered by `icons/render.sh`): an amber (`--acc`) beacon mast with signal arcs inside corner brackets on `--bg`; the maskable version shrinks it into the middle 80 %. The browser's bar follows the theme's `--bg` (`theme-color`). **Offline banner** (caution, above a screen's content, not on full-bleed screens): "No link to the Pi", what is shown and since when in UTC (`saved 14:05Z`). **Update banner** (info, with Reload) when a new version waits.
- 1.9 (2026-12): small tools. Icon `ruler` (a ruler at 45° with ticks), the Maps measure button. **Measuring points** (`.mk-measure`): 12 px `--acc` squares on the map's halo, joined by a 3 px dashed `--acc` line; the measure panel takes the go-to field's place (`.map-goto.map-measure`) with the total in mono `--acc-ink`. **QR dialog** (`QrDialog`, `.qr-dialog-code`): a QR code (same rules as 1.7) in a `.dialog`, with what it holds in small mono text below, for files and places. **Pointed-at row** (`.files-list li.is-target`): a 2 px `--acc` outline on the row a link or QR code leads to.
- 1.10 (2026-12): checklists in rich text (`.doc ul[data-type="taskList"]`, Notes and mission briefings): no bullet, a 16 px checkbox in `--acc` (`accent-color`) before the item's text; a ticked item's text in `--fg3`, struck through. Toolbar button "To-do" next to the lists.
- 1.11 (2026-12): **Row actions on a phone** (`RowActions` in the web app, `.row-acts`, `.row-more`, `.action-sheet`): a row with more than two trailing actions shows one **⋯** button (icon `more`, three dots) below 720 px instead of its icon buttons; it opens a dialog titled with the row's full name, listing each action as a 52 px row with its icon and label, divided by `--line`; a destructive one in `--crit`, a disabled one in `--fg3` with the reason below. Files and Users use it. **Activity list** (Users, Activity tab): one sentence per entry, the account's name in 600, the rest in 400, wrapping; time (UTC), address and count as the row's meta; a failed login with a caution badge `Failed`.
- 1.12 (2026-12): **Go-to menu** (`CommandMenu` in the web app, `.dialog.cmdk`): ⌘K / Ctrl+K on any screen, or a search icon button in every header before the theme button. A `.dialog` 600 px wide, set near the top; its head is the search field (`.cmdk-head`, `role="combobox"`) and a close button, its body a `role="listbox"` of 52 px `.row`s (icon in `--fg2`, title, the kind of place as the meta line, chevron); the picked row uses `.row[aria-selected]` (`--s2`, 2 px `--acc` edge) with its icon in `--acc-ink`. Key hints (`.cmdk-foot`, `kbd` in mono on `--s2`) at the bottom, hidden on touch screens. Without a query it lists the screens; typing also searches the Info pages.
- 1.13 (2026-12): **Overall search in the go-to menu.** The listbox gets two groups (`role="group"`), Screens and Found, each named by a `.cmdk-group` label (mono 11 px uppercase `--fg3`), split by a 1 px `--line`. A found record's row has its kind as the meta line and, below it, `.cmdk-detail`: one line of 13 px `--fg2` text (where the words were found), cut with an ellipsis. `.cmdk-status` (14 px `--fg2`, `role="status"`) says "Searching…", that nothing matches, or which areas were not searched. **Pointed-at record** (`.is-target`, generic form of 1.9's `.files-list li.is-target`): a 2 px `--acc` outline inside the edge of the record a link points at (a board post, a supply row), scrolled into view.
- 1.14 (2026-12): **Translations.** `holdToConfirm(button, onConfirm, { ariaLabel })`: the screen reader name replaces the English "<label>, hold to confirm", so the web app can pass it in the reading language.
- 1.15 (2026-12): **Tactical dashboard** (Home, `apps/web/src/features/home/home.css`, layout from existing tokens and components). A status bar (`.dash-status`: a 4 px left edge in `--ok`/`--cau`/`--crit`, the condition in the display face 20 px uppercase, key figures as `.dash-fig` boxes: mono label over a mono 18 px value, coloured by tone). Below it a grid, two columns from 1000 px (map and log left at 2fr, alerts and system right at 1fr, the short views of board, missions and supplies in a row under them), one column on a phone with the alerts first. The situation map is a `.card.brackets` (the live element). Alert rows get a 3 px inset edge in their tone and wrap. System readings: icon, mono uppercase name, mono value right, a 6 px `.cells` bar; a 48 px sparkline of the last hour (CPU solid `--info`, temperature dashed `--acc`). The log is a timeline: a 1 px `--line` rail with a 7 px square tick per entry in its tone, mono time, a sticky day label. The Home hero illustration is gone from Home.
- 1.16 (2026-12): **Phone nav with a menu.** Below 900 px the bottom bar holds Home, the first apps by the web app's `BAR_PRIORITY` (3; 6 from 600 px, `.nav-item.is-wide`) and **MENU** (`.nav-menu`, a `button.nav-item` with the new icon `menu`, three lines; a 1 px `--line` on its left; highlighted like the current item while the shown screen is in it: `.has-current`, `.has-current-wide`). Items not in the bar get `.is-overflow` (rail only). MENU opens a `.dialog` with `.nav-sheet`: groups (`.nav-sheet-group`, a `.label` title: More apps, Outpost, Admin) of `.nav-item` tiles, three to a row (`.nav-sheet-grid`), 76 px, `--s1` with a 1 px `--line` border, the current one with an `--acc` border. The bar's order comes from `--bar-order` per item; the rail keeps the manifest order.
