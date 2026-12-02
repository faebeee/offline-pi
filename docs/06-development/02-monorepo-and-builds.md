# Monorepo and builds

The code is one Turborepo monorepo on npm workspaces. Every module is an app
in `apps/`, shared code lives in `packages/`, and there is one lockfile for
everything.

## Workspaces

The root `package.json` declares the workspaces `apps/*` and `packages/*`.

| Workspace | Folder | What it is |
|---|---|---|
| `@outpost/core` | `apps/core` | The API, the modules (Maps, Library, Network), passthrough and supervisor (NestJS) |
| `@outpost/web` | `apps/web` | The web app (Vite, React, TanStack) |
| `@outpost/ui` | `packages/ui` | Outpost design system (plain CSS and JS, no build) |
| `@outpost/api-client` | `packages/api-client` | Client generated from core's OpenAPI |
| `@outpost/maps-shared` | `packages/maps-shared` | Shared map types and limits (used by the web app) |

Rules:

- Workspaces depend on each other with `"*"`, for example
  `"@outpost/ui": "*"`.
- Run `npm install` once at the root. Never add a lockfile inside a
  workspace; `package-lock.json` at the root is the only one.
- Modules without a JS build (network: Python; knowledge: kiwix) live in
  `apps/` without a `package.json`.
  npm and Turborepo ignore them.
- Core depends on the web app, so building core builds the web app first.
  The web app's packages are all `devDependencies` (Vite bundles them), so
  core's runtime image doesn't install them.

## Tasks

`turbo.json` defines three tasks. Each depends on `^build`, so the
workspaces a package depends on are built first.

| Task | Output | Notes |
|---|---|---|
| `build` | `dist/` | Cached by Turborepo |
| `typecheck` | | `tsc --noEmit` |
| `dev` | | Not cached, persistent (watch mode) |

## Root scripts

Run these from the project root.

| Command | What it does |
|---|---|
| `npm run build` | Build every workspace |
| `npm run typecheck` | Typecheck every workspace |
| `npm run dev:core` | Build and run core on `:8080` |
| `npm run dev:web` | Vite dev server for the web app on `:5173` |
| `npm run api:gen` | Build core, write `packages/api-client/openapi.json`, regenerate the client |

Any workspace's dev task also works with
`npx turbo run dev --filter=<workspace>`.

## Images

Every image builds with the **repo root as context**: `compose.yml` uses
`context: .` and `dockerfile: apps/<name>/Dockerfile`. So a Dockerfile can
use `packages/*` directly, and `COPY` paths start at the root
(`COPY apps/<name>/app/ app/`).

Node images follow the same stages (see `apps/core/Dockerfile`):

1. **prune**: `turbo prune <workspace> --docker` cuts the monorepo down to
   the workspace and what it depends on. `out/json/` holds only the
   `package.json` files, `out/full/` the sources.
2. **build**: `npm ci` on `out/json/` (a cached layer while dependencies
   don't change), then the sources from `out/full/` and
   `turbo run build --filter=<workspace>`.
3. **runtime**: `npm ci --omit=dev --workspace <workspace>` and the built
   `dist/` folders only.

Core's image also copies every `apps/*/module.json` (the module manifests)
and the built web app. Other images use a pinned upstream base (kiwix-serve
for knowledge, Python for network).

### Published images

`.github/workflows/images.yml` builds every image for amd64 and arm64 on
each push to `main` and each `v*` tag, each architecture on a native GitHub
runner with Podman, and pushes `ghcr.io/<owner>/outpost-<service>` with the
tags `sha-<commit>` (always), `main`, and `<version>` + `latest` for a
release. `install.sh`, `start.sh` and `update.sh` download the images
tagged with the checkout's commit (`lib/images.sh`) and build only when
there are none: a fork without the workflow, an unpushed commit, local
changes, `--build` or `OUTPOST_BUILD=true`. So a Dockerfile must build from
the checkout alone.

The packages on ghcr.io must be **public**, or a Pi can't download them:
once per image, after its first push, GitHub > Packages >
`outpost-<service>` > Package settings > Change visibility.

### .dockerignore

Because the context is the whole repo, the root `.dockerignore` keeps it
small. It must exclude every data directory (`data`, `apps/*/data`, ZIM
files, map assets), `node_modules`, `dist`, `.env` and things no image needs
(`lib`, `host`, `*.sh`). Add a module's data paths there when you add one.

## Local development

```bash
npm install          # once, at the root
npm run dev:core     # core on :8080
npm run dev:web      # web app on :5173, proxies /api, /socket.io, /svc, /ui to core
```

Open `http://localhost:5173`. Changes in `apps/web` reload at once; changes
in core need a restart of `dev:core`.

- Core reads Linux `/proc` and `/sys` for the System screen, so that screen
  needs a Linux host.
- Maps, Library and Network run inside core. To try them, list them in
  `MODULES` and point core at their folders and tools, for example
  `MODULES=maps,knowledge MAPS_DATA_DIR=./data/maps PMTILES_BIN=/path/to/pmtiles
  KIWIX_SERVE_BIN=/path/to/kiwix-serve KIWIX_MANAGE_BIN=/path/to/kiwix-manage
  npm run dev:core` (macOS builds: go-pmtiles and kiwix-tools releases).
  The variables are in `apps/core/src/platform/storage/module-dirs.ts`.
- `CORE_URL` points the dev server at another core, for example the Pi:
  `CORE_URL=http://raspberrypi.local:8080 npm run dev:web`.
- To test the real images, run `./start.sh`: with local changes it builds
  them (tag `sha-<commit>-local`).
