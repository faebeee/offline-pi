# Architecture

Outpost is one app made of modules. One Podman Compose project runs one
container, **core**: it serves the web app, is the one API, and serves the
modules (Maps, Library, Network) as domains of its own. The Library's
`kiwix-serve` runs as core's child process.

## The picture

```text
browser ──> core :8080
            ├─ /                 apps/web (SPA; /maps, /library, ... are its routes)
            ├─ /api/<domain>/*   core's API, one Nest domain module per feature
            ├─ /api/docs         Swagger UI (/api/openapi.json)
            ├─ /socket.io        live updates, one namespace per domain
            ├─ /ui/              @outpost/ui
            └─ /svc/<module>/*   a module's raw files (maps: core itself;
                                 library: passed to kiwix-serve)
core ──spawn──> kiwix-serve :8082 (127.0.0.1, KNOWLEDGE_PORT)
core ──execFile──> pmtiles (map downloads) · kiwix-manage (library.xml) · iw (hotspot)
core ──libpod REST──> the user's podman.socket (its own container's state)
```

- Core listens on `PORT` (8080) at `BIND_ADDRESS`. `kiwix-serve` listens on
  `MODULES_BIND_ADDRESS` (127.0.0.1) on `KNOWLEDGE_PORT`.
- Every screen is part of the web app; the modules' logic is in core's
  domains, their data in their own `*_DIR` folders mounted into core.
- The browser only ever sees one origin: no CORS, no ports in links.
- Core uses host networking (`network_mode: host`). The rootless bridge
  network can get stuck after the host's network changes, and host
  networking avoids that; the Network domain also needs the host's Wi-Fi
  (`iw`, `/proc/net/arp`).

## Core: platform and domains

Core (`apps/core`, NestJS) has two parts:

| Part | Folder | What it holds |
|---|---|---|
| Platform | `src/platform/` | The shared kernel, no feature logic: module registry, `ModulesService` (installed, switched on, start/stop; `attach()` for a process a domain runs), `PodmanService`, `RuntimeService` (container state), `UpstreamService` (calling a module's process), passthrough, module folders and tools (`storage/module-dirs.ts`), OpenAPI, Socket.IO options, error filter, logging, serving the web app |
| Domains | `src/domains/<name>/` | One folder per feature: `modules`, `system`, `logs`, `info`, `maps`, `library`, `network`, `files`, `board`, `supplies`, `settings`, `diagnostics`. Each has its routes under `/api/<name>/` |

`src/app.module.ts` imports the platform and every domain module. How a
domain is laid out is in [Core API](03-core-api.md).

## Module registry

Core reads every `apps/*/module.json` when it starts. The core image copies
all manifests in at build time; in development core reads them from the
checkout (`APPS_DIR` overrides where). From the manifests come the home page
tiles, the nav (`GET /api/modules`), the upstream URL of a module with a
process (`http://MODULES_BIND_ADDRESS:<port from portEnv, else the
manifest's port>`, the Library) and the `/svc/` paths. A module is
installed when it is listed in `MODULES`. `"service": "core"` marks a
module core serves itself (`inCore`): Maps, Library and Network.

## Supervisor

`ModulesService` keeps which installed modules are switched **off**
(`CORE_DATA_DIR/modules.json`) and brings each into that state when core
starts (`reconcile`).

- A module core serves with a process of its own (the Library's
  `kiwix-serve`) is attached by its domain (`ModulesService.attach(id,
  { state, start, stop })`): the domain supervises the child (restart with
  backoff, a clean stop, its output in core's log) and the dashboard's
  start and stop call it. Maps and Network have no process: on while
  installed.
- A module with a container of its own (none today) would be started and
  stopped through the libpod REST API on the user's `podman.socket`
  (`src/platform/modules/podman.service.ts`; host path `PODMAN_SOCKET`,
  reached through the read-only `/hostfs` mount).
- Core has `restart: on-failure`, so Podman restarts a crash but not a
  stop; `podman-restart.service` (which starts only `restart: always`
  containers) is not used.

Start and stop are behind the `X-Pi-Monitor` header and an admin's
session.

## Accounts and login

Core checks a login before anything else: `authMiddleware`
(`src/platform/auth/`) answers `401` for every `/api/` and `/svc/` request
without a session, and `AuthIoAdapter` refuses Socket.IO connections
without one. Only the login screen's needs are open (`/api/auth/state`,
`setup`, `login`, `logout`, `/api/system/status` and the web app's own
files). Accounts (`users.json`) and sessions (`sessions.json`) are JSON
files in `CORE_DATA_DIR`. Each account is an `admin` or a `user`; control
actions are for admins. The scripts use a local admin token
(`CORE_DATA_DIR/cli.token`). Details: [Core API](03-core-api.md#accounts-and-admin-only-actions).

## Passthrough

Some things a module serves are not JSON: map tiles, fonts, sprites,
`.pmtiles` range requests, kiwix articles. For those, core forwards
`/svc/<module path>/` to the module's port
(`src/platform/passthrough/passthrough.ts`).

- It is read only: GET and HEAD, anything else gets `405`. The module
  containers trust every request that reaches them, so a change must go
  through a domain of core's API, where the login, the role and the CSRF
  header are checked. The browser's cookie and the scripts' token are not
  passed on to the module.
- It needs a login like the API (see [Core API](03-core-api.md)).
- It is installed before the body parser, so request bodies pass untouched.
- It streams both ways: range requests, SSE and large downloads are not
  buffered. WebSocket upgrades are piped too.
- `stripPrefix: true` forwards `/svc/maps/x` as `/x`. `false` keeps the
  prefix, for servers that support a URL root (kiwix runs with
  `--urlRootLocation=/svc/library`).
- Modules learn their public prefix from `X-Forwarded-Prefix`.

## Live updates

One Socket.IO server on core's port, one namespace per domain (`/system`,
`/maps`, `/logs`). A domain bridges its container's live feed (SSE
or WebSocket) onto its namespace, so the browser never connects to a
container. The events are typed in `packages/api-client/src/events.ts`.

## The web app

The web app (`apps/web`, React with TanStack Router and Query) is built into
core's image and served at `/` (`src/platform/web/web.ts`). Every page load
that asks for HTML and is not under `/api`, `/svc`, `/socket.io` or `/ui`
gets its `index.html`, so client-side routes such as `/library/catalog` survive a
reload. See [Web app](04-web-app.md).

## Host access

Core describes the Pi, not its container, so it runs with `pid: host`, mounts
`/` read-only at `/hostfs` (for `/sys`, mounted disks, Podman's state
database and socket) and maps the firmware mailbox (`VCIO_DEVICE`) for
`vcgencmd`. It runs as the container's root, which under rootless Podman is
your own unprivileged user.
