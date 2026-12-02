# Plan: Maps in core, process mode, portable bundle

> **Status (2026-12-02):** planned, nothing started.

## What it is

Outpost needs Podman today: every module runs in a container. This plan
makes it run on a computer where neither Podman nor Docker can be
installed, in three steps that each stand on their own:

1. **Maps in core**: the maps container becomes a domain of core, like
   Files and Board. One container (and one Node program) less.
2. **Process mode**: core runs the remaining modules either as containers
   (as now) or as plain child processes. Containers stay the default.
3. **Portable bundle**: per system a download with its own Node runtime,
   the built app and the few native tools, started by a small launcher.
   Unpack, start, done; no installation, no admin rights.

The Pi install with Podman stays as it is and remains the recommended way.
The bundle is for "a laptop or office PC where I can't install anything",
and for moving an Outpost to another computer by copying one folder.

## Decisions

| Question | Decision |
|---|---|
| Order | **Maps in core first** (M), then process mode (P), then the bundle (B). After M only the library (kiwix-serve) and network remain as modules. |
| Default runtime | **Containers.** `OUTPOST_RUNTIME=processes` selects process mode; the bundle sets it. |
| Places (POIs) storage | **A `JsonFile` store in `CORE_DATA_DIR`** (`places.json`, with `MAX_PLACES` and a `ByteBudget`), like notes and missions. TypeORM, `better-sqlite3` and the Postgres option go: no native Node modules left in core, which the bundle needs. The old SQLite file is read once with `node:sqlite` and kept as `offline-maps.db.migrated`. |
| Maps optional? | **No, always there** (like Files): the screen is empty until a region is downloaded. Costs about 15 MB (`pmtiles`) in core's image. |
| URLs | **Unchanged**: `/api/maps/*` and `/svc/maps/*` (tiles, fonts, sprites, `.pmtiles`). Core answers `/svc/maps/` itself instead of passing it through, so styles, the web app and paired outposts keep working. |
| Library downloads | **In core, for both runtimes**: core takes over what `knowledge.sh` does (selection, catalog, downloads, `library.xml`) and writes `KNOWLEDGE_CONTENT_DIR` itself. The library module only runs `kiwix-serve --monitorLibrary`. No more `podman exec`, one code path. Core's image gets `kiwix-manage` (it reads a ZIM's metadata into `library.xml`). |
| Network module in process mode | **Not available.** It needs Linux, `iw`, the hotspot and root helpers. Process mode shows it as "not available on this system", like a module whose `requires` is empty. |
| Bundle platforms | Linux x64 and arm64, macOS arm64 and x64, Windows x64. No Windows arm64 (no `kiwix-serve` build; x64 runs there through emulation). |
| Node in the bundle | **The official Node runtime as a folder** (`runtime/`), not a single executable (SEA): simpler to build, update and debug. Version pinned with its checksum, the same major as the images. |
| Bundle signature | **Open.** Options: (a) a signed `SHA256SUMS` with an Ed25519 key whose public half is in the launcher (verified with Node's `crypto`, nothing to install); (b) cosign keyless like the images, which needs `cosign` on the computer. (a) fits "nothing to install" but adds a key to guard in CI secrets. Decide in B4. |
| Process stats (CPU, memory) | Linux and macOS (`/proc`, `ps`); Windows shows none in the first version. |

## What's there today

- **Modules**: core starts containers through Podman's REST API
  (`platform/modules/podman.service.ts`, `modules.service.ts`), reading
  `apps/*/module.json`. Podman is also used by Logs
  (`domains/logs/infrastructure/container-logs.client.ts`), the System
  containers card (`platform/runtime/runtime.service.ts`,
  `platform/host/podman-db.ts`), Diagnostics and the library's commands
  (`domains/library/infrastructure/knowledge.commands.ts`:
  `podman exec outpost-knowledge knowledge fetch ...`).
- **Host readings**: core reads the host through `HOST_ROOT` (`/hostfs`, the
  host's `/` mounted read-only, `platform/host/host.ts`), plus `vcgencmd`
  through `/dev/vcio` on a Pi.
- **Maps container** (`apps/maps/backend`, about 4300 lines, NestJS, ESM,
  TypeORM on SQLite): regions (`.pmtiles` files, registry), tiles with range
  requests, styles, fonts and sprites (assets), downloads of regions
  (`pmtiles extract` through a range cache), imports, the place search
  index, places (POIs, with sync fields), jobs with an SSE stream, and a
  first-run `setup` (pmtiles CLI, fonts, sprites, Geofabrik index; run by
  `maps_post_build`, uses `unzip`). Core's domain maps talks to it through
  `UpstreamService` and bridges the job stream onto Socket.IO `/maps`;
  domain sync reads and applies places and regions through it.
- **Library container**: `kiwix-serve` plus `knowledge.sh` (686 lines of
  bash: selection, catalog, downloads with `aria2`, `xmlstarlet`,
  `kiwix-manage`, prune).
- **Core** has no native Node dependencies. It is CommonJS; the maps
  backend is ESM (`import.meta.url`).
- **Paths** core assumes: `APPS_DIR` (manifests), `INFO_DOCS_DIR` (docs),
  the web app's `dist/` next to core, `CORE_DATA_DIR`, `FILES_DIR`. All
  can be set by environment variables already.

## Overview after all three

```
containers (Pi, default)                 process mode (bundle, dev on a Mac)
core container                           outpost launcher
  ├─ domain maps (pmtiles in the image)    └─ core (Node, runtime/)
  ├─ library downloads (kiwix-manage)          ├─ domain maps (bin/pmtiles)
  └─ ModuleRunner: ContainerRunner             ├─ library downloads (bin/kiwix-manage)
       ├─ knowledge: kiwix-serve -M            └─ ModuleRunner: ProcessRunner
       └─ network (Python, iw)                      └─ bin/kiwix-serve -M  (child process)
```

## Sessions

### Part M: Maps in core

#### M1: Places in a core store

**Goal:** places (POIs) live in core, with the same API and sync behaviour.

**Tasks:**
- [ ] `domains/maps/infrastructure/places.store.ts` on `JsonFile`
  (`CORE_DATA_DIR/places.json`): create, update, delete, list by box,
  `changes(since)`, `applyRemote()` with tombstones, `stamp`, the same sync
  fields as now (`uid`, `origin`, HLC, `seq`). Port the logic of
  `apps/maps/backend/src/pois/pois.service.ts`; limits `MAX_PLACES`
  (20000, as sync allows today) and a `ByteBudget`.
- [ ] One-time migration at start: if `MAPS_DATA_DIR/offline-maps.db`
  exists and `places.json` doesn't, read it with `node:sqlite` (core's
  Node must be 22.13 or newer) and rename it to `.migrated`. Core needs
  `MAPS_DATA_DIR` mounted (compose) from this session on.
- [ ] Core's maps controller and domain sync use the store instead of
  `MapsClient` for places. The container's place routes stay until M4 but
  are no longer called.
- [ ] Tests: the store (limits, tombstones, merge), the migration from a
  small SQLite file made in the test.

**Done when:** places made before the update are there after it, new ones
sync with a paired outpost, and the container's database is no longer
written.

#### M2: Regions, tiles, styles and assets served by core

**Goal:** core serves everything under `/svc/maps/` itself.

**Tasks:**
- [ ] Mount `MAPS_DATA_DIR` and `MAPS_ASSETS_DIR` into core (compose,
  `module.json` `dirs` stay).
- [ ] Port the region registry, archives, tiles (range requests, the
  caching headers of today) and the style builder. Styles take the scheme
  and host from the request directly (`req.secure`, `Host`); the
  `x-forwarded-*` handling for maps goes.
- [ ] `/svc/maps/` is answered by core's maps domain (before the generic
  passthrough), behind the same login rule (`access()`), read only.
