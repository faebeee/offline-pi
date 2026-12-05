# Changelog

What changed in each version of Outpost, newest first. The version you run
is shown at the bottom of the Info module's contents and by
`./update.sh --check`. How versions are made is described in
[Releases](06-development/10-releases.md).

Each version lists its changes under **Added**, **Changed**, **Fixed** and
**Removed**. Changes that are done but not released yet are collected
under **Unreleased**.

## Unreleased

### Added

- Home is now a tactical dashboard: a status bar with the condition (green, amber, red) and key figures, a map with saved places and the waypoints of open missions, what needs a look (expired or low supplies, water below your target, active and upcoming missions, open needs; for admins also under-voltage, a full disk, heat, memory and modules that should run but don't), the system's health (power, temperature, CPU, memory, disk, internet, modules, the last hour), a log of what happened (posts, missions, notes, supplies, places, power events; for admins also the activity log), and a short view of the board, missions and supplies. Every app is listed in the status bar with its state, the ones that are not running first; the module tiles are gone from Home.

- **Alerts on this device** (account button): a notification when something needs a look appears or gets worse (an expired supply, a new need, a mission under way; for admins also under-voltage, a full disk, heat), while Outpost is open, also in the background. Needs the secure connection (HTTPS).
- Home's log is now a journal of every change as it happens, by whom: deletions, supplies used and restocked, missions started and finished, and what a sync with another outpost brought. Repeated changes (a note saved while typing) are one line with a count.
- Board and Supplies update live on every open screen and on Home, like Notes and Missions.
- **Outpost OS image** for the Raspberry Pi, attached to every release: write it with Raspberry Pi Imager and start the Pi, and Outpost installs itself at the first start **without internet** (Node, the tools, the build, the map fonts and every package are on the image). Optional settings go in `outpost.conf` on the card; the hotspot's password and the setup code end up in `outpost-setup.txt` there. On the Pi, `sudo outpost <command>` runs the scripts. See Installation > Outpost OS image.

### Changed

- `update.sh` now checks release signatures: the maintainer's key is in `.github/release-signers`, so updates install only releases signed with it (from the release after this one).
- On a phone the bottom bar shows Home, the apps used most (Board, Maps, Missions; more on a wider screen) and MENU, which opens the other apps, Info and Connect and, for admins, the admin screens. Wide screens keep the rail.
- The on/off switches for modules moved from Home to the System screen (Modules on this Pi, admins only).
- The hotspot fallback (`host/hotspot-pi`) works without a preferred Wi-Fi: with `PREFERRED_SSID` empty it keeps a Wi-Fi connection NetworkManager has of its own (e.g. one set in Raspberry Pi Imager) and opens the hotspot only without one.

## 0.8.0 (2026-12-04)

Backups, four languages, a captive portal on the hotspot and outposts that
find each other on the network.

### Added

- **Nearby outposts**: outposts on the same hotspot or LAN find each other.
  The Sync screen lists them under **Nearby**; **Pair** fills in the
  address, so only the code is left to type. A paired device that moved to
  another address is found there again (after it proved it is the paired
  device), and its card shows **on the network** while it is heard. Uses
  multicast DNS (UDP 5353) next to the system's own; switch it off with
  `SYNC_DISCOVERY=false`. Both devices need this version.

- **Captive portal on the hotspot**: a phone that joins the Pi's hotspot
  shows Outpost's welcome page by itself, like the sign-in page of a hotel
  Wi-Fi, with the address to open in the browser. `http://outpost.local`
  now works without `:8080`. It comes with the hotspot name helper: run
  `./install.sh` and accept its update (sudo), or `./manage.sh network
  portal popup`. `quiet` tells phones they are online without a page, `off`
  switches it off. Only the phones' own online check is redirected; with
  internet on the Pi, phones browse as before. See Network and hotspot.

- **Backup and restore**: the System screen (admins) makes a backup, a zip
  of everything you can't download again: accounts, notes, missions,
  places, board, supplies, sync pairings, the HTTPS certificate and the
  other settings, optionally with the shared files. Restoring one checks
  it, restarts Outpost and keeps the replaced data in the data folder
  (`before-restore-<time>/`). On the Pi: `./manage.sh backup [--files]
  [DEST]` and `./manage.sh restore FILE`. Map regions and books are not
  inside. See Backup and restore.
- **Languages**: the web app speaks English, Deutsch, Français and
  Italiano. Each device picks the language its browser prefers; choose
  another one in the account dialog or on the login screen (kept per
  device). The documentation, the messages from the Pi (errors, check
  results, sync summaries), the diagnostics report and the status strip
  stay in English.

## 0.7.0 (2026-12-03)

### Added

- **Install on another device**: the System screen makes an install
  package, a zip of this Outpost without any data but with what
  installing would download (the core image, or Node.js and the built app
  without containers; the map fonts). Unpack it on a new device and run
  `./install.sh`: no internet needed. Admins only. See Install.
- **Running without containers**: `./install.sh --processes` runs Outpost
  without Podman. Core runs as a plain program with its own Node.js; the
  installer downloads it and the modules' tools (checked against
  `tools.lock`) into `.runtime/` and builds Outpost on the machine. A
  systemd user unit runs it, restarts it after a crash and keeps it to the
  data folders where systemd can. New setting `OUTPOST_RUNTIME`
  (`containers` by default). For machines where Podman can't be
  installed; containers stay the recommended way. See Install.
