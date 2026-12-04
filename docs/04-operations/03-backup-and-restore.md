# Backup and restore

Outpost makes a backup of everything you can't download again: on the
System screen (admins) or with `./manage.sh backup`. It is one zip file;
keep it on another disk than the Pi's. This page says what is inside, how
to make one, how to restore it, and how to copy the data by hand.

## What to back up

| What | Where | Can you get it back without a backup? |
|---|---|---|
| Settings | `.env` in the project folder | Partly: `install.sh` asks again, but ports and module settings are lost. Small, always back it up. |
| Places on the map | `CORE_DATA_DIR` (`places.json`) | **No.** Places you saved yourself. (Before this version: `MAPS_DATA_DIR/offline-maps.db`, moved by core at its first start and kept as `offline-maps.db.migrated`.) |
| Shared files | `FILES_DATA_DIR` | **No.** Whatever people uploaded. Plain files and folders: copy them as they are. |
| Accounts | `CORE_DATA_DIR` (`users.json`) | **No.** User names, roles and password hashes. Without it Outpost asks for a new admin account, and everyone else needs a new account. |
| Logins | `CORE_DATA_DIR` (`sessions.json`, `cli.token`) | Not needed: without them everyone logs in again; core writes a new `cli.token` at every start. |
| Notice board | `CORE_DATA_DIR` (`board.json`) | **No.** The posts exist only on this Pi. |
| Missions | `CORE_DATA_DIR` (`missions.json`) | **No.** Every mission plan. |
| Notes | `CORE_DATA_DIR` (`notes.json`) | **No.** Every note, with the deleted shared ones remembered for sync. |
| Supplies list | `CORE_DATA_DIR` (`supplies.json`) | **No.** Your stock list and household settings. |
| Sync | `CORE_DATA_DIR` (`instance.json`, `sync/`) | Recommended. This device's identity and its paired devices with their secrets (keep the backup private). Without it, pair the devices again; `sync/supplies/` and `sync/files-index.json` are rebuilt by the next sync. |
| HTTPS certificate | `CORE_DATA_DIR` (`tls/`) | Recommended. Outpost's certificate authority; keep the backup private (`ca.key`). Without it a new one is made, and every phone that installed the old certificate has to install the new one. |
| Device names | `CORE_DATA_DIR` (`device-names.json`) | Partly: an admin names the devices again on the Network screen. |
| Activity log | `CORE_DATA_DIR` (`activity.json`) | Not needed, unless you want to keep who did what. |
| Connect Wi-Fi | `CORE_DATA_DIR` (`connect.json`) | Partly: an admin enters the Wi-Fi again on the Connect screen (holds the Wi-Fi password). |
| Dashboard data | `CORE_DATA_DIR` (`history.json`, `modules.json`) | Not needed: 24 h history, power events and which modules are switched off. Small. |
| Map regions | `MAPS_DATA_DIR` (`regions/`, `regions.json`) | Yes, download them again in Maps (needs internet, can be many GB). |
| Map fonts and sprites | `MAPS_ASSETS_DIR` | Yes, core downloads them again at its next start when online. |
| Library books | `KNOWLEDGE_CONTENT_DIR` (`zim/`) | Yes, download them again (needs internet, can be hundreds of GB). |
| Book selection | `KNOWLEDGE_CONTENT_DIR` (`selection.txt`) | Yes, choose the books again on the Library screen. Small. |

The code itself is in Git and does not need a backup.

Look up the actual locations in `.env`:

```sh
grep '_DIR=' .env
```

## Make a backup

On the System screen, card *Backup*: MAKE BACKUP, then DOWNLOAD BACKUP. Tick
*Include the shared files* to have the Files folder inside too.

On the Pi, in the project folder:

```sh
./manage.sh backup /media/usb            # into a folder (a USB stick)
./manage.sh backup --files /media/usb    # with the shared files
./manage.sh backup                       # only on the Pi: prints where it is
```

The zip (`outpost-backup-<name>-<date>.zip`) holds:

- `core/`: everything in `CORE_DATA_DIR` the table above marks **No** or
  *Recommended*, and the rest of it (history, activity log, module
  switches), except the local token, the setup code and earlier backups;
- `files/`: the shared files, with `--files` (or the box ticked);
- `outpost.env`: your `.env`, for reference (a restore never applies it);
- `README.txt` and `.outpost-backup` (version, date, name).

Map regions, map fonts and books are not inside: download them again, or
copy `MAPS_DATA_DIR` and `KNOWLEDGE_CONTENT_DIR` by hand (below), or bring
them over from another outpost with [Sync](../03-modules/15-sync.md).

Keep the backup private: it holds the password hashes, the pairing secrets
of other outposts, the Wi-Fi password of Connect and the HTTPS certificate
authority's key. Only one backup is kept on the Pi; a new one replaces it.

## Restore a backup

On the System screen: *Restore a backup*, CHOOSE A BACKUP, hold RESTORE.
On the Pi:

```sh
./manage.sh restore /media/usb/outpost-backup-outpost-pi-2026-12-04-1530.zip
```

Either way Outpost checks the file first and refuses one that is not an
Outpost backup, is damaged, or was made by a newer Outpost (update this one
first). Then Outpost restarts, and before anything else core:

1. moves everything now in `CORE_DATA_DIR` to
   `CORE_DATA_DIR/before-restore-<time>/` (the last two are kept);
2. unpacks the backup's `core/` in its place;
3. writes the backup's shared files into the Files folder, over files of
   the same name; other shared files stay.

If unpacking fails half way, the old data is moved back and nothing is
changed. The outcome is on the System screen (*Last restore*), in the
activity log and in core's log (`./manage.sh logs`, lines with
`[restore]`).

After a restore, log in with an account from the backup. The device is
then the outpost of the backup, with its name and sync pairings: don't run
the old device on the same network at the same time.

## Onto a new SD card

1. Install Outpost on the new card as usual (see
   [Install](../02-installation/01-install.md)); you don't need to create
   the admin account.
2. Restore the backup: `./manage.sh restore <file>`, or open the web app,
   create a temporary admin, and use the System screen.
3. Download the map regions and books again, or copy them by hand (below).

## Copy by hand

The data folders are plain folders. To copy them yourself (also the map
regions and books, which a backup leaves out), stop Outpost first, so the
copy matches one moment:

```sh
./stop.sh
mkdir -p /media/backup/outpost
cp .env /media/backup/outpost/
rsync -a --no-perms --no-owner --no-group /path/to/core/ /media/backup/outpost/core/
rsync -a --no-perms --no-owner --no-group /path/to/maps/ /media/backup/outpost/maps/
./start.sh
```

Replace `/path/to/...` with the paths from `.env` (`grep '_DIR=' .env`).
The `--no-perms --no-owner --no-group` options make the copy work on exFAT
drives too. To restore such a copy onto a new card: clone the project, put
`.env` and the folders back where `.env` expects them, and run
`./install.sh`; it keeps your answers as defaults and asks for every data
directory again. Some values in `.env` describe the old system
(`PODMAN_SOCKET`, `PODMAN_GRAPH_ROOT`, `VCIO_DEVICE`); `install.sh` detects
them again. The files in `CORE_DATA_DIR` that hold accounts and logins can
only be read by the user who runs Outpost; copy them as that user.

## See also

- [Storage and SSD](../02-installation/02-storage.md)
- [Install](../02-installation/01-install.md)
- [Uninstall](04-uninstall.md)
