# core: the API, the passthrough and the module supervisor

core is the part of Outpost that always runs and the only one the LAN
reaches (`PORT`, 8080). It is **the one API** of Outpost: one NestJS
domain module per feature. Maps, Library and Network are domains of core
too (their data in their own `*_DIR` folders, mounted into core); for the
Library it runs `kiwix-serve` as a child process. It serves:

- `/`: the **web app** ([`apps/web`](../web/README.md)), every screen of
  every module: home (tiles and on/off switches), `/system` (the System
  module, below), `/logs` (the Logs module, [`apps/logs`](../logs/README.md)), `/maps`, `/library`, ... (client-side routes; page loads get
  its `index.html`);
- `/api/<domain>/`: the API (table below), Swagger UI at `/api/docs`, the
  document at `/api/openapi.json`;
- `/socket.io`: live updates, one Socket.IO namespace per domain;
- `/svc/<module>/`: a module's raw files: map tiles, fonts and `.pmtiles`
  range requests (answered by the maps domain), kiwix articles (a
  streaming passthrough to `kiwix-serve` on loopback, WebSockets
  included). A stopped Library gets `503` (page loads are sent to its
  screen, which offers START);
- `/ui/`: the shared Outpost package.

Every `/api/` and `/svc/` request and every Socket.IO connection needs a
login (see [Accounts](#accounts)); the web app's own files load without one
so the login screen can show.

Built with NestJS and Socket.IO; fully offline: no CDN, no external fonts or
chart libraries.

## Modules and start/stop

core reads the module manifests (`apps/*/module.json`; its Dockerfile copies
every one into the image, in development it reads the checkout) for the home page, the nav
(`/api/modules`), the upstream URL of each domain and the passthrough. Installed = listed in `MODULES` (`.env`).

The modules switched off are kept in `CORE_DATA_DIR/modules.json`. When
core starts (after `./start.sh`, or at boot through `outpost.service`) it
brings every installed module into that state. Maps and Network have no
process of their own: on while installed. The Library's domain supervises
`kiwix-serve` (`ModulesService.attach`): it starts it when switched on,
restarts a crash with backoff (at most 5 times in 10 minutes), stops it
cleanly, and logs its output with core's.

core reads its own container's state through the Podman REST API on your
user's `podman.socket` (`PODMAN_SOCKET`, detected by `install.sh`), reached
through the read-only `/hostfs` mount. A future module with a container of
its own would be started and stopped through it.

Only admins can switch modules (see [Accounts](#accounts)), and a switch
needs an `X-Pi-Monitor: 1` header so other web pages can't trigger it; set
`BIND_ADDRESS=127.0.0.1` to keep Outpost on the Pi.

## Accounts

Every user of Outpost has an account with a role, `admin` or `user`
(user guide: [docs/03-modules/14-users.md](../../docs/03-modules/14-users.md),
the screen: [`apps/users`](../users/README.md)).

- `src/platform/auth/`: `UsersStore` (`CORE_DATA_DIR/users.json`, scrypt
  hashes in `password.ts`), `SessionsStore` (`sessions.json`, SHA-256 of
  each session token), `AuthService.resolve()` (cookie or bearer token to
  a `SessionUser`), `authMiddleware` (401 for `/api/` and `/svc/` without
  a session, except the public list), `AuthIoAdapter` (the same for
  Socket.IO), `@CurrentUser()`.
- Sessions: the httpOnly, SameSite=Strict cookie `outpost_session`, 30
  days, kept across restarts.
- At start core writes a random local admin token to
  `CORE_DATA_DIR/cli.token`; `core_api` in `lib/modules.sh` sends it as
  `Authorization: Bearer`, so `./manage.sh` works without a login.
- `users.json`, `sessions.json` and `cli.token` are mode 600.
- Control actions call `assertControl(piMonitor, user)`
  (`src/platform/http/control-guard.ts`): CSRF header plus an admin,
  otherwise 403 `Only an admin can do this.`

## The System module

What it shows:

| Card | Readings |
|---|---|
| **Health banner** | One summary line: under-voltage or throttling now or since boot, high temperature, nearly full disks, low input voltage |
| **Temperature** | CPU temperature (with severity), RP1 I/O chip and other hwmon sensors, fan RPM/PWM if a fan is fitted, soft temperature limit |
| **Power** | 5 V input voltage (Pi 5 PMIC `EXT5V`), core voltage, board power in W, PSU max current negotiated via USB-PD, USB current limit (600 mA / 1.6 A), USB over-current, raw `get_throttled` flags, every PMIC rail |
| **CPU** | Total and per-core usage, per-core frequency, load average, frequency capping/throttling |
| **Memory** | RAM used/available, swap |
| **Storage** | Every mounted block device (SD card, SSD, boot partition) with free space, disk read/write throughput |
| **Network** | Per-interface throughput, Wi-Fi signal, IP addresses |
| **Apps & containers** | Every Podman container (running and stopped) with its module, state, health check result, path or ports, uptime, CPU and memory; START/STOP per module |
| **Connections** | Ports open on the Pi and who listens on them, active TCP connections (direction, remote address, local port, app/process), counts per state; loopback hidden by default |
| **System** | Hostname, model, OS, kernel, uptime, process count |
| **Power events** | Log of when under-voltage/throttling started and ended |

Temperature, input voltage, CPU, memory and network have charts for the
last 15 minutes or the last 24 hours (one point per minute; the voltage chart
keeps each minute's *lowest* value so short dips stay visible). The 24 h
history and the event log survive restarts (`CORE_DATA_DIR/history.json`).

## Configuration

Set in the root `.env` (see the root README); the ones specific to core:

| Variable | Default | Description |
|---|---|---|
| `PORT` / `BIND_ADDRESS` | `8080` / `0.0.0.0` | Where Outpost is reachable. |
| `CORE_DATA_DIR` | `./data/core` | `history.json` (24 h history + power events, < 1 MB), `modules.json`, the Board, Supplies and the accounts (`users.json`, `sessions.json`, `cli.token`). |
| `SAMPLE_INTERVAL_MS` | `2000` | How often the Pi is sampled and pushed to dashboards (min 500). Containers and connections refresh every 5 s. |
| `CORE_LOG_LEVEL` | `log` | Least severe level core logs: `verbose`, `debug`, `log`, `warn`, `error`, `fatal`. |
| `PODMAN_GRAPH_ROOT` | from `podman info` | Host path of Podman's storage, whose `db.sql` lists the containers. Empty = search the default locations. |
| `PODMAN_SOCKET` | from `podman info` | Host path of your Podman API socket (module start/stop). |
| `VCIO_DEVICE` | `/dev/vcio_gencmd` | Firmware mailbox for `vcgencmd` (`/dev/null` if not a Pi). |

The last three are detected by `install.sh` on every run. The voltage and
throttle readings need your user in the `video` group (default on Pi OS).
core also gets the whole `.env` (`env_file`), because module manifests refer
to module settings (ports, `requires`).

### How the container sees the host

The metrics have to describe the Pi, not the container, so the service runs
with:

- `network_mode: host`: `/proc/net/dev` and the IP addresses are the Pi's.
- `pid: host`: the process count and `/proc/1/mounts` (the host's mount
  table, used to find disks) are the Pi's.
- `/` mounted read-only at `/hostfs`: `/sys` (temperatures, hwmon, CPU
  frequency, device tree with the PSU current), `/etc/os-release`, and every
  mounted filesystem for `statfs`. Podman masks `/sys/firmware` in the
  container's own `/sys`, which is why the host copy is used.
- the firmware device mapped to `/dev/vcio_gencmd`, plus
  `group_add: keep-groups` so the container keeps your `video` group.

The containers card reads Podman's own state database (`db.sql`, read-only,
Podman 4.8+) and each container's `healthcheck.log` through `/hostfs`, and
CPU/memory from the container's process tree in `/proc`. Connections come from `/proc/net/tcp{,6}`;
sockets of root-owned daemons (e.g. sshd) can't be attributed to a process,
so they are labelled by well-known port instead.

The container runs as its root user, which under rootless Podman is your own
unprivileged user on the host.

## API

The full, typed contract is the OpenAPI document (`/api/docs` on a running
core, or `packages/api-client/openapi.json`). By domain:

| Domain | Endpoints | Live (Socket.IO namespace) |
|---|---|---|
| modules | `GET /api/modules`; `POST /api/modules/:id/start` / `stop` (header `X-Pi-Monitor: 1`; admins only) | |
| auth | `GET /api/auth/state`; `POST /api/auth/setup`, `login`, `logout`, `password` | |
| users | `GET /api/users`, `POST /api/users`, `PATCH /api/users/:id`, `DELETE /api/users/:id` (admins only) | |
| system | `GET /api/system/status` (healthcheck: 200 while samples are fresh), `snapshot`, `history` | `/system`: `init` on connect, then `snapshot` per sample |
| logs | `GET /api/logs/sources`, `GET /api/logs/:source?tail=` (`core` or a module id) | `/logs`: send `follow` / `unfollow` with a source, get `entries` (batches), `followError` |
| maps | `GET /api/maps/status`, `regions`, `places?q=`, `jobs`, `jobs/:id`, `pois`, `styles/:name?theme=`; `POST setup`, `downloads`, `downloads/:id/confirm`, `pois`; `PATCH pois/:id`; `DELETE regions/:name`, `jobs/:id`, `pois/:id` | `/maps`: send `watchJob` / `unwatchJob`, get `job` |
| library | `GET /api/library/books`, `search?q=&lang=|bookId=`, `sync` (background download status, read from `KNOWLEDGE_CONTENT_DIR/.cache/sync.json` through the host mount) | |

A module that is not running answers `503` with `Retry-After`, one that is
not installed `404`.

## Development

From the repo root (core is the workspace `@outpost/core`):

```sh
npm install         # once, every workspace
npm run dev:core    # builds and serves on :8080 (needs Linux /proc and /sys)
```

Maps, Library and Network are domains of core: list them in `MODULES` and
give core their folders (`MAPS_DATA_DIR`, `KNOWLEDGE_CONTENT_DIR`,
`NETWORK_DATA_DIR`, ...) and tools (`PMTILES_BIN`, `KIWIX_SERVE_BIN`,
`KIWIX_MANAGE_BIN`, `IW_BIN`), see `src/platform/storage/module-dirs.ts`.
For example `MODULES=maps PMTILES_BIN=/path/to/pmtiles npm run dev:core`
(the manifests come from `apps/*/module.json`; `APPS_DIR` overrides where
they are read). The web app runs next to it with `npm run dev:web`.

After changing the API (a DTO, a controller), regenerate the client:
`npm run api:gen` at the root (see
[`packages/api-client`](../../packages/api-client/README.md)).

Code layout (domain-driven; how to add a domain: root `AGENTS.md`):
- `src/platform/`: the shared kernel, no feature logic.
  - `modules/`: `registry.ts` loads the manifests, `modules.service.ts`
    keeps the desired state and reconciles, `podman.service.ts` talks to the
    socket.
  - `runtime/`: `runtime.service.ts` reads Podman's state DB and the TCP
    sockets; `host/`: `/proc` and Podman DB readers.
  - `upstream/`: `UpstreamService` / `UpstreamClient`, how a domain calls
    its container (errors mapped to 404/503/upstream status), SSE reader.
  - `passthrough/passthrough.ts`: `/svc/<module>/`.
  - `auth/`: accounts, sessions, `authMiddleware`, `AuthIoAdapter`,
    `@CurrentUser()` (see [Accounts](#accounts)).
  - `storage/json-file.ts`: `JsonFile`, atomic JSON files (optional file
    mode).
  - `openapi/`, `realtime/`, `http/` (error filter, `control-guard.ts`), `web/` (serves `apps/web`).
- `src/domains/<name>/` (`modules`, `system`, `maps`, `library`,
  `network`, ...): `api/` controllers, `application/` use cases,
  `infrastructure/` container clients and mappers, `domain/` DTO classes
  (the contract), `<name>.events.ts` Socket.IO namespace.
  - `system/application/`: `collector.service.ts` reads `/proc`, `/sys` and
    `vcgencmd`; `history.service.ts` keeps the ring buffers and the event
    log.
- `src/openapi-emit.ts`: writes the OpenAPI document without starting core.
- `/ui/` is the workspace [`@outpost/ui`](../../packages/ui/README.md)
  (`packages/ui`), a dependency of core, served straight from where it
  resolves (`src/main.ts`).
