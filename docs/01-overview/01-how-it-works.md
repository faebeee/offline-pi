# How it works

Outpost is one Podman Compose project named `outpost`. It has one set
of scripts, one settings file (`.env`) and one port. Inside, it is one
container: core.

## Core and modules

**Core** (container `outpost-core`) is the part that always runs. It is
the only thing the network can reach, and the only thing your browser talks
to. On `PORT` (8080 by default) it serves:

| Path | What it is |
|---|---|
| `/` | The web app: every screen of every module. |
| `/api/<domain>/` | The API. Swagger UI at `/api/docs`. |
| `/socket.io` | Live updates (dashboard readings, download progress, log lines). |
| `/svc/<module>/` | A module's raw files: map tiles, fonts, Kiwix articles. |

**Modules** are the features you choose at install: **Maps**, **Library**
and **Network**. They are part of core too, with their data in their own
folders (`MAPS_DATA_DIR`, `KNOWLEDGE_CONTENT_DIR`, `NETWORK_DATA_DIR`). The
Library needs one program of its own, `kiwix-serve`: core runs it as a
child process that listens only on `127.0.0.1` (the Pi itself), port
`8082`, and forwards to it. Core's image carries every tool the modules
need (`kiwix-serve`, `pmtiles` for map downloads, `iw` for the hotspot).

The other screens (Files, Board, Supplies, Notes, Missions, System, Logs,
...) are always there.

## One port, one origin

Because everything goes through core, you only ever open one address,
`http://<pi>:8080`. There are no other ports to remember or open in a
firewall, and links between screens never point at another port.

Core uses the host's network directly (`network_mode: host`). That
avoids a known problem with rootless Podman networking getting stuck after
the Wi-Fi reconnects.

## Installed, switched on, running

A module goes through three states:

1. **Installed**: it is listed in `MODULES` in `.env`. `install.sh` writes
   that list when you pick modules. Only installed modules show up and get
   their data folder. To add or remove one, re-run `./install.sh`.
2. **Switched on**: the Library can be switched off on the home page (or
   with `./manage.sh start|stop knowledge`), which stops its `kiwix-serve`.
   Core remembers the modules you switched **off** in
   `CORE_DATA_DIR/modules.json`. Maps and Network are on while installed.
3. **Running**: for the Library, `kiwix-serve` is up.

A module can also need settings before it can start (`requires` in its
manifest). Until `install.sh` has set them, the home page shows the module
as "Not configured" and core does not start it.

### Restarts and reboots

- Outpost starts by itself when the Pi boots (`./manage.sh autostart off`
  turns that off) and stops cleanly when it shuts down. `install.sh` also
  enables "lingering" for your user, so Outpost keeps running after you
  log out.
- When core starts, it brings every installed module to the state you
  chose: it starts the Library's `kiwix-serve` if it is switched on.
- Core has the restart policy `on-failure`: Podman restarts it after a
  crash, but not when you stopped it. Core restarts a crashed
  `kiwix-serve` itself (a few times, then it shows the Library as
  stopped). A module you switched off stays off after a reboot until you
  switch it on again.

Core reads the state of its own container through your user's Podman API
socket (`podman.socket`), which `install.sh` enables. A future module with
a container of its own would be started and stopped through it.

## Data directories

Every module keeps what it stores in a directory on the Pi, set in `.env`
as a `*_DIR` variable. By default they are folders under `data/` in the
project folder. Directories that can grow large (maps, books) can live on
an SSD instead. See [Storage and SSD](../02-installation/02-storage.md).

The containers themselves hold no data. You can rebuild or recreate them at
any time (`./start.sh` does that on every run) without losing anything.

## The web app

There is one web app for everything. Every screen has the same frame: a
header, the module navigation and a status strip at the bottom. If a module
is not installed, not configured or not running, its screen says so and,
where possible, offers a START button.

## Accounts

Outpost needs a login. Core checks it on every API call, every module file
it passes through (map tiles, Library pages) and every live connection;
only the login screen itself loads without one. On the first visit you
create the admin account. Admins add more accounts, each with a role:

- **admin**: everything, including starting and stopping modules, blocking
  devices, deleting shared data and managing accounts,
- **user**: every screen, but not those control actions.

The accounts are kept on the Pi in `CORE_DATA_DIR`. Set
`BIND_ADDRESS=127.0.0.1` to allow only the Pi itself. See
[Users and login](../03-modules/14-users.md).

## Nothing loaded from the internet at runtime

The web app, its fonts and icons, the map styles, fonts and sprites are all
served by the Pi. No page loads anything from a CDN or another website. That
is what makes the screens work with the network unplugged. The internet is
only used when you install or update Outpost and when you download map
regions or books.

## See also

- [Hardware](02-hardware.md)
- [Install](../02-installation/01-install.md)
- [Architecture](../06-development/01-architecture.md)
- [Paths and ports](../05-reference/02-paths-and-ports.md)
