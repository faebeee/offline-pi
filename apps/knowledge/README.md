# Offline Knowledge (Kiwix Box)

Offline emergency-knowledge box built on [Kiwix](https://www.kiwix.org/):
ZIM files (medical/first aid, food & water, shelter & repair, general
survival, reference) that are useful to have *without* internet access,
served over your LAN through core at `/library` (module label "Library").

- **Nothing is downloaded at install.** Once Outpost runs, you choose the
  books on the Library screen ("Choose books", `/library/catalog`): a
  curated list plus any other Kiwix book by name. Only what you tick is
  downloaded; unticking an installed book deletes it
- Everything runs in core (no container of its own): catalog lookup,
  resumable and checksum-verified downloads (Kiwix `.meta4` metalinks) and
  `kiwix-serve`, which core runs as a child process. The host only needs
  Podman
- Content is served immediately; each ZIM appears in the library as soon as
  its download completes
- Configurable storage location (point it at your SSD)
- Works fully offline once downloaded
- A "Library" screen in the web app (see below) lists books, searches and
  opens articles in an in-app reader; the article pages stay Kiwix's own

## Requirements

- Outpost installed with the `knowledge` module (root `./install.sh`;
  see the root README for install, start and uninstall).
- Internet access while the books download.
- Enough free disk space for what you choose (the screen shows each book's
  size and the free space). Core checks free space before each download
  and skips a ZIM that doesn't fit.

Open `http://<pi-ip>:8080/library`, choose books and apply. Core
downloads them in the background and serves each one as soon as it is
complete. After a restart it resumes unfinished downloads of the selection
(`KNOWLEDGE_AUTO_SYNC`).

## Library screen

`/library` is the "Library" screen of the single web app (`apps/web`, code
in `apps/web/src/features/library/` and `apps/web/src/routes/library.*.tsx`,
built on the shared Outpost design, see `DESIGN.md` in the repo root): a
full-text search field and the list of installed books with language,
article count and content date. It goes through core's library domain
(`apps/core/src/domains/library/`): `/api/library/books` parses kiwix-serve's
OPDS catalog (`catalog/v2/entries`), so new downloads show up after a
reload, and `/api/library/search` uses kiwix's `search?format=xml`. Articles
open in an in-app reader (`/library/read?url=...`), an iframe of Kiwix's
viewer.

The screen also shows the **background sync**: while selected books
download it shows which book (n of m), how far it is and a `SYNC n/m` strip
item, and the book list refreshes as each one completes; afterwards a badge
says "Up to date", or a banner explains problems or an interrupted sync and
offers a retry.
Core keeps the state in memory (`/api/library/sync`, with the bytes
downloaded so far) and saves it to `.cache/sync.json` in the content dir at
every step (atomically), so after a restart an unfinished run reads as
interrupted.

kiwix-serve runs with `--urlRootLocation=/svc/library` (the manifest's
path), so its viewer and search pages live under `/svc/library/`,
core's passthrough, which forwards the path without stripping it. Kiwix's
own home page is there too (no custom index).

## Choosing books

"Choose books" (`/library/catalog`, `features/library/Catalog.tsx`) lists
the curated books by topic with their approximate size and state
(installed, downloading, queued, not downloaded), the free space on the
library disk, and a field to add any other book by its Kiwix name: the ZIM
file name without date suffix and `.zim`, as listed on
<https://download.kiwix.org/zim/> (e.g. `wikipedia_de_all_nopic` for
`wikipedia_de_all_nopic_2026-10.zim`). Pick the flavour explicitly (`_maxi`
with images, `_nopic`, `_mini`). "Apply" saves the selection; when it
removes installed books it is a hold-to-confirm button that says how many
will be deleted. "Check for newer versions" downloads updates of installed
books.

- The curated list lives in core: `apps/core/src/domains/library/domain/catalog.ts`
  (WikiMed, military medicine, NHS Medicines, MedlinePlus, CDC Travelers'
  Health, three cookbooks, iFixit, Low-Tech Magazine, Hundred Rabbits, CD3WD,
  True Prepper, Ready.gov, Rabbit Waves, Survivor Library (~210 GB) and
  Simple English Wikipedia). None of them is preselected.
