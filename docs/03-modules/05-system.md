# System

System shows the health of the Pi itself: temperature, power, CPU, memory,
storage, network, the containers of Outpost and the network connections.
It is part of core, so it is always on. Open it with System in the module
nav (`/system`). Only admins can open it (see [Users and login](14-users.md#admins-and-users)).

The header shows the Pi's hostname. The context line shows the model, the
operating system and the uptime. Values refresh every 2 seconds
(`SAMPLE_INTERVAL_MS`); containers and connections every 5 seconds.

## Status and banners

The status strip at the top is the same on every screen, not only here: the
link to core (`CORE · LIVE`), the Pi's vitals, updated every 5 seconds, and
the UTC time.

| Item | What it shows | Amber | Red |
|---|---|---|---|
| `TEMP` | CPU temperature | from 70 °C | from 80 °C |
| `VOLT` | Input voltage of the power supply (`VCORE` on a Pi without that reading) | below 4.85 V | below 4.75 V, or under-voltage right now |
| `CPU` | CPU usage, all cores | from 80 % | from 90 % |
| `MEM` | Memory in use | from 80 % | from 90 % |
| `DISK` | Used and total size of the system disk | from 80 % full | from 90 % full |

On a phone they get a second line under the link; on a very narrow screen
the last ones are left out. They disappear while core does not answer,
rather than showing old values.

If this screen loses its live feed, a banner says so and shows the age of
the last reading.

Above the cards, banners sum up the state:

- `All systems normal`: nothing to do.
- `Attention needed` (red, pinned at the top): under-voltage right now,
  CPU throttled, a critical temperature or voltage, or a disk 95% full.
- `Check your Pi` (amber): for example a high temperature, a low voltage,
  a disk 90% full, USB over-current, or an unhealthy or stopped container.
- `Power problems since boot`: the firmware recorded under-voltage,
  throttling or frequency capping earlier, even if it is fine now.

## Key readings

Four large readouts at the top: CPU TEMP, input voltage (INPUT 5 V), CPU
USAGE and MEMORY. The one that needs the most attention gets corner
brackets.

| Reading | Normal | Elevated | High | Critical |
|---|---|---|---|---|
| CPU temperature | below 70 °C | from 70 °C | from 80 °C | from 85 °C |
| Input voltage | above 4.85 V | 4.85 V or less | 4.75 V or less | 4.65 V or less |
| CPU and memory use | below 80% | from 80% | from 90% | from 95% |

A Pi throttles itself when it is too hot or the power supply is too weak.
Low voltage can cause crashes and make USB drives such as an SSD drop out:
use a power supply that is strong enough for the Pi and everything plugged
into it.

## Cards

| Card | What it shows |
|---|---|
| Temperature | Other temperature sensors, the fan speed (or `not detected`), whether the soft temperature limit is active, and a chart of the CPU temperature |
| Power | Input and core voltage, board power in watts, the maximum current the power supply offers (`not 5 A` means a weaker supply), the USB current limit, USB over-current, and a voltage chart. PMIC RAILS opens the voltage and current of each power rail |
| Throttle flags | The firmware's four flags (under-voltage, CPU throttled, frequency capped, soft temperature limit), each `NO` or `ACTIVE` now and `NO` or `SEEN` since boot |
| CPU | Use and frequency per core, load average over 1, 5 and 15 minutes, maximum frequency, and a usage chart |
| Memory | Used, available and total memory, swap, and a usage chart |
| Storage | Every disk (SD card, SSD, boot partition) with a fill bar, free space, device and file system. `NEARLY FULL` from 90%, `FULL` from 95%. Also disk read and write speed |
| Network | Download and upload speed per interface, the Wi-Fi signal (in dBm and percent), the Pi's IP addresses, and a throughput chart |
| Modules on this Pi | Every optional module with its badge and an on/off switch. See below |
| Apps and containers | Every container on the Pi: module, state, health, path or ports, uptime, CPU, memory and image |
| Connections | Open ports and active network connections |
| System | Hostname, model, OS, kernel, architecture, uptime, processes and the time of the last reading |
| Version | The installed version, the newest release, when the update check last reached GitHub and its last error. CHECK NOW asks at once; WHAT'S NEW shows the release notes. See [Updating](../04-operations/02-updating.md#the-update-banner) |
| Backup | A zip of the accounts, notes, missions and everything else you can't download again, and restoring one. See below |
| Install on another device | A zip of this Outpost without its data, to install it on a new device without internet. See below |
| Power events | When under-voltage, throttling, frequency capping or the soft temperature limit started and ended: the latest 5, newest first. ALL opens a window with every recorded event (up to 200) |

Values the Pi cannot measure show `--` or `n/a`. Voltage and throttle
readings need the Pi's firmware tool (`vcgencmd`); on other hardware they
show as unavailable.

### Badge states

The same badges appear in the switch list, in the status bar on [Home](01-home.md#status-bar) and on a module's screen when it is not running.

| Badge | Colour | Meaning | What to do |
|---|---|---|---|
| `RUNNING` | Green | The module runs. The line under it says `On`, or `On (switched off)` if it runs although its switch is off | Nothing |
| `STARTING` | Amber, striped | Core is starting it, or its health check has not passed yet | Wait a few seconds |
| `STOPPING` | Amber, striped | Core is stopping it | Wait |
| `OFF` | Grey | Switched off on purpose | Switch it on if you need it |
| `STOPPED` | Red | Switched on, but not running. The line shows the error, or `Switched on but not running` | Check [Logs](06-logs.md), then switch it off and on again |
| `UNHEALTHY` | Red | Running, but its health check fails | Check [Logs](06-logs.md) |
| `NO CONTAINER` | Red | Installed, but its container is missing | Run `./start.sh` on the Pi |
| `NOT CONFIGURED` | Amber | A setting the module needs (its `requires` in the manifest) is still empty | Run `./install.sh` on the Pi |
| `NOT INSTALLED` | Grey | Not chosen during installation | Run `./install.sh` on the Pi and select it |

### Modules on this Pi

This card lists every optional module (Maps, Library, Network) with its
badge, a short status line and an on/off switch. The card head shows how
many installed modules are running, for example `2 OF 3 RUNNING`. Every
app, with the state of those that don't run, is also in the status bar on
[Home](01-home.md#status-bar), for every account.

- Turn a switch on to start the module, off to stop it. The badge changes
  to `STARTING` or `STOPPING` while core works.
- A switch is disabled when the module is not installed, not configured,
  busy, or when core cannot control containers. The line under the name
  says why.
- If starting or stopping fails, a red banner `Could not start <module>`
  or `Could not stop <module>` shows the error.

You can do the same from a terminal on the Pi with
`./manage.sh start <module>` and `./manage.sh stop <module>`. See
[Everyday commands](../04-operations/01-everyday-commands.md).

#### What survives a reboot

Your choice is stored on the Pi, not in the browser. A module you switched
off stays off after a restart of the Pi or of Outpost, until you switch
it on again. Outpost starts by itself when the Pi boots, and every module
that is switched on is started again.

Stopping a module never deletes its data. Maps regions, library books and
saved places stay on disk.

#### Adding or removing modules

The switches only start and stop modules that are installed. To add or
remove a module, run `./install.sh` on the Pi again and change your choice.
See [Install](../02-installation/01-install.md).

#### Admins and users

Only admins can start and stop modules (see
[Users and login](14-users.md#admins-and-users)), and only admins open the
System screen. The START button on a module's screen, shown while it is
not running, is for admins too; a user sees `Ask an admin to start it`
there.

### Apps and containers

The state badge is green for running, amber for paused or stopping and red
for exited or stopped (with the exit code). A second badge shows the health
check: healthy, starting or unhealthy. Rows of Outpost modules link to
their screen.

Optional modules have START and STOP buttons. STOP asks for a second press
(CONFIRM STOP within 4 seconds). Core's own row says `This app`. This works
like the switches under Modules on this Pi, and only admins can use the
buttons.

### Backup

MAKE BACKUP writes a zip of everything Outpost keeps that you can't
download again: accounts, notes, missions, places, the board, supplies,
sync pairings, the HTTPS certificate authority and the other settings in
`CORE_DATA_DIR`. With *Include the shared files* it also holds the Files
folder (its size is shown next to the box). DOWNLOAD BACKUP saves it; keep
it on another disk. The zip is made next to the data
(`CORE_DATA_DIR/backup/`); MAKE A NEW BACKUP replaces it, DELETE frees the
space. Map regions and books are not inside.

Keep the file private: it holds the password hashes, the pairing secrets
of other outposts, the Wi-Fi password of Connect and the certificate
authority's key.

RESTORE A BACKUP takes such a zip (CHOOSE A BACKUP, then hold RESTORE).
Outpost checks it first: a file that is not an Outpost backup, is damaged,
or comes from a newer Outpost is refused and nothing changes. Then Outpost
restarts and replaces its data with the backup's; the page loads again by
itself, and you log in with an account from the backup. The data it
replaced stays in the data folder (`before-restore-<time>/`, the last two
are kept). Shared files in the backup are written over; other shared files
stay. *Last restore* shows when that happened. Where Outpost runs without
a service manager that would start it again, the card says so: run
`./start.sh` on the device to finish. More in
[Backup and restore](../04-operations/03-backup-and-restore.md). Admins
only; both are listed in the activity log.

### Install on another device

MAKE THE PACKAGE writes a zip of this Outpost: the project files without
any data (no accounts, notes, maps, books, files, settings or
certificates), together with what installing would otherwise download.
DOWNLOAD saves it; copy it to the new device (USB stick, network) and
install from it, see
[Install](../02-installation/01-install.md#from-an-install-package).

| Row | Meaning |
|---|---|
| Contents | What is inside besides the project files. In containers: the core image (the new device needs Podman). Without containers: Node.js, the tools and the built app (the new device needs nothing else). In a development checkout: nothing more (the new device needs internet). |
| For | The processor type: the new device must have the same (a Raspberry Pi 4 or 5 with 64-bit OS, or a 64-bit PC). |
| Map fonts | Whether the map fonts and sprites are inside. Maps downloads them at its first start with internet; until then, maps on the new device show no labels until it is online once. |
| Size | About 0.5 GB with the core image, more without containers; a few tens of MB for project files only. |

The zip is made on this device's disk, next to the data
(`CORE_DATA_DIR/package/`), and takes a few minutes; there must be room for
it. MAKE IT AGAIN replaces it, DELETE frees the space. Map regions and books
are not inside: bring them over with [Sync](15-sync.md). Admins only; it is
listed in the activity log.

### Connections

Four counters: ESTABLISHED connections, REMOTE HOSTS, ports OPEN TO LAN and
connections in TIME-WAIT. Below are the LISTENING PORTS (port, address and
service) and the ACTIVE CONNECTIONS (direction, remote address, local port
and service). Connections inside the Pi (loopback) are hidden; tick
SHOW LOOPBACK to see them. Use this card to check that only the ports you
expect are open to the network.

## History: 15 min and 24 h

The 15 MIN and 24 H buttons in the header switch every chart between the
last 15 minutes and the last 24 hours. The 24 hour charts have one point
per minute. The voltage chart keeps the lowest value of each minute, so
short dips stay visible. The 24 hour history and the power events are
stored on the Pi and survive a restart. Your choice of range is kept in
this browser.
