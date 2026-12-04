# Paths and ports

Everything Outpost offers is on one origin: core on `PORT` (default
`8080`). The browser never talks to a module directly. This page lists what
lives under which path, which internal ports the modules use, and where
their data and logs are.

## Paths on core

| Path | What it is |
|---|---|
| `/` | The web app (`apps/web`). Every other page load that asks for HTML gets its `index.html`, so client-side routes and reloads work. |
| `/api/<domain>/...` | Core's REST API, one domain per feature. See [API](03-api.md). |
| `/api/docs` | Swagger UI for the API. |
| `/api/openapi.json` | The OpenAPI document. |
| `/socket.io` | Live updates over Socket.IO, one namespace per domain. |
| `/svc/<module>/...` | Streaming passthrough to a module's container, for raw files. |
| `/ui/` | The Outpost design system package (`packages/ui`) as static files. |

The paths `/api`, `/svc`, `/socket.io` and `/ui` are never routes of the web
app. Everything under `/api`, `/svc` and `/socket.io` needs a login, except
what the login screen needs (see [API](03-api.md#login-and-control-headers)).

## Screens

| Screen | Path | Module id | Data from |
|---|---|---|---|
| Home | `/` | | core |
| Maps | `/maps` | `maps` | core (`MAPS_DATA_DIR`, `MAPS_ASSETS_DIR`, places in `CORE_DATA_DIR/places.json`) |
| Library | `/library`, `/library/catalog`, `/library/read` | `knowledge` | core (`KNOWLEDGE_CONTENT_DIR`) and the `kiwix-serve` it runs |
| Network | `/network` | `network` | core (`NETWORK_DATA_DIR`, `iw`, the DHCP leases) |
| Assistant | `/assistant` | `assistant` | the host's Ollama (`ASSISTANT_OLLAMA_URL`); the chat over Socket.IO `/assistant` |
| Files | `/files` | `files` | core (`FILES_DATA_DIR`) |
| Board | `/board` | `board` | core (`CORE_DATA_DIR/board.json`) |
| Supplies | `/supplies` | `supplies` | core (`CORE_DATA_DIR/supplies.json`) |
| Notes | `/notes` | `notes` | core (`CORE_DATA_DIR/notes.json`) |
| Missions | `/missions` | `missions` | core (`CORE_DATA_DIR/missions.json`); the map from Maps |
| System | `/system` | `system` | core |
| Logs | `/logs` | `logs` | core |
| Info | `/info`, `/info/<chapter>/<page>` | `info` | core |
| Settings | `/settings` | `settings` | core (reads `.env` through the read-only host mount) |
| Diagnostics | `/diagnostics` | `diagnostics` | core (reads the host through the read-only host mount) |
| Users | `/users` | `users` | core (`CORE_DATA_DIR/users.json`); admins only |
| Sync | `/sync` | `sync` | core (`CORE_DATA_DIR/sync/`); admins only |

The screens are routes of the one web app. The last column says where the
data behind the screen comes from. The user guide for each screen is in
[Modules](../03-modules/README.md).

## Passthrough

The raw files of a module are under `/svc` plus its `path` from
`module.json`. Core answers them itself, or passes them to the process
behind the module, streaming in both directions, so range requests
(`.pmtiles`), WebSockets and large downloads pass unbuffered.

| Path | Answered by | Used for |
|---|---|---|
| `/svc/maps/x` | core (domain maps) | Tiles, fonts, sprites, `.pmtiles` range requests |
| `/svc/library/x` | `kiwix-serve` at `http://127.0.0.1:8082/svc/library/x` (core's child process) | kiwix articles and its viewer |

The library keeps its prefix (`stripPrefix: false` in its manifest), because
`kiwix-serve` runs with `--urlRootLocation=/svc/library` and its links point
there. A stopped Library answers `503`; a path under `/svc/` that matches no
installed module answers `404`.

## Socket.IO namespaces

| Namespace | Domain |
|---|---|
| `/system` | System: snapshots of the Pi |
| `/maps` | Maps: job progress |
| `/assistant` | Assistant: the chat (questions in, answers streamed back) |
| `/logs` | Logs: lines of a followed source |

The events of each namespace are listed in [API](03-api.md#live-updates).

## Ports and containers

Outpost is one container, core, with host networking. Every screen is
served by it; Maps, Library and Network are chosen at install like before,
but have no container of their own. For the Library, core runs
`kiwix-serve` as a child process on `MODULES_BIND_ADDRESS` (`127.0.0.1`),
so only core is reachable from the network.

| Service or process | Container | Image | Port variable | Default port | Listens on |
|---|---|---|---|---|---|
| `core` | `outpost-core` | `outpost-core` | `PORT` | `8080` | `BIND_ADDRESS` |
| `kiwix-serve` (Library) | inside `outpost-core` | | `KNOWLEDGE_PORT` | `8082` | `127.0.0.1` |
| `core`, discovery (multicast DNS) | `outpost-core` | `outpost-core` | | UDP `5353` | 224.0.0.251 on every network interface, shared with the system's avahi; off with `SYNC_DISCOVERY=false` or `BIND_ADDRESS=127.0.0.1` |

Updating from a version with the `outpost-maps`, `outpost-knowledge` and
`outpost-network` containers removes them and their images; the data
folders stay as they are.

Images are `<OUTPOST_REGISTRY>/<image>:sha-<commit>`, for example
`ghcr.io/faebeee/outpost-core:sha-a1b2c3d`: the version of the checkout,
downloaded from the registry or built locally (`-local` is added when the
checkout has local changes).

The Compose project is always called `outpost`, whatever the folder of
the checkout is called. Every container, core included, has
`restart: on-failure` (a crash is restarted). At boot the systemd user unit
`outpost.service` starts core, which starts the Library's `kiwix-serve` if
it is installed and switched on.

## Health checks

| Container | Checks |
|---|---|
| core | `GET /api/system/status` |
| maps | `GET /api/status` |
| knowledge | `GET /svc/library/` |
| network | `GET /api/status` |

## Data directories

Each `*_DIR` on the host is bind-mounted into a container. Relative paths
are relative to the project folder.

| Variable | Host default | Inside the container |
|---|---|---|
| `CORE_DATA_DIR` | `./data/core` | core: `/app/data` |
| `MAPS_DATA_DIR` | `./data/maps` | maps: `/app/apps/maps/data` |
| `MAPS_ASSETS_DIR` | `./data/maps-assets` | maps: `/app/apps/maps/assets` |
| `KNOWLEDGE_CONTENT_DIR` | `./data/knowledge` | knowledge: `/data` |
| `NETWORK_DATA_DIR` | `./data/network` | network: `/app/data` |
| `FILES_DATA_DIR` | `./data/files` | core: `/app/files` |

Core also mounts the host's `/` read-only at `/hostfs` (for `/sys`, the
mounted disks, Podman's state database and its API socket) and maps
`VCIO_DEVICE` to `/dev/vcio_gencmd`. Network mounts `NETWORK_LEASES_PATH`
(`/var/lib/NetworkManager`) read-only at `/leases` for the hotspot's DHCP
leases.

## Log files

| File | Written by | Contains |
|---|---|---|
| `install.log` | `./install.sh` | The full output of every step: builds, downloads, compose. Emptied at the start of each run. The `start.sh` it runs at the end appends to it. |
| `start.log` | `./start.sh` on its own | The full output of the build and compose steps. Emptied at the start of each run. |

Both are in the project folder. The scripts only show a progress line and,
on failure, the last lines of the log. The containers' own logs are on the
Logs screen and in `./manage.sh logs [module]`.