- The selection is `selection.txt` in the content dir, one key per line,
  written by core (`LibraryFilesService.apply`): it stops a running sync,
  writes the selection, deletes ZIMs and partial downloads that are no
  longer selected, and starts the sync in the background (its lines go to
  core's log, context `library`).
- API (core's library domain): `GET /api/library/catalog`,
  `PUT /api/library/selection` (`{ keys }`, the complete new selection),
  `POST /api/library/sync` (`{ update }`, retry or check for updates),
  and for `manage.sh` (admins only) `GET /api/library/files` and
  `POST /api/library/prune`. While the Library is not installed they
  answer 404, while it is switched off 503.
- Books from another outpost (sync): core's sync domain calls
  `LibraryFilesService.fetch(url, file, size)`, which downloads the ZIM in
  the background from a direct URL with range support (the other
  outpost's core, or this core on loopback for a staged upload) into
  `.partial/`, checks it has exactly SIZE bytes, moves it into `zim/` and
  rebuilds `library.xml`. It adds the book's key to `selection.txt` first,
  so `apply`/`prune` keep it. One fetch at a time (409 while one runs, 400
  for invalid arguments); the status is kept in memory and in
  `.cache/fetch.json` (`file`, `state` running/done/failed, `error`,
  `bytes`, `startedAt`, `finishedAt`). A failed fetch keeps its partial
  file, so the next try resumes; a sync skips the book while it is being
  fetched.
- Upgrading from the old fixed set (`zims.txt`): on the first start without
  `selection.txt` core selects every book already on disk, so nothing is
  deleted or downloaded.

## Managing content later

```bash
./manage.sh knowledge list     # installed ZIMs, which are served, which are missing
./manage.sh knowledge sync     # download missing selected books now
./manage.sh knowledge update   # download newer versions of the selected books
./manage.sh knowledge prune    # delete old versions + ZIMs no longer selected (asks)
./manage.sh logs core          # core's log: kiwix-serve and the downloads (context "library")
```

These go through core's API (`core_api`), so Outpost has to be running and
the Library switched on (home page switch or `./manage.sh start knowledge`).
`sync` and `update` start the download in the background and return. `update`
downloads new versions alongside the old ones; the library switches to the
newest file per entry right away, and the old file stays on disk until you
run `prune`. Only one sync/prune runs at a time.

## Configuration

Set in the root `.env` (see the root README):

| Variable | Default | Description |
|---|---|---|
| `KNOWLEDGE_CONTENT_DIR` | `./data/knowledge` | ZIM files, partial downloads, catalog cache, `library.xml`. Point at your SSD. |
| `KNOWLEDGE_PORT` | `8082` | Internal port of the kiwix-serve core runs (loopback only, `MODULES_BIND_ADDRESS`), passed through by core at `/svc/library/`. |
| `KNOWLEDGE_AUTO_SYNC` | `true` | `true`: resume downloads of selected books on every start. `false`: only from the Library screen or `./manage.sh knowledge sync`. Nothing is downloaded before something is selected. |

Re-running `./install.sh` re-asks `KNOWLEDGE_CONTENT_DIR` and moves the
library to a new path (e.g. a newly mounted SSD); if the copy fails, both
copies and `.env` stay as they are. `./uninstall.sh` keeps the library
unless you confirm deleting it.

## How it works

- The Library has no container: its manifest says `"service": "core"`
  (still `"optional": true`, chosen in `install.sh`). Core's library domain
  (`apps/core/src/domains/library/`) does the work; core's image has
  `kiwix-serve` and `kiwix-manage` (static kiwix-tools). The content
  directory is mounted read-write into core.
- `KiwixServer` (`application/kiwix-server.service.ts`) attaches to the
  module (`ModulesService.attach`), so the dashboard's start/stop and the
  saved on/off state apply to it. Starting builds `library.xml` from the
  newest file of each entry in `zim/`, runs
  `kiwix-serve --library --monitorLibrary --port=KNOWLEDGE_PORT
  --address=MODULES_BIND_ADDRESS --urlRootLocation=/svc/library library.xml`
  (spawned without a shell, so new downloads show up without a restart) and
  resumes the sync of the selection in the background
  (`KNOWLEDGE_AUTO_SYNC`). Stopping the module stops the downloads too
  (partial files stay and resume later).
- The process supervisor (`infrastructure/process-supervisor.ts`) works
  like `restart: on-failure`: a crash is restarted after a growing delay,
  at most 5 times in 10 minutes, then the module stays stopped with an
  error until it is started again. A stop sends SIGTERM, then SIGKILL after
  10 s; core stops kiwix-serve when it shuts down, and a kiwix-serve left
  over from a crashed core (its pid in `.cache/kiwix-serve.pid`) is stopped
  on the next start. Its output goes to core's log (context `library`), so
  the Logs screen shows it. Health: kiwix-serve's root answering.
- The sync reads the official Kiwix OPDS catalog
  (`https://library.kiwix.org/catalog/v2/entries`, cached for a day in
  `.cache` in the content directory) only when something is missing or an
  update was requested. Without internet it logs a warning and keeps
  serving.
- Each entry's `.meta4` metalink carries mirrors, the exact size and
  checksums. Core downloads into `.partial/` with one connection, resuming
  with HTTP `Range` requests (across restarts too), trying the mirrors in
  turn, checks free space first (the rest of the file plus 5 %), verifies
  the SHA-256 and only then renames the file into `zim/`. A checksum
  mismatch deletes the partial file. A partial file left by the old
  container's `aria2c` (with a `.aria2` file next to it) may have gaps, so
  that download starts over once.
- `library.xml` is rebuilt with `kiwix-manage` into `library.xml.tmp` and
  renamed into place, one build at a time.

## Project layout

```
module.json                                Module manifest (path, port, data dir)
apps/core/src/domains/library/
  application/library-files.service.ts     selection, sync, apply, prune, fetch, library.xml
  application/kiwix-server.service.ts      kiwix-serve as a supervised child process
  infrastructure/downloader.ts             resumable, verified downloads
  infrastructure/kiwix-catalog.ts          the Kiwix catalog and .meta4 files
  infrastructure/process-supervisor.ts     restart, stop, logs, health
```

Setup, start/stop and `manage.sh` commands live in the repo root
(`lib/modules/knowledge.sh`).