- [ ] Port the ESM bits (`import.meta.url` in `config/paths.ts`) to core's
  CommonJS; paths come from `MAPS_DATA_DIR` / `MAPS_ASSETS_DIR`.
- [ ] Tests: tile range requests, style URLs over http and https.

**Done when:** the map shows every region and the region list on http and
https, with the maps container stopped.

#### M3: Downloads, imports, search index and setup in core

**Goal:** every maps job runs in core.

**Tasks:**
- [ ] `pmtiles` in core's image (the Dockerfile stage moves from
  `apps/maps/Dockerfile`), path `MAPS_PMTILES_BIN` (default
  `/app/bin/pmtiles`, `bin/pmtiles` in process mode).
- [ ] Port jobs (records, progress, pause, resume, cancel), downloads with
  the range cache and partial downloads, imports and the place search
  index. Job progress goes straight onto Socket.IO `/maps` (no SSE bridge).
- [ ] CPU-heavy steps (search index build, geometry) in a
  `worker_threads` worker if they block the event loop for more than about
  50 ms on a Pi 5 (measure first); `pmtiles` already runs as a child
  process.
- [ ] Setup (fonts, sprites, Geofabrik index) as an action on the Maps
  screen and at first start when online, instead of `maps_post_build`;
  unzip with a small pure-JS library (no `unzip` binary).
