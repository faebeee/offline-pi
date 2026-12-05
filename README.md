# Outpost

> **Documentation:** [`docs/`](docs/README.md), plain Markdown in chapters,
> also shown in the app under **Info** (`/info`). Start there; it works
> without the app too.
>
> **Version:** see `version` in `package.json`; what changed is in the
> [changelog](docs/07-changelog.md) (also under **Info**).

One self-hosted app for a Raspberry Pi that keeps working without internet:
offline maps, an emergency-knowledge library, shared files, a notice board
and a supplies list, plus a dashboard for the Pi itself. Everything is reached on
one port, in one UI, and runs fully offline once set up (no CDN, no runtime
downloads).

## Modules

Core always runs; the other modules are chosen at install and switched on
and off on the System screen.

| Module | Screen | API | Internal port | Description |
|---|---|---|---|---|
| Home | `/` | `/api/modules` | | Every installed module as a tile, with on/off switches. |
| [System](apps/core/README.md) (core) | `/system` | `/api/system` | `8080` (public) | Realtime Pi dashboard: temperature, input voltage, throttling, PSU limits, CPU, memory, storage, network, containers and connections. Core is also the API of every module and starts/stops them. |
| [Logs](apps/logs/README.md) (core) | `/logs` | `/api/logs` | | Log lines of core and every installed module, live, filterable by level and text, downloadable, for debugging. |
| [Info](apps/info/README.md) (core) | `/info` | `/api/info` | | This project's documentation ([`docs/`](docs/README.md)), rendered from the Markdown files, with chapters and search. |
| [Settings](apps/settings/README.md) (core) | `/settings` | `/api/settings` | | Every setting of the Pi, read only: the `.env` values with their meaning and default, the data folders with their drive, free space and size. |
| [Diagnostics](apps/diagnostics/README.md) (core) | `/diagnostics` | `/api/diagnostics` | | Troubleshooting: checks every part of Outpost (modules running and answering, data folders mounted, writable and not full, the USB drive, power, temperature, memory, clock) and says what to do about each problem. |
| [Users](apps/users/README.md) (core) | `/users` | `/api/users`, `/api/auth` | | The accounts that can log in, with their role (admin or user); admins only. Login and first-run setup for the whole app. |
| [Connect](apps/connect/README.md) (core) | `/connect` | `/api/connect` | | QR codes to get a phone onto the Wi-Fi and Outpost, a printable poster, and HTTPS: core's own certificate, limited to local addresses, to install on phones. Installing Outpost as an app. |
| [Notes](apps/notes/README.md) (core) | `/notes` | `/api/notes` | | Nested notes with simple formatting (Tiptap editor), for every account; single notes can be shared with paired outposts. |
| [Missions](apps/missions/README.md) (core) | `/missions` | `/api/missions` | | Mission planning: briefing, waypoints on the offline map, timetable, team, checklist, comms and risks; printable; single missions can be shared with paired outposts. |
| [Sync](apps/sync/README.md) (core) | `/sync` | `/api/sync` | | Share board posts, supplies, files, map regions and books with another outpost: paired devices over the network, or bundles on a USB drive. Admins only. |
| [Maps](apps/maps/README.md) (core) | `/maps` | `/api/maps` | | Self-hosted vector maps: download a region once, then pan, zoom and search with no internet connection. |
| [Assistant](apps/assistant/README.md) (core) | `/assistant` | `/api/assistant` | | Ask a language model through the Ollama installed on the Pi, without internet; only its models are listed. Shown once `./install.sh` found Ollama and you said yes. |
| [Network](apps/network/README.md) (core) | `/network` | `/api/network` | | Who is on the Pi's Wi-Fi hotspot: MAC address, vendor (offline IEEE registry), IP, hostname, signal, traffic; block and unblock devices, switch the hotspot on and off (through the host helper [`host/network-guard`](host/network-guard)). |
| [Files](apps/files/README.md) (core) | `/files` | `/api/files` | | A shared folder for everyone on the Pi's network: upload, download, folders, rename; uploads and downloads stream through `/api/files/raw/`. |
| [Board](apps/board/README.md) (core) | `/board` | `/api/board` | | Notice board: notices, needs, offers and check-ins; needs and offers can be marked done. |
| [Supplies](apps/supplies/README.md) (core) | `/supplies` | `/api/supplies` | | The household's emergency stock: what, how much, where, best-before dates; warns about expired, expiring and low items and says how many days the water lasts. |
| [Library](apps/knowledge/README.md) (core) | `/library` | `/api/library` | `8082` (`kiwix-serve`, run by core) | Offline Wikipedia, medical and survival guides via `kiwix-serve`; you choose the books on the Library screen, core downloads them. |

