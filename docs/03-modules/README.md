# Modules

Outpost is one web app. Open `http://<pi>:8080` in any browser on the
same network or hotspot as the Pi (the port is `PORT` in `.env`, 8080 by
default). Every module is a screen of that app: Maps, Library,
Network, Assistant, Files, Board, Supplies, Notes and Missions, plus System, Logs, Info, Settings, Diagnostics,
Users and Sync, which are always there. This chapter explains how to use each
screen.

The app needs a login. On the very first visit you create the admin
account; see [Users and login](14-users.md).

Nothing in the app loads from the internet. Fonts, icons, map styles and
the app itself come from the Pi. Only a few actions need an internet
connection, and the screen says so where they are (downloading map regions
and library books).

The first time you open the app in a browser tab, a short start-up
animation plays. Tap the screen or press any key to skip it.

## The frame every screen shares

Every screen has the same frame, from top to bottom: the status strip, the
header, the content and the module nav.

### Status strip

The thin bar at the very top. It is exactly the same on every screen, so
you always see how the Pi is doing.

On the left is a square LED with the link between your browser and the Pi:

| LED | Text | Meaning |
|---|---|---|
| Green | `CORE · LIVE` | The Pi answers |
| Amber | `CORE · CONNECTING` | Reaching the Pi |
| Red | `CORE · OFFLINE` | The Pi does not answer |

Next is `NET`: whether the Pi itself gets out to the internet. `ONLINE`
(green) or `OFFLINE`; `...` until the first check. The Pi checks about once a
minute by asking the servers it downloads maps and books from
(`CORE_INTERNET_CHECK_URLS`). Offline is normal for outpost: everything
except downloads works without internet.

Then the Pi's vitals: CPU temperature (`TEMP`), input voltage (`VOLT`), CPU
and memory usage (`CPU`, `MEM`) and the system disk (`DISK 23/57 GB`), in
amber or red when they need attention (see [System](05-system.md)). On a
phone they get a second line. The last item is always the time in UTC
(`14:32Z`). All times in the app are UTC, so they match between devices.

What belongs to one screen (its regions, sync progress) is
shown on the screen itself, in the context line under the header or in a
banner.

### Header

Below the strip: the module name as a small label, the screen title, and on
the right the screen's own buttons (for example a back button), the
go-to button (a magnifier, see [Go to a screen](#go-to-a-screen-and-search-everything)), the
account button (a person icon: your account, password and log out, see
[Users and login](14-users.md#the-account-button)) and the theme button (a
moon, or a sun in a light theme). The theme button opens a list of eight
themes; a choice applies at once and is stored in this browser:

| Theme | Colours |
|---|---|
| Outpost (default) | Amber on night green |
| Daylight | Light, for bright sunlight |
| Neon | Magenta on violet |
| Netrunner | Cyan on deep blue |
| Toxic | Acid lime on black |
| Night vision | Red only: keeps your eyes used to the dark at night |
| Terminal | Phosphor green on black |
| Paper | Light, ink on warm paper |

Maps use the light map with Daylight and Paper, the dark map with every
other theme. Night vision tints the map and pictures red.

Some screens have a context line under the header with more detail, such
as the map zoom and coordinates on Maps.

### Go to a screen and search everything

Press `⌘K` on a Mac or `Ctrl+K` elsewhere, on any screen, or tap the
magnifier in the header. A search box opens with every screen you may open.
Type a few letters to narrow it down: the **Screens** group finds screens,
the pages of [Info](07-info.md) and the library catalog.

From two letters on, the search also looks through what is stored on the
Pi and lists it under **Found**: saved places on the map, library books,
files and folders, board posts, supplies, missions and notes. A record
matches when every word you typed is in its name or text (capitals and
accents don't matter, so `zurich` finds `Zürich`). Each kind shows its few
best matches; type more words to narrow them down. Choosing one opens it:
a place is centred on the map, a book opens in the reader, a file is
pointed at in its folder, a post or supply is outlined on its screen, a
mission or note opens.

Use the arrow keys to pick a row and `Enter` to go there, or click or tap
it. `Esc` closes the box. While the Library is switched off, its books are
not searched; the box says so.

### Module nav

The nav lists Home and every installed module. The current screen is
highlighted. System, Logs, Settings, Diagnostics, Users and Sync are listed
for admins only (see [Users and login](14-users.md#admins-and-users)).

- **On a wide screen** (900 px and up) it is a rail on the left: Home and
  the apps at the top, the screens of Outpost itself (System, Logs, Info,
  Settings, Diagnostics, Users, Sync, Connect) at the bottom.
- **On a phone** it is a bar at the bottom of the screen: Home, the three
  apps used most on the move (Board, Maps, Missions, in that order of
  preference; six from 600 px: also Supplies, Notes, Files), and **MENU**
  (three lines). MENU opens a sheet with the other apps (`MORE APPS`), Info
  and Connect (`OUTPOST`) and, for admins, the admin screens (`ADMIN`).
  MENU is highlighted while you are on one of them. Tap outside the sheet
  or press `Esc` to close it.

A module that is installed but stopped stays in the nav, dimmed. You can
still open it: it shows the module gate (below) with a button to start it.

## The module gate

When you open an optional module that is not running, you see a banner in
place of its screen. It tells you why and what to do:

| Banner | What it means | What to do |
|---|---|---|
| `<Module> is not installed` | The module was not chosen during installation | Re-run `./install.sh` on the Pi and select it |
| `<Module> is not configured` | A setting the module needs is still empty | Re-run `./install.sh` on the Pi |
| `<Module> is not running` | Installed, but stopped | An admin presses the START button (for example START MAPS). The screen opens as soon as the module is up. Other users see `Ask an admin to start it` |
| `Core is not reachable` | The browser cannot reach the Pi at all | Check the network, then see [Troubleshooting](../04-operations/05-troubleshooting.md) |

If core cannot control the containers (for example because the Podman
socket is missing), the banner shows the reason instead of a START button.
Only admins can start and stop modules. See
[Users and login](14-users.md#admins-and-users).

## Pages

- [Home](01-home.md): the dashboard: condition, situation map, alerts, system health, log, and the apps that are not running
  to start and stop modules.
- [Maps](02-maps.md): download map regions once, then use them offline,
  with saved places.
- [Library](03-library.md): choose, download, read and search offline
  books such as medical guides and Wikipedia.
- [System](05-system.md): temperature, power, CPU, memory, storage,
  network, containers and connections of the Pi.
- [Logs](06-logs.md): the log lines of core and every module, for finding
  problems.
- [Info](07-info.md): this documentation inside the app.
- [Settings](08-settings.md): every setting of the Pi, the data folders and their size.
- [Diagnostics](09-diagnostics.md): checks what works and what does not, with a fix for each problem.
- [Network](10-network.md): who is on the Pi's Wi-Fi hotspot, with MAC
  address and vendor, and blocking a device.
- [Files](11-files.md): a shared folder on the Pi, to upload and download
  files from any device on its network.
- [Board](12-board.md): a notice board for news, needs, offers and
  check-ins.
- [Supplies](13-supplies.md): your emergency stock, best-before dates and
  how many days the water lasts.
- [Users and login](14-users.md): the first admin account, logging in, the
  account button, admins and users, and a forgotten password.
- [Connect](19-connect.md): QR codes to get a phone onto the Wi-Fi and
  Outpost, the secure connection (HTTPS) with its certificate, and
  installing Outpost as an app.