- [ ] Partial downloads resume after a core restart, as they do now after
  a container restart.

**Done when:** a region downloads, pauses, resumes after restarting core
and appears on the map, and the place search finds a street in it, all
without the maps container.

#### M4: Retire the maps container

**Goal:** no maps container or image anywhere.

**Tasks:**
- [ ] `apps/maps/module.json`: `"service": "core"`, `"optional": false`,
  no `portEnv`/`port`/`health`; core's domain stops using
  `UpstreamService` for maps.
- [ ] Remove the compose service, `apps/maps/Dockerfile`, the images.yml
  matrices entry; add `maps` to `retired_modules` (`lib/modules.sh`), so
  `start.sh` removes the old container and images on existing installs.
- [ ] `lib/modules/maps.sh`: keep `maps_configure` (folders), drop
  `maps_post_build`. `MAPS_PORT` leaves `.env.example`.
- [ ] Move `apps/maps/backend` code that is now unused out of the repo;
  decide whether `packages/maps-shared` stays (web types) or folds into the
  api-client.
- [ ] Update check on the Pi: an update from the last version with the
  container keeps every region, place and partial download.

**Done when:** `./update.sh` on a Pi with regions and places moves to the
new version, `podman ps -a` shows no maps container, and everything from
M1 to M3 still works.

#### M5: Docs