Outpost is one container, core. Maps, Library and Network are still
chosen at install, but core serves them; for the Library it runs
`kiwix-serve` on `127.0.0.1` only. The LAN sees just `PORT` (8080), where
core serves the one web app ([`apps/web`](apps/web/README.md)), the one API
(`/api/<domain>/`, Swagger UI at `/api/docs`) and the modules' raw files
(`/svc/<module>/`: map tiles, kiwix articles).

[`host/hotspot-pi`](host/hotspot-pi) is a host-level extra (no container):
join a known Wi-Fi at boot or open a hotspot so phones can reach the Pi.
[`host/hotspot-name`](host/hotspot-name/README.md) lets devices on that
hotspot open Outpost at `http://outpost.local`, and shows them the
welcome page as soon as they join (captive portal).
[`host/usb-storage`](host/usb-storage) mounts a USB stick or SSD at every
boot and whenever it is plugged in, for the maps and library data.

## Quick start

On a Raspberry Pi (64-bit Raspberry Pi OS) or any Linux machine, as your
normal user:

```sh
curl -fsSL https://raw.githubusercontent.com/faebeee/offline-pi/main/get.sh | bash
```

Then open `http://<pi>:8080/` and **create the admin account** (setup code,
user name and password): the installer prints the setup code at the end,
so only someone with access to the Pi can become admin. Every later visit needs a login; admins add accounts on the
Users screen. See [Users and login](docs/03-modules/14-users.md).

That installs git if needed, clones Outpost to `~/outpost` and runs
`install.sh`, which asks only:

1. which modules (Maps, Library, Network; Files, Board, Supplies, Notes,
   Missions and Sync are always there),
2. where to keep the data (one folder, e.g. on an SSD),
3. a module's own questions, if it has any (Network: whether to install its
   host helper).

It installs Podman if needed, downloads the ready-made images of this
version (built by CI for arm64 and amd64; built locally only when there are
none), starts Outpost and makes it **start by itself at boot**. The output
goes to `install.log`; on an error the installer shows its end.

```sh
./install.sh --advanced  # also ask port, access, a folder per module
./install.sh --yes       # no questions: keep the current answers (defaults on a first run)
./install.sh --build     # build the images here instead of downloading them
./install.sh --plain     # line-by-line prompts instead of menus (also used without a terminal)
./install.sh --verbose   # show the download/build output instead of a progress line
./install.sh --processes # run without containers: no Podman, core with its own Node.js
```

Re-run `./install.sh` (or the one-line command) any time to add or remove
modules, reconfigure one, or move the data to another disk: answer with the
new folder and the existing data is moved there. Details:
[Install](docs/02-installation/01-install.md).

### Outpost OS image (no internet needed)

Every release also has an **Outpost OS image**
(`outpost-os-<version>-<commit>-arm64.img.xz`): Raspberry Pi OS Lite with
Outpost already on it. Write it with Raspberry Pi Imager, optionally edit
`outpost.conf` on the card, and start the Pi. The first start installs
Outpost **without internet**, opens a Wi-Fi hotspot when the Pi has no
other Wi-Fi, and writes the hotspot password and the setup code to
`outpost-setup.txt` on the card. On the Pi, `sudo outpost <command>` runs
the scripts below. See
[Outpost OS image](docs/02-installation/05-os-image.md); to build one:
`sudo image/build-image.sh` ([image/README.md](image/README.md)).

