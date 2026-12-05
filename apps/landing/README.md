# landing

Outpost's landing site: a static page about the project, what it is for,
the modules, how it works, every way to install it and its security
model, and a second page with the whole documentation (`docs/`). It is
for people who don't have Outpost yet, so it is **not part of the app on
the Pi**: no `module.json`, not in any image, not served by core.

```bash
npm run dev -w @outpost/landing      # http://localhost:5173
npm run build -w @outpost/landing    # static files in apps/landing/dist/
```

- Plain HTML (`index.html`) that reads fine without JavaScript;
  `src/main.ts` (with `src/common.ts`, shared by both pages) only adds the
  Outpost icons and line art, the theme button (it cycles through every
  Outpost theme), copy buttons for the commands and the version from the
  root `package.json`.
- `docs.html`: the project's documentation, the same Markdown files the
  app's Info screen shows, in the same order. `docs-plugin.ts` renders
  them at build time (`marked`) into the page's two placeholders: every
  page a `<section id="<page>">` (`installation/os-image`), headings
  `<page>--<heading>`, links between the docs pointing there and files
  outside `docs/` to GitHub. Without JavaScript the pages read one after
  the other; `src/docs.ts` shows one at a time
  (`docs.html#installation/os-image`). Link to a page from `index.html`
  as `docs.html#<page>`. `npm run dev` reloads when `docs/` changes.
- Built on the design system (`@outpost/ui`: tokens, self-hosted fonts,
  icons, illustrations, components); `src/landing.css` is layout only,
  tokens only, so every theme works.
- `base: "./"` (vite.config.ts): `dist/` works from any folder or sub path,
  e.g. GitHub Pages at `/<repo>/`. No request leaves the page.
- Keep it in line with the app: when a module, the install flow or the
  security model changes, update the matching section here too.