- [ ] `apps/maps/README.md`, `docs/03-modules/02-maps.md`, the module
  tables (root README, overview), `AGENTS.md` (layout, the "Or inside
  core" examples), paths and ports, backup table (`places.json`).
- [ ] Changelog: Maps is part of core (one container less, faster start);
  places move to `places.json` by themselves.

### Part P: Process mode

#### P1: One interface for running modules

**Goal:** core no longer knows whether a module is a container. No change
in behaviour.

**Tasks:**
- [ ] `platform/modules/runner.ts`: `ModuleRunner` with `start`, `stop`,
  `state` (running, stopped, failed, unavailable), `logs(tail)`,
  `follow()`, `stats()`. `ContainerRunner` wraps today's `PodmanService`.
- [ ] `ModulesService` (reconcile, start, stop, status), `RuntimeService`
  (the containers card), Logs and Diagnostics use the runner. The System
  card's DTO gets `runtime: 'containers' | 'processes'`.
- [ ] Tests with a fake runner (reconcile, crash, stop while starting).

**Done when:** the Pi behaves exactly as before; core's tests run without
Podman.

#### P2: Library downloads in core

**Goal:** `knowledge.sh`'s work happens in core; the library module only
serves.

**Tasks:**
- [ ] `domains/library/application/library-files.service.ts`: the
  selection, the Kiwix catalog (`fast-xml-parser`, already a dependency),
  downloads with resume (`Range`) and the checksum from the catalog,
  free-space checks, atomic moves into `zim/`, prune, and `library.xml`
  rebuilt with `kiwix-manage`.
- [ ] `KNOWLEDGE_CONTENT_DIR` mounted read-write into core;
  `kiwix-manage` in core's image (`KNOWLEDGE_MANAGE_BIN`).
- [ ] The knowledge image only runs `kiwix-serve --library
  --monitorLibrary`; `knowledge.sh`, `aria2` and `xmlstarlet` go.
  `knowledge.commands.ts` (podman exec) goes.
- [ ] Status and progress as today (`sync-status.reader.ts` reads core's
  own state instead of the container's file).
- [ ] An update keeps half-finished downloads or starts them again.

**Done when:** choosing, downloading, updating and removing books work on
the Pi with the new image, and a download survives a restart of core.

#### P3: The process runner

**Goal:** `OUTPOST_RUNTIME=processes` runs the library as a child process.

**Tasks:**
- [ ] `module.json` gains a `process` block, e.g.
  `{ "command": ["${BIN}/kiwix-serve", "--library", "--monitorLibrary",
  "--port=${PORT}", "--address=127.0.0.1", "${KNOWLEDGE_CONTENT_DIR}/library.xml"],
  "platforms": ["linux", "darwin", "win32"] }`. Placeholders filled from
  `.env` and the manifest; never through a shell.
- [ ] `ProcessRunner`: spawn, restart on failure with backoff (at most 5
  times in 10 minutes, then failed, as `restart: on-failure` does),
  graceful stop (SIGTERM, then kill after 10 s; the process tree on
  Windows), logs into a ring buffer and a size-capped file
  `CORE_DATA_DIR/logs/<id>.log`, health by the manifest's `health` URL.
- [ ] A module without a `process` block, or not for this platform, is
  "not available on this system" (hidden like `requires`).
- [ ] Core stops its children when it stops (signals, `beforeExit`), and
  finds orphans from a crash by a pid file and stops them.
- [ ] Tests: start, crash and restart, stop, a missing binary.

**Done when:** on a Mac without Podman, `OUTPOST_RUNTIME=processes npm run
dev:core` serves the library from a downloaded book, and Logs shows
kiwix-serve's lines.

#### P4: Host readings without a container

**Goal:** System, Diagnostics and Connect show sensible values on Linux,
macOS and Windows in process mode.

**Tasks:**
- [ ] `HOST_ROOT=/` in process mode on Linux (the real `/proc`).
- [ ] Elsewhere: `os` (load, memory, CPUs, uptime) and `fs.statfs` (disk);
  temperature, power and throttling only where they exist.
- [ ] Diagnostics: no Podman checks in process mode; instead the binaries
  are there and executable, the port is free, the data folder writable.
- [ ] Connect lists the computer's addresses (works already); the hotspot
  parts stay hidden without the Network module.

**Done when:** System and Diagnostics show no errors on a Mac and on
Windows, only what doesn't exist there is missing.

#### P5: Binaries for development, docs

- [ ] `scripts/fetch-binaries.mjs <platform> <arch>`: `pmtiles`,
  `kiwix-serve`, `kiwix-manage` into `bin/`, versions and checksums pinned
  in `scripts/binaries.json` (the same versions as the images). Used by
  `npm run dev:core` and by the bundle.
- [ ] `AGENTS.md` (the runner, the `process` block, "never through a
  shell"), `docs/06-development/` (developing without Podman).

### Part B: Portable bundle

#### B1: Build a bundle

**Goal:** `npm run bundle -- linux arm64` makes a working folder.

**Tasks:**
- [ ] `scripts/bundle.mjs`: `turbo prune @outpost/core`, build,
  `npm ci --omit=dev`, then the layout:

  ```
  outpost/
    outpost, outpost.cmd   launcher (B2)
    runtime/               Node, official build, checksum-pinned
    app/                   core, web dist, manifests (apps/*/module.json), docs/
    bin/                   pmtiles, kiwix-serve, kiwix-manage
    outpost.env.example    the settings that make sense here
    data/                  created at first start
  ```

- [ ] Core finds everything through the existing variables (`APPS_DIR`,
  `INFO_DOCS_DIR`, web `dist/`), set by the launcher.
- [ ] Only modules with a `process` block for the platform are listed in
  `MODULES`.

**Done when:** the folder, copied to a clean machine of that platform,
starts with `runtime/bin/node app/apps/core/dist/main.js` and the web app
works.

#### B2: The launcher

**Goal:** one command for everything, on every system, without bash.

**Tasks:**
- [ ] `outpost` (sh) and `outpost.cmd` call `runtime/node launcher.js`.
- [ ] Commands: `start` (in the background, waits for the health check,
  prints the addresses and, on first run, the setup code), `stop`,
  `status`, `logs`, `users` and `users reset-password NAME` (through the
  loopback token, like `core_api`), `setup-code`, `open` (the browser).
  `start --foreground` for a terminal or a service.
- [ ] Settings in `outpost.env` next to it, read as `KEY=VALUE` literally
  (the rules of `load_env`); data in `./data` unless `OUTPOST_DATA_DIR`
  says otherwise. A lock file prevents two instances on one folder.
- [ ] Double-click on Windows (`outpost.cmd` with no arguments) starts it
  and opens the browser.

**Done when:** on Linux, macOS and Windows: start, log in, stop, start
again with the same data, reset a password.

#### B3: Start at login

**Goal:** `outpost autostart on|off|status`, without admin rights.

**Tasks:**
- [ ] Linux: a systemd user unit (and a hint about lingering).
- [ ] macOS: a LaunchAgent in `~/Library/LaunchAgents`.
- [ ] Windows: a Task Scheduler task "at log on" (`schtasks`, current
  user).
- [ ] Moving the folder: `autostart on` again rewrites the path; `status`
  warns when the entry points elsewhere.

**Done when:** after a restart and login, Outpost is up on each system.

#### B4: CI and releases

**Goal:** every release has the five bundles, checked and signed.

**Tasks:**
- [ ] Workflow job per platform on a matching runner (Linux x64 and arm64,
  macOS arm64 and x64, Windows x64): build, then a smoke test (start, first
  run with the setup code, `GET /api/auth/state`, a book from a tiny test
  ZIM, stop).
- [ ] Archives: `tar.gz` for Linux and macOS, `zip` for Windows; size
  budget (target under 150 MB packed) checked in CI.
- [ ] Decide and build the signature (see Decisions), attach the bundles
  and `SHA256SUMS` to the GitHub Release.
- [ ] `docs/06-development/10-releases.md` describes it.

**Done when:** a test tag produces a release with five bundles whose
signatures check out, and each one starts on a clean machine.

#### B5: Updates and the user guide

**Goal:** a bundle can be updated, online and offline, and people know
what to expect.

**Tasks:**
- [ ] `UpdateService` knows the runtime: the banner says `outpost update`
  (or which file to download) instead of `./update.sh`.
- [ ] `outpost update [--file outpost-<version>-<platform>.zip]`: downloads
  or takes the file, checks the signature, swaps `runtime/`, `app/` and
  `bin/` (the old ones kept as `*.previous` for `outpost rollback`), keeps
  `data/` and `outpost.env`, restarts.
- [ ] `docs/02-installation/`: a page "Without containers (portable)":
  download, start, the first-start warnings (Windows SmartScreen: More
  info, Run anyway; macOS: right-click, Open, or `xattr -dr
  com.apple.quarantine outpost/`; the firewall asking whether other devices
  may connect: allow), what isn't available (hotspot, Network, Pi
  readings), moving it to another computer.
- [ ] Changelog: the portable download.

**Done when:** an older bundle updates to a newer one from a file without
internet, and rolls back.

## Risks and open points

- **Isolation:** in process mode `kiwix-serve` and `pmtiles` run as the
  user, without a container around them. They only read files Outpost
  downloaded and listen on loopback; the passthrough rules (read only,
  `svcCsp`) stay. Say so in the docs.
- **Core's event loop** carries the maps jobs after M3: measure on a Pi 5
  with a large region before deciding on workers.
- **Core's image** grows by `pmtiles` and `kiwix-manage` (about 25 MB);
  the maps image (about 250 MB) goes.
- **File ownership:** core writes `MAPS_DATA_DIR` and
  `KNOWLEDGE_CONTENT_DIR` from M2 and P2. Core runs rootless as the host
  user, the maps container ran with `keep-id` as the same user: check on a
  Pi with existing data, and on exFAT drives (no chmod).
- **Windows:** long paths, file locks while a file is open (atomic renames
  of `library.xml` and `.pmtiles` while served), antivirus scanning large
  downloads. Test early, in P3.
- **Unsigned programs:** without paid code signing (Windows) and Apple
  notarization, every bundle shows a first-start warning. Worth revisiting
  if the bundle is used widely.
- **Paired outposts** of an older version keep working: URLs and the sync
  wire format don't change in M.