- **Go to and search**: press `⌘K` (`Ctrl+K`) or tap the magnifier in
  the header to jump to any screen or documentation page, and to search
  saved places, library books, files, board posts, supplies, missions and
  notes at once. Links to a single place (`/maps?place=`), board post
  (`/board?post=`) and supply (`/supplies?item=`) now work too.

### Changed

- The app is called **Outpost** (with a capital O) everywhere: the web
  app, the installed app's name, the documentation and the scripts'
  messages. Technical names stay as they are (`outpost-*` containers,
  `outpost.service`, `~/outpost`, `OUTPOST_*` settings).
- New installs name the hotspot `Outpost` (was `Basecamp-1`) and open at
  `outpost.local` on it (was `basecamp.local`). An existing install keeps
  its names; to switch, set `HOTSPOT_SSID="Outpost"` in
  `/etc/hotspot-fallback.env` and run
  `./manage.sh network hotspot-name outpost`; the new Wi-Fi name starts
  with the next boot, and phones join it once.
- **Maps, Library and Network are part of core**: Outpost is now one
  container. They are still chosen in `./install.sh`, but have no
  container, image or port of their own; core's image carries the tools
  they need (`pmtiles`, `kiwix-serve`, `iw`). Faster updates, less memory,
  less to download. Updating removes the old `outpost-maps`,
  `outpost-knowledge` and `outpost-network` containers and images; every
  data folder stays where it is.
- Maps: the places you saved move from `MAPS_DATA_DIR/offline-maps.db` to
  `CORE_DATA_DIR/places.json` at the first start (the old file is kept as
  `offline-maps.db.migrated`). New setting `PLACES_MAX_MB` (16). Fonts and
  sprites are fetched by core at its first start when online. A Postgres
  database for the places (`MAPS_DATABASE_URL`) is no longer supported.
- Library: core downloads the books itself and runs `kiwix-serve`; it can
  still be switched off on the home page. A download the old container
  left half-finished may start over once. `./manage.sh knowledge sync`
  now returns at once; the progress is on the Library screen.
- Network: `./manage.sh network` commands go through core;
  `./manage.sh network hotspot on IFACE` picks the interface. The host
  helper (`./manage.sh network install-guard`) is unchanged.

### Fixed

- Maps over `https://`: the map stayed empty because its tiles, fonts and
  symbols were loaded from `http://` addresses, which the browser blocks
  on a secure page. They now use the address the page was opened with.

### Removed

- The settings `MAPS_PORT`, `NETWORK_PORT`, `MAPS_DATABASE_URL`,
  `MAPS_DB_LOGGING` and `MAPS_ALLOWED_ORIGINS` (no longer read; they can
  stay in `.env`). `./manage.sh logs maps` (and `knowledge`, `network`)
  now follow core's log.

## 0.6.0 (2026-12-01)

