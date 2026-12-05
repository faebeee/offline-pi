# Install

## Requirements

- A Raspberry Pi (64-bit Raspberry Pi OS) or another Linux machine, with
  internet access during the installation. See
  [Hardware](../01-overview/02-hardware.md).
- Optional: an SSD for maps, books and shared files.

Everything else (git, Podman, a compose backend) the installer offers to
install for you. No internet at the Pi? Use the
[Outpost OS image](05-os-image.md) instead. Outpost can also run without Podman, see
[Without containers](#without-containers).

Run everything as your normal user, not as root. Outpost uses rootless
Podman and asks for `sudo` only when it needs it (installing packages,
enabling lingering).

## One command

```sh
curl -fsSL https://raw.githubusercontent.com/faebeee/offline-pi/main/get.sh | bash
```

This installs git if it is missing, downloads Outpost to `~/outpost` and
starts the installer there. To put it somewhere else, set `OUTPOST_HOME`:

```sh
curl -fsSL https://raw.githubusercontent.com/faebeee/offline-pi/main/get.sh | OUTPOST_HOME=/opt/outpost bash
```

To check the installer before running it, take it from the newest
release, where it comes with its checksum:

```sh
curl -fsSLO https://github.com/faebeee/offline-pi/releases/latest/download/get.sh
curl -fsSLO https://github.com/faebeee/offline-pi/releases/latest/download/get.sh.sha256
sha256sum -c get.sh.sha256 && less get.sh && bash get.sh
```

If you prefer to do it by hand:

```sh
git clone https://github.com/faebeee/offline-pi.git ~/outpost
cd ~/outpost
./install.sh
```

## What the installer asks

On a first install there are only a few questions:

1. **Which modules?** A checkbox list: Maps, Library, Network. If
   [Ollama](../03-modules/18-assistant.md) is installed on the Pi, it
   also asks whether to use it for the Assistant.
   Files, Board, Supplies, Notes and Missions are always included, like
   System, Logs, Info, Settings, Diagnostics, Users and Sync.
2. **Where should Outpost keep its data?** One folder for everything,
   `~/outpost/data` by default. Maps and books can take hundreds of GB: if
   you have an SSD, answer with a folder on it, for example
   `/mnt/ssd/outpost`. See [Storage and SSD](02-storage.md).
3. **Module questions**, only for the modules that need them: for Network,
   whether to install its small host helper.

Everything else uses defaults: port `8080`, every device on the network
may open Outpost. `./install.sh --advanced` asks for those too (see [Options](#options)).

## What it does

The installer runs four steps and shows each with a progress line:

1. **System check.** Offers to install Podman and the compose backend if
   they are missing, creates `.env`, and detects the Pi's firmware device
   (for voltage readings) and Podman's API socket.
2. **Modules.** Your choice from above.
3. **Data and settings.** The data folder and the module questions.
4. **Download and start.** Downloads the ready-made container images for
   this version (a few minutes), runs one-off setup (Maps fetches its
   fonts and sprites), makes Outpost **start by itself when the Pi boots**,
   and starts it.

The images are built for 64-bit Raspberry Pis and PCs (arm64 and amd64)
and published for every version. If there are none for your version (for
example on a fork, or with local changes), the installer builds them on
the Pi instead. That takes 10 to 30 minutes the first time.

## Options

| Option | Effect |
|---|---|
| `--advanced` | Also asks for the port, who may open Outpost (every device, or only this machine) and a separate folder for each kind of data. Shows a summary and asks before installing. |
| `--yes` | Asks nothing: keeps the current answers (the defaults on a first run). |
| `--build` | Builds the images on this machine instead of downloading them. |
| `--no-cache` | Builds them from scratch (implies `--build`). |
| `--plain` | Line-by-line prompts instead of menus. Used automatically without a terminal. |
| `--verbose` | Shows the download and build output instead of a progress line. |
| `--processes` | Runs Outpost without containers (see below). Kept in `.env` (`OUTPOST_RUNTIME`). |
| `--containers` | Back to containers (the default). |
| `--help` | Prints the usage. |

With the one-line install, pass options after `bash -s --`:

```sh
curl -fsSL https://raw.githubusercontent.com/faebeee/offline-pi/main/get.sh | bash -s -- --advanced
```

## Without containers

Outpost normally runs in Podman. On a machine where Podman can't be
installed, it can run **without containers**: core then runs as a plain
program. On a first install without Podman the installer asks; otherwise:

```sh
./install.sh --processes
```

What changes:

- The installer downloads its own Node.js and the tools the modules need
  (`pmtiles`, `kiwix-serve`) into `.runtime/` in the project folder, each
  checked against the checksum in `tools.lock`, and builds Outpost on this
  machine (a few minutes on a Pi, again after each update). Nothing is
  installed system-wide, except `iw` and `ieee-data` for Network (it asks
  first).
- A systemd user unit (`outpost.service`) runs core and restarts it after
  a crash; `./manage.sh autostart on|off` decides whether it starts at boot.
  Where systemd allows it, the unit keeps core away from the rest of the
  system: everything read only except the data folders. Without a systemd
  user manager (macOS, some containers) `./start.sh` runs core in the
  background instead (`.runtime/core.pid`, log in `.runtime/core.log`), and
  nothing restarts it after a crash or a reboot.
- `./start.sh`, `./stop.sh`, `./update.sh` and `./manage.sh` work as before;
  `./manage.sh logs` follows core's log.
- The data folders stay the same. Switching (`--processes` or
  `--containers`) keeps everything; `./start.sh` stops what ran before (the
  core container is stopped, not removed).

The price is the container's isolation: core runs with your user's rights,
and so does the Library's `kiwix-serve`. Prefer containers where you can.
It needs 64-bit Linux (or macOS for development), `curl` and `tar`.

## From an install package

An Outpost that runs can make an **install package** for another device:
System screen, card **Install on another device** (admins). It is a zip of
the project without any data, plus what installing would download, so the
new device needs no internet. The new device needs the same processor type.

1. Copy the zip to the new device (USB stick, network share) and unpack it
   as your normal user:

   ```sh
   unzip outpost-*.zip -d ~/outpost
   cd ~/outpost
   ./install.sh
   ```

2. The installer asks which modules and where the data goes, like any
   first install, and then creates its own accounts (setup code),
   certificate and identity. Nothing of the first device comes along
   except the program.

What the installer takes from the package:

- **Made in containers:** the core image (`images/outpost-core.tar`, loaded
  with `podman load` instead of downloaded). Podman itself must be
  installed on the new device (`sudo apt-get install podman
  podman-compose`, which needs internet once), or install without
  containers: `./install.sh --processes` (that needs internet to build).
- **Made without containers:** Node.js, the tools and the built app: the
  installer uses them as they are and runs without containers, nothing is
  downloaded. Network also needs the packages `iw` and `ieee-data`.
- **The map fonts and sprites** (`offline/maps-assets/`), copied into the
  maps folder, so maps show their labels without internet.
- **The git history**, so `./update.sh` works there later (it needs
  internet then); git itself is not needed for the install.

`INSTALL-OFFLINE.txt` in the package says the same. Map regions and books
are not inside: download them on the new device, or share them with
[Sync](../03-modules/15-sync.md).

## install.log

The full output of every step (downloads, builds) goes to `install.log` in
the project folder. The file is overwritten on each run. When a step fails,
the installer shows the last lines and the path of the log. A failed
download or build starts nothing: fix the error and re-run `./install.sh`.

## First start

At the end, the installer starts Outpost and waits until the web app
answers. It prints the addresses:

```
✔ Outpost is up and running!
  Local:   http://localhost:8080
  LAN:     http://192.168.1.20:8080
```

Open the LAN address in a browser on any device on the same network:
`http://<pi>:8080`, where `<pi>` is the Pi's IP address or host name.

**Create the admin account.** The installer ends with a setup code, for
example:

```
[info] First run: open Outpost in a browser and create the admin account
[info] with this setup code (also: ./manage.sh users setup-code):

      K7Q2-9MXD
```

The first visit shows `Welcome` and `Create the admin account`: enter the
setup code, choose a user name (`admin` by default) and a password of at
least 8 characters. The code makes sure only someone with access to the Pi
can become admin. Add accounts for everyone else on the Users screen. See
[Users and login](../03-modules/14-users.md).

From now on Outpost starts by itself whenever the Pi boots, and stops
cleanly when it shuts down. `./manage.sh autostart off` turns that off.

After logging in, the home page lists every installed module. Next steps:

- **Maps**: download a region. See [Maps](../03-modules/02-maps.md).
- **Library**: choose books, start with the emergency set. See
  [Library](../03-modules/03-library.md).

## Re-running install.sh

`install.sh` is safe to run again at any time, also through the one-line
command. Use it to:

- add or remove modules,
- move the data to another disk: answer the data question with the new
  folder and the existing data is moved there,
- change the port or access (`./install.sh --advanced`).

Settings that `install.sh` does not ask about can be edited in `.env`
directly; run `./start.sh` afterwards. See
[Settings](../05-reference/01-settings.md).

## Upgrading from the per-app layout

Older versions of Outpost had one stack per app under `apps/<name>/`, each
with its own `.env`. After `git pull`, run `./install.sh` once. For every
`apps/<name>/.env` it finds, it:

1. copies the settings into the new `.env`, including the data locations,
   so nothing has to be downloaded again,
2. marks the module as installed,
3. removes the old containers and images,
4. renames the old file to `apps/<name>/.env.migrated`.

The data stays where it is; data folders set by hand are left where they
are (`./install.sh --advanced` moves them one by one).

## See also

- [Storage and SSD](02-storage.md)
- [Everyday commands](../04-operations/01-everyday-commands.md)
- [Troubleshooting](../04-operations/05-troubleshooting.md)