### macOS (development)

The same scripts run on a Mac (Bash 3.2 is enough). `install.sh` offers to
install Podman and `podman-compose` with [Homebrew](https://brew.sh) and to
create and start the Podman machine (the Linux VM Podman runs containers
in). Differences from a Pi:

- Compose always runs through `podman-compose` with
  [`compose.macos.yml`](compose.macos.yml) on top (the remote Podman API has
  no `keep-groups`).
- The containers' host network is the VM's: `start.sh` forwards `PORT` from
  the Mac into the machine on every start.
- Data directories must be under a path the machine shares (`/Users` by
  default).
- USB devices can't reach the VM.
- Nothing starts at login: after a restart run `./start.sh` (it starts the
  Podman machine).

### Upgrading from the per-app layout

Older versions had one stack per app under `apps/<name>/`. After
`git pull`, run `./install.sh` once: it reads each `apps/<name>/.env`, takes
over the settings and data locations (nothing is downloaded again), removes
the old containers and images, and renames the old files to `.env.migrated`.
The data stays where it was.

## Day to day

```sh
./update.sh                     # install the newest release: new images, recreate
./update.sh --check             # only show whether a new release is available
./start.sh                      # restart everything (after editing .env)
./stop.sh                       # stop everything (./start.sh brings it back)
./manage.sh status              # every module: installed, running
./manage.sh start knowledge     # same as the switch on the home page
./manage.sh stop knowledge      # (the Library; Maps and Network are on while installed)
./manage.sh logs                # follow core's log (every module logs there)
./manage.sh autostart off       # don't start at boot (on|off|status)
./manage.sh users               # the accounts and their roles
./manage.sh users reset-password admin  # forgotten password: set a new one
./manage.sh backup /media/usb   # back up accounts, notes, ... (--files: shared files too)
./manage.sh restore FILE.zip    # restore a backup (the replaced data is kept)
./manage.sh knowledge list      # module commands, see ./manage.sh help
```

`update.sh` installs releases only (the newest `v<version>` tag, never the
head of `main`). It shows the new commits and which modules they touch,
asks, then fast-forwards the checkout to the release and runs the new `install.sh --yes` (every answer
kept, the new images downloaded, every container recreated). Data and
`.env` are kept; settings a new version adds are listed with the defaults
they get. It refuses when tracked files have local changes, and prints the
command to go back to the previous version. `--clean` builds the images
here from scratch, `--rebuild` reinstalls even when up to date, `--yes`
doesn't ask. A failed download or build leaves the running containers on
their old images.
What a new version changes is in the [changelog](docs/07-changelog.md).

Outpost starts by itself when the host boots (a systemd user unit,
`outpost.service`) and stops cleanly at shutdown. Switching a module off on the System screen
stops its container; it stays off until it is switched on again. A crashed
container is restarted by Podman.

## Configuration (`.env`)

`install.sh` writes `.env` from [`.env.example`](.env.example), which
documents every variable. The main ones:

| Variable | Default | Description |
|---|---|---|
| `OUTPOST_DATA_DIR` | `./data` | The one data folder (asked by `install.sh`); every `*_DIR` below is a subfolder of it. Point at the SSD. |
| `PORT` | `8080` | The one port on the LAN: dashboard and all modules. |
| `BIND_ADDRESS` | `0.0.0.0` | `0.0.0.0` for LAN/hotspot, `127.0.0.1` for this Pi only. |
| `MODULES` | `maps,knowledge` | Installed modules (set by `install.sh`). |
| `CORE_LOG_LEVEL` | `log` | Least severe level core logs and the Logs screen shows for core (`debug` for more detail). |
| `CORE_INTERNET_CHECK_URLS` | Protomaps, Kiwix | Servers asked about once a minute for the `NET` item in the status strip. Empty: no check. |
| `ASSISTANT_OLLAMA_URL` | empty | The Ollama the Assistant uses (e.g. `http://127.0.0.1:11434`), set by `install.sh` when it finds one on the Pi. Empty: no Assistant. |
| `CORE_UPDATE_CHECK` | `true` | Ask GitHub once a day (while online) whether a newer release exists, and show admins a banner. `false`: no request. |
| `CORE_DATA_DIR` | `./data/core` | Dashboard history, power events, module on/off state, Board posts, Supplies list, Notes (`notes.json`), Missions (`missions.json`), the accounts (`users.json`: back it up), logins, and the paired devices of Sync (`sync/`). |
| `MAPS_DATA_DIR` | `./data/maps` | Map regions (GBs) and unfinished downloads. Point at the SSD. |
| `MAPS_ASSETS_DIR` | `./data/maps-assets` | Map fonts and sprites (~100 MB). |
| `KNOWLEDGE_CONTENT_DIR` | `./data/knowledge` | ZIM files chosen on the Library screen (MB to hundreds of GB). Point at the SSD. |
| `NETWORK_DATA_DIR` | `./data/network` | Hotspot block list and devices seen (a few KB). |
| `NETWORK_IFACE` / `NETWORK_LEASES_PATH` | | Hotspot interface (empty: auto) and its DHCP leases folder. |
| `FILES_DATA_DIR` | `./data/files` | The shared files (grows with every upload). Point at the SSD. |
| `FILES_MAX_UPLOAD_MB` / `FILES_MIN_FREE_MB` | `4096` / `1024` | Largest upload; free space every upload must leave. |
| `KNOWLEDGE_PORT` | `8082` | Internal (loopback) port of the Library's `kiwix-serve`. |
| `OUTPOST_REGISTRY` / `OUTPOST_BUILD` | `ghcr.io/faebeee` / `false` | Where the ready-made images come from; `true` always builds them locally. |

Edit `.env` and run `./start.sh` to apply a change; storage paths are changed
with `./install.sh` so the data moves along.

## Uninstall

```sh
./uninstall.sh            # asks before deleting anything
./uninstall.sh --purge    # also deletes every data directory and .env
```

Always removes the containers and images. Each data directory is kept unless
you confirm deleting it (or pass `--purge`), and `.env` stays as long as any
data does, so `./install.sh` picks it up again. Removes the start at boot;
Podman, `podman-restart.service`, lingering and `podman.socket` are left
alone.

## Design and development

The code is a Turborepo monorepo on npm workspaces: every module is an app
in `apps/`, shared code lives in `packages/`. For development, install once
at the root and let Turborepo order the builds:

```bash
npm install            # every JS workspace, one package-lock.json
npm run build          # turbo run build (packages first)
npm run typecheck
npm run dev:core       # the API on :8080
npm run dev:web        # the web app on :5173, proxied to core
npm run api:gen        # after changing core's API: OpenAPI + typed client
```

Core (`apps/core`, NestJS) has one domain module per feature
(`src/domains/<name>/`); the web app
(`apps/web`, React + TanStack Router/Query) uses the client generated from
core's OpenAPI document (`packages/api-client`), so a new endpoint is one
`npm run api:gen` away from a typed hook in the UI. The UI follows the
Outpost design system: [`DESIGN.md`](DESIGN.md) is the spec and
[`packages/ui`](packages/ui/README.md) (`@outpost/ui`) the package.
[`AGENTS.md`](AGENTS.md) describes the architecture, how to add a feature
(domain, `api:gen`, screen) and how to add a module (an `apps/<name>/`
directory with a `module.json` manifest, a compose service and optional
install hooks).