### Added

- **HTTPS**: outpost now also answers on `https://`, on the same port
  (`https://<pi>:8080`). Logins and data are encrypted on the Wi-Fi, and
  the map can show your location on a phone (browsers allow it only on a
  secure connection). outpost makes its own certificate; the browser warns
  on the first visit until you continue or install the certificate (see
  Connect). The certificate only works for local addresses, so installing
  it can't affect any website. Settings: `TLS`, `TLS_REDIRECT`,
  `TLS_HOSTNAMES` (new in `.env.example`). `http://` keeps working.
- **Connect** screen: QR codes to join the Wi-Fi and to open outpost, to
  show newcomers or print as a poster, and how to trust the secure
  connection on Android, iPhone and computers. The hotspot's Wi-Fi is
  filled in by itself once the Network module's host helper reports it
  (run `./manage.sh network install-guard` once more on an existing
  install); otherwise an admin enters the Wi-Fi.
- **Install as an app**: on the secure connection, outpost can be put on
  a phone's home screen and opens full screen, with its own icon. It
  opens at once, even before the phone is back on the Pi's Wi-Fi, and the
  board and the notes the phone saw last stay readable without the Pi
  (with a banner saying since when). Logging out removes them from the
  phone. A new version shows "A new version of outpost is ready" with
  Reload. Works once the phone trusts outpost's certificate (see Connect).
- **Maps: measure distance**: the ruler button; tap points on the map for
  the total length, the last leg with its bearing, and the distance from
  your position.
- **Maps: a place as a QR code**: in a place's dialog; a phone that scans
  it opens the place in its own map app.
- **Files: a QR code per file**: scanned with a phone, it opens outpost on
  that folder with the file ready to download.
- **Users: logins**: where each account is logged in (device, address,
  last active), with a log out per login and for all of them. Logins
  from before this version show as "Unknown device".
- **Network: names for devices**: admins give a device a name ("Anna's
  phone"), shown instead of its hostname or vendor.
- **Notes: checklists**: the To-do button in the toolbar (also in mission
  briefings); ticks are saved and seen by everyone. A paired outpost on an
  older version drops checklists from shared notes it receives (the text
  of the items too), so update both before sharing notes with checklists.
- **Users: activity log**: a new Activity tab shows who logged in (and
  failed to), changes to accounts, what was deleted from Files, the board,
  notes, missions, supplies and maps, and admin actions (devices, modules,
  sync, Wi-Fi), with time and address. Admins only, kept 180 days.
- **Row buttons on a phone**: in Files and Users, a row's buttons fold
  into one ⋯ button on a phone, which lists them with the full name, so
  long file names are no longer cut short.
- `update.sh` checks a release's signature: release tags are signed, and
  once the installed version lists the release keys
  (`.github/release-signers`), a release with a wrong or missing signature
  is refused (`OUTPOST_REQUIRE_SIGNED=true` refuses unsigned ones already
  now).
- The images are signed. With cosign installed on the Pi, the installer
  checks each image's signature and downloads exactly the signed image
  (`OUTPOST_VERIFY_IMAGES`, `OUTPOST_IMAGES_IDENTITY`, new in
  `.env.example`). See Updating.
- Each GitHub Release carries `get.sh` and its checksum, to check the
  installer before running it.

### Changed

- Notes and missions have a total size limit, 32 MB each by default
  (`NOTES_MAX_MB`, `MISSIONS_MAX_MB`, new in `.env.example`). Past it, new
  and longer ones are refused until old ones are deleted or shortened; a
  sync skips what doesn't fit.
- Files: one account can run 3 uploads at once (8 in all), and uploads
  running at the same time count with what they still bring when the free
  space is checked. An upload without a known size is checked again while
  it streams.
- Sync limits what another device can send: answers up to 48 MB, pages up
  to 1000 entries, at most 20000 remembered deletions per kind and 20000
  places on the map. A device asks to fetch back at most every 2 minutes,
  and download links from a device can't be valid for longer than they
  are made for.

### Fixed

- Sync: a file transfer that took longer than a minute was cut off. Now
  only a transfer that gets no data for a minute is given up.
- Core's files (accounts, notes, missions, ...) are flushed to the disk on
  every save, so a power cut right after a change can't leave an empty
  file. A file that can't be read is kept as `<name>.broken-<time>`
  instead of being overwritten. If the accounts, this device's identity or
  the paired devices can't be read, core stops with a message instead of
  starting over (which would open the first-run setup again).
- A deletion from another device dated in the future is no longer kept
  forever.
- The scripts no longer run `.env` as a script: a value is read as written,
  so a `$(...)` or a space in it can't run anything or break a script. The
  hotspot fallback reads `/etc/hotspot-fallback.env` the same way.
- `uninstall.sh` refuses to delete a data folder that is the root of a
  drive, a drive folder under `/media`, `/mnt` or `/Volumes`, or a
  top-level folder, even with `--purge`.
- Some checks in the update and hotspot scripts could fail at random
  (`nmcli | grep -q` under `pipefail`).

## 0.5.0 (2026-11-30)

A security release: who may change and delete what is now enforced by
outpost itself, and the web app, the library and sync are hardened
against other web pages, crafted books and misbehaving peers. Some
actions are now for admins or for whoever created the item (see Changed).
Action needed only if you use the hotspot fallback: set your own hotspot
password.

### Changed

- Only an admin can delete a map region, replace one, or remove books from
  the Library selection (that deletes them). Users can still download new
  regions and add books.
- Board: a post can only be edited or deleted by whoever posted it, or an
  admin (before: anyone edited, only admins deleted). Posts written before
  this version, and posts from other outposts, are an admin's. Anyone can
  still mark a post done. When the typed name differs from the account
  that posted it, the card also shows the account.
- Notes and missions: only whoever created one, or an admin, can switch
  its sharing with other outposts. Deleting a note needs the right to
  delete every note inside it, so nobody can delete other people's notes
  by moving them into their own.
- Files: replacing a file by uploading one with the same name is admin
  only, like deleting.
- Library: book pages open without their scripts, so a book can't act
  with your login. Text, pictures and links work as before; a few
  interactive books need their scripts: set `KNOWLEDGE_BOOK_SCRIPTS=true`
  in `.env` to allow them.
- The API documentation (`/api/docs`) is for admins only, and only admins
  see why modules can't be started (the details of the Podman setup).
- Action needed if you use the hotspot fallback (`host/hotspot-pi`): it no
  longer starts with the example password `hotspotpassword` or one shorter
  than 8 characters. Set your own `HOTSPOT_PASSWORD` in
  `/etc/hotspot-fallback.env`. A new install of the hotspot fallback now
  puts a random password there and prints it.

### Fixed

- Security: the web app sends a Content-Security-Policy (only its own
  scripts, no plugins, no framing by other sites), and pages served from
  the map and network modules can no longer run as part of outpost.
- Security: every change to outpost's data now needs the app's request
  header, checked in one place, so a forgotten check can't open a hole for
  other web pages.
- Security: a module can no longer set cookies in your browser, and the
  live-update connection refuses visitors who are not logged in on every
  channel.
- Security: a logged-in user could send changes straight to a module's
  container through `/svc/`, bypassing the admin checks. Only WebSocket
  connections are passed on now.
- Security: map and library changes now need the same request header as
  every other change, which stops other web pages from making them.
- Security: a map region imported from another outpost no longer follows
  redirects, so a peer can't point the download at a service on this
  device.
- Sync: a change stamped more than 30 days in the future (a peer's broken
  or malicious clock) is ignored instead of winning against every later
  edit.
- Sync: a peer that keeps answering "more changes" no longer keeps a sync
  running for good; Cancel now also works while changes are being read.

## 0.4.0 (2026-11-30)

An offline assistant on the Pi's own Ollama, coordinate search on the map
and complete mission printouts. Nothing to do when updating; for the
Assistant, install Ollama on the Pi and re-run `./install.sh`.

### Added

- Assistant (`/assistant`): ask a language model on the Pi through the
  Ollama installed there, without internet. Only Ollama's models are
  listed (add them with `ollama pull <model>`). Answers stream in word by
  word and can be stopped. To get it, install Ollama on the Pi
  (`curl -fsSL https://ollama.com/install.sh | sh`), pull a model, and
  re-run `./install.sh`: it finds Ollama and asks whether to use it. It is
  a companion for the outpost: with every question it gets the screens you
  can open, the fitting sections of the manual (shown under the answer),
  the current missions, supplies warnings and board, and what admins wrote
  under **Instructions**; it points you to the right screen with a link
  and steps. With a model that uses tools (e.g. `qwen2.5:3b`) it also
  looks into notes, the board, supplies and missions to answer, and
  suggests changes (a board post, a supply item, a note, a mission and its
  checklist and timetable) that only happen when you press **Confirm**. See
  [Assistant](03-modules/18-assistant.md).

- Maps: **Go to coordinates** (the magnifier in the map controls). Type or
  paste coordinates (decimal, with N/S/E/W, or degrees, minutes and
  seconds) and the map flies there and marks the spot; save it as a place
  from there.
- Missions: the printed briefing and the briefing saved to Files include
  the linked notes in full, in an appendix (each note on a new page), so
  one printout has everything.

### Fixed

- Missions: a printed briefing no longer gets a black frame around the
  pages when the browser prints background graphics in the dark theme,
  and numbered and bulleted lists are no longer cut off at the left edge.

## 0.3.0 (2026-11-29)

Outposts working together, and planning: sync between paired outposts (by
hand, automatically when they meet, or on a USB drive), Notes, and
Missions with briefings, waypoints, timetables and printable map images.
Nothing to do when updating; to sync, update both outposts to this
version and pair them on the new Sync screen.

### Added

- Missions (`/missions`): plan a trip or an operation in one place:
  objective and status, a briefing with formatting and linked notes,
  waypoints on the offline map (optionally as a route), a timetable, the
  team with callsigns, a gear and task checklist, comms channels and
  risks. Duplicate a mission as a template, print the briefing for the
  field (with map images of every waypoint, made from the offline map) or
  save it to Files as one page to share, and share single missions with
  paired outposts. The waypoints of open missions also show on the Maps
  screen, as a layer you can switch off. See
  [Missions](03-modules/17-missions.md).

- Notes (`/notes`): notes in a tree with simple formatting (headings,
  lists, quotes, code, links), saved as you type, for every account. Each
  note can be shared with paired outposts (**Share with paired outposts**):
  only those travel when Notes is shared in Sync. See
  [Notes](03-modules/16-notes.md).

- Sync (`/sync`, admins): share board posts, supplies, files, map regions
  and library books with another outpost. Pair two devices once with a
  code, choose per device what it sends and receives, and press Sync now:
  a preview shows what comes in, then this device fetches it. Nothing syncs
  by itself unless you turn on "Sync automatically" for a device: then the
  two sync as soon as they see each other.
  Without a common network, export a bundle into Files, carry it on a USB
  drive and import it on the other device. Board posts from another device
  show where they come from; Supplies shows the other devices' stock read
  only. Sharing maps also shares the places added on the map, both ways.
  See [Sync](03-modules/15-sync.md).

## 0.2.0 (2026-11-28)

Accounts and login, new apps (Files, Board, Supplies, Network), new
screens for Settings and Diagnostics, ready-made images and a one-line
install, start at boot, `basecamp.local` on the hotspot, and an update
banner for new releases.

Action needed: after updating, open outpost in a browser and create the
admin account with the setup code that `./start.sh` prints.

### Added

- Update banner: once a day, while the Pi is online, outpost asks GitHub
  whether a newer release exists and shows admins a banner on Home with
  what's new and the command to run (`./update.sh`). The System screen
  has a Version card with **Check now**, and `./start.sh` and
  `./manage.sh status` mention a new release too. Turn the check off with
  `CORE_UPDATE_CHECK=false` in `.env`.

- Devices on the Pi's Wi-Fi hotspot open outpost at
  `http://basecamp.local:8080` instead of the IP address. `./install.sh`
  offers it with the Network module (sudo); set it up or change the name
  with `./manage.sh network hotspot-name [NAME]` or
  `sudo host/hotspot-name/install-hotspot-name.sh --name NAME`, remove it
  with `sudo host/hotspot-name/uninstall-hotspot-name.sh`. `./start.sh`
  prints the address as `Hotspot:`.

- Accounts and login: outpost is only open to logged-in accounts. On the
  first visit after installing (or after this update) the web app asks you
  to create the admin account, with a setup code that `./install.sh` and
  `./start.sh` print (also `./manage.sh users setup-code`), so only someone
  with access to the Pi can become admin. Admins add further accounts on the new Users
  screen (`/users`) and choose the role: `admin` or `user`. The account
  button in every header changes your password and logs you out. Forgot
  the admin password? `./manage.sh users reset-password NAME` on the Pi.
- System, Logs, Settings, Diagnostics and Users are for admins only:
  users don't see them, and core refuses their data to users. The status
  strip stays visible to everyone.
- One-line install:
  `curl -fsSL https://raw.githubusercontent.com/faebeee/offline-pi/main/get.sh | bash`
  installs git if needed, clones outpost to `~/outpost` and runs the
  installer.
- Ready-made images: every version's images are published for 64-bit
  Raspberry Pis and PCs, so installing and updating download them in a few
  minutes instead of building for 10 to 30 minutes on the Pi. Without
  published images (local changes, a fork) they are still built locally;
  `--build` forces that.
- outpost starts by itself when the Pi boots, and stops cleanly at
  shutdown, so a power cut no longer leaves it off. `./manage.sh autostart
  off` turns that off. Existing installs get it with the next
  `./install.sh` or `./update.sh`.
- Files (`/files`): a shared folder on the Pi. Everyone on its network can
  upload (button or drag and drop, with progress), make folders, rename,
  open and download files; deleting is for admins. Files are
  plain files in `FILES_DATA_DIR`; `FILES_MAX_UPLOAD_MB` and
  `FILES_MIN_FREE_MB` limit uploads. Part of outpost itself: always there.
- Board (`/board`): a notice board for notices, needs, offers and
  check-ins, no accounts needed. Needs and offers can be marked done;
  pinning and deleting are for admins. It is part of outpost
  itself (posts in `CORE_DATA_DIR/board.json`), so it is there after
  `./start.sh`, no install step needed.
- Supplies (`/supplies`): your emergency stock with quantities, places
  and best-before dates. Warns about expired, expiring and low items and
  shows how many days the water lasts for your household. Part of outpost
  itself (`CORE_DATA_DIR/supplies.json`): always there.
- Library: an "In an emergency" section on the library home with topics
  such as CPR, bleeding, burns, hypothermia and water purification; each
  opens the best article in your books. Without a searchable book it
  offers an emergency starter set (WikiMed, Military medicine, NHS
  Medicines, CD3WD), which CHOOSE BOOKS can also tick in one go.
- Network module (`/network`): who is on the Pi's Wi-Fi hotspot, with
  MAC address, vendor (looked up offline), IP, hostname, signal, traffic
  and the devices of the last 30 days. Devices can be blocked (with a
  note) and unblocked; a blocked device gets no traffic through the Pi.
  Blocking is enforced by a small host helper (`host/network-guard`,
  root, nftables). Re-run `./install.sh`, choose Network and let it
  install the helper.
- Network: `./install.sh` asks whether the Wi-Fi hotspot should be on or
  off (default: leave it) and on which Wi-Fi interface (also used at boot
  and watched by the Network screen), and `./manage.sh network hotspot on|off`
  switches it any time. It is on purpose not in the web app, so nobody can
  cut everyone off from a browser. It needs the hotspot fallback
  (`host/hotspot-pi`) and the current blocking helper: run
  `./manage.sh network install-guard` once on the Pi.
- Three new themes in the theme picker (the sun/moon button in the
  header): Night vision (red only, keeps your eyes used to the dark, the
  map is tinted red too), Terminal (green on black) and Paper (a warm
  light theme).
- Hotspot fallback: `sudo hotspot-fallback.sh --hotspot` opens the
  hotspot without looking for the preferred Wi-Fi. Re-run
  `sudo ./install-hotspot-fallback.sh` to get it.

- Hotspot fallback (`host/hotspot-pi`): started by hand
  (`sudo hotspot-fallback.sh`), the script lets you choose the Wi-Fi
  interface for the hotspot from a list and can save it as the boot
  default; `--iface <name>` skips the question. Re-run
  `sudo ./install-hotspot-fallback.sh` to get it.
- Maps: region downloads can be paused and resumed. What a download
  fetched is kept on the Pi, so after a pause, a dropped connection, an
  error or a restart, RESUME DOWNLOAD goes on from where it stopped
  instead of starting over. CANCEL AND DELETE throws it away. Unfinished
  downloads are listed on the Regions tab. While it downloads, a region
  needs about its archive size plus its download size of free space.
  Rebuild with `./start.sh` (or `./update.sh`) to get it.
- `./stop.sh` stops outpost (core, then every module). Nothing is removed
  and the module switches on the home page are kept; `./start.sh` starts
  it again.
- Settings (`/settings`): a new screen with every setting of the Pi, read
  only. It lists the `.env` values with their meaning and default (changed
  ones marked, PINs and passwords hidden) and every data folder with its
  path, drive, free space and size. Rebuild with `./start.sh` (or
  `./update.sh`) to get it.
- Diagnostics (`/diagnostics`): a new screen for troubleshooting. It
  checks whether every installed module runs and answers, whether each
  data folder exists, sits on its drive (not on the SD card because the
  USB drive is not mounted), is writable for the containers and has free
  space, plus the USB drive, Podman, power supply, temperature, memory and
  clock. Each problem comes with what to do; REPORT downloads the result as
  a text file. Rebuild with `./start.sh` (or `./update.sh`) to get it.
- The status strip shows `NET ONLINE` or `NET OFFLINE`: whether the Pi
  gets out to the internet. Core checks about once a minute against the map
  and library download servers; set `CORE_INTERNET_CHECK_URLS` empty to
  switch it off.
- Themes: the theme button in the header opens a theme picker with three
  new neon themes next to Outpost and Daylight: Neon (magenta on violet),
  Netrunner (cyan on deep blue) and Toxic (acid lime on black).
- The status strip at the top of every screen shows the Pi's vitals:
  CPU temperature, input voltage, CPU and memory usage and the system
  disk, in amber or red when they need attention.
- `host/usb-storage`: mounts a USB stick or SSD automatically at every
  boot and whenever it is plugged in, so maps and library data can live on
  it. Run `sudo host/usb-storage/install-usb-storage.sh`, then
  `./install.sh` to point the data directories at the drive.

### Changed

- `./update.sh` installs releases only: the newest version tag (for
  example `v0.2.0`), no longer the newest commit on `main`. If your
  checkout is already newer than the newest release, it stays as it is
  until a newer release comes out. New installs with `get.sh` start on the
  newest release too.
- The passthrough to the modules (`/svc/...`: map tiles, Library pages) is
  read only: changes go through the API, where your login and role are
  checked.
- Starting and stopping modules, blocking devices,
  deleting shared files, Board posts and supplies, and pinning posts are
  for admins now, instead of asking for a control PIN.
- The installer asks much less. A first install asks which modules, one
  folder for all data (for example on the SSD) and what a module can't do
  without. Port, access and a folder per module are asked
  only with `./install.sh --advanced`.
  Re-running it with a new data folder moves all data there.
- `./update.sh` now downloads the new images instead of rebuilding them
  and keeps every installer answer. `--clean` builds them locally from
  scratch.
- `./start.sh` downloads the images of the installed version when they are
  missing and removes images of older versions to free the disk.
  `--build` builds them locally instead; `--pull` is gone.
- Core's restart policy is now `on-failure` like the modules' (a crash is
  still restarted), and `install.sh` no longer enables
  `podman-restart.service`: outpost starts at boot through its own unit
  (see Added). `podman-restart.service` is left enabled on existing
  installs, since other containers may use it; disable it with
  `systemctl --user disable podman-restart.service` if nothing else needs
  it.
- The menu is split in two: your apps (Maps, Library, ...) at the top,
  the screens of outpost itself (System, Logs, Info, Settings,
  Diagnostics) at the bottom. On a phone the bottom bar shows a line
  between the two groups.
- System: the Power events card shows the latest 5 events; ALL in its
  header opens a window with every recorded event.
- The status strip is now exactly the same on every screen: the link to
  the Pi (`CORE · LIVE`), its vitals and the UTC time. What used to be
  screen-specific moved onto the screen: GNSS accuracy into the Maps
  context line, error and warning counts into the Logs context line; the
  region count, download and sync progress were already shown there.
- Module numbers in the headers follow the new list: Maps 01, Library 02,
  Network 03, Files 04, Board 05, Supplies 06, System 07, Logs 08, Info
  09, Settings 10, Diagnostics 11.
- Hotspot fallback: the hotspot is called `Basecamp-1` by default (new
  installs, or an empty `HOTSPOT_SSID`). An existing
  `/etc/hotspot-fallback.env` keeps its name; change `HOTSPOT_SSID` there
  to switch.

### Fixed

- Library: searching all books of a language, and the "In an emergency"
  topics, could fail with `Library answered HTTP 400` when a book without
  a full-text index (`TITLES ONLY`) or a book in several languages was
  installed. Such books are now left out or searched one by one, and an
  error from the Library says what is wrong.
- Maps: the setup failed with `ENOTEMPTY: directory not empty, rmdir
  '.../assets/fonts/Noto Sans Regular'` when the map assets live on a
  damaged exFAT drive (after a power cut). The setup now puts the new
  fonts and sprites in place without deleting the old ones first and only
  leaves an undeletable old copy behind (`fonts.old-*`). A failed setup no
  longer always blames the internet connection: drive errors point to
  Diagnostics.
- Maps: downloading a large region no longer fails with `stream error:
  ... PROTOCOL_ERROR`. The download now uses HTTP/1.1 and starts over by
  itself (up to 3 tries) when the connection to the map server drops.
- `./update.sh` and `./start.sh --pull` failed with podman-compose
  (`argument --pull: invalid choice: 'core'`).
- `./update.sh` and `./start.sh --pull` failed with podman-compose 1.3
  (Raspberry Pi OS) with `argument --pull: ignored explicit argument
  'always'`. The build now uses the pull option the installed compose
  understands.

### Removed

- The `CONTROL_PIN` setting: the admin role replaces it. It is ignored if
  it is still in your `.env`.
- Mesh: the Meshtastic messaging module, its screen and the nodes layer
  of Maps are gone, together with the old Mesh map module and the `MESH_*`
  settings. On an existing install, remove the old container and images
  with `podman rm -f outpost-mesh; podman rmi $(podman images -q '*outpost-mesh*')`;
  your old message history stays in `MESH_DATA_DIR` (`data/mesh` by
  default) until you delete it yourself.

## 0.1.0 (2026-11-10)

The first versioned release: everything outpost could do up to this point.

### Added

- One app on one port: core (the API and the web app) with the modules
  Maps, Library, Mesh and Mesh map behind it, plus the System, Logs and
  Info screens.
- Maps: offline vector maps by region, downloads with progress, place
  search and points of interest.
- Library: offline Kiwix content (emergency knowledge, Wikipedia
  selections), with a catalog to download from the UI.
- Mesh: Meshtastic messaging over a USB or network node; Mesh map: the
  nodes of the mesh on the offline map.
- System: a live dashboard of the host (CPU, memory, temperatures, power,
  disks, network, containers); start and stop modules, protected by the
  control PIN.
- Logs: the logs of core and every module in one screen, with download.
- Info: this documentation in the app, with navigation and search.
- `install.sh`, `start.sh`, `update.sh`, `manage.sh` and `uninstall.sh`,
  on a Raspberry Pi (Linux) and on macOS with a Podman machine.
- Data directories that can be moved to an SSD.
- Versioning: the version in `package.json` and this changelog.

### Changed

- The project is called **outpost** now (it was offline-pi). Containers
  and images are named `outpost-*`; the first `./start.sh` or
  `./update.sh` replaces the old `offline-pi-*` ones and keeps the data.
