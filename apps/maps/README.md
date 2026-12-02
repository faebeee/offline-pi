# Offline Maps

Self-hosted vector map tiles with a browser viewer. Download a region once, then
pan and zoom with no internet connection.

Part of outpost: installed with the root `./install.sh` (pick `maps`) and
reached at `/maps` on `PORT` (8080). Add a region from the UI: setup, search,
download and delete all happen in the browser. See the root README for
install, start and uninstall.

Maps is **served by core itself**: there is no maps container. This folder
only holds the manifest (`module.json`, `"service": "core"`) and this README.
The code is core's maps domain (`apps/core/src/domains/maps/`), the screen is
part of the web app (`apps/web/src/features/maps/`, `apps/web/src/routes/maps.tsx`),
built on the Outpost design system (`@outpost/ui`, see `DESIGN.md`). The
browser talks only to core: `/api/maps/...` for the API, `/svc/maps/...` for
the raw map files, and the Socket.IO namespace `/maps` for job progress.

The basemap follows the UI theme (moon/sun button in the header): the night
theme loads the `dark` style, the day theme `light`. Both are the Protomaps
flavors with their ground, water and boundaries tuned to the Outpost tokens
(`application/style.service.ts`).

---

## How it works

Regions are extracted out of the global [Protomaps](https://protomaps.com) planet
build using HTTP range requests, so adding a city downloads only that city's
tiles, not the 130 GB planet file. Each region lands in
`$MAPS_DATA_DIR/regions/<name>.pmtiles` (`MAPS_DATA_DIR` defaults to
`./data/maps`; point it at an external SSD mount to keep large catalogs off
the SD card).

Core serves tiles, the MapLibre styles, glyphs and sprites, all from the Pi.
Nothing is fetched from a CDN at runtime, which is what makes the viewer work
with the network unplugged.

```
$MAPS_DATA_DIR/regions/*.pmtiles        one archive per region
$MAPS_DATA_DIR/regions.json             registry: bbox, zoom range, build date, size
$MAPS_DATA_DIR/downloads/<name>/        an unfinished download (see "Resumable downloads")
$MAPS_DATA_DIR/geofabrik-index.json     catalog of 554 named regions
$MAPS_DATA_DIR/offline-maps.db.migrated the old places database, kept after the move
$MAPS_ASSETS_DIR/fonts, .../sprites     map fonts and sprites
CORE_DATA_DIR/places.json               the places people put on the map
```

Compose mounts `MAPS_DATA_DIR` and `MAPS_ASSETS_DIR` into core
(`MAPS_PATH`, `MAPS_ASSETS_PATH` inside the container; in development core
uses the `*_DIR` values directly, `platform/storage/module-dirs.ts`). The
`pmtiles` tool (go-pmtiles) is part of core's image; in development set
`PMTILES_BIN` to a local copy.

### Code (apps/core/src/domains/maps/)

```
api/maps.controller.ts         /api/maps/*: status, setup, regions, search, downloads, jobs, places, styles
api/maps-files.controller.ts   /svc/maps/*: tiles, .pmtiles, fonts, sprites, styles (GET only)
api/maps-installed.guard.ts    404 while Maps is not installed
application/jobs.service.ts    jobs in memory, one at a time; every change on Socket.IO /maps
application/download.service.ts   search result -> estimate -> confirm -> extract -> region
application/import.service.ts  a finished region from a URL (sync)
application/region-search.service.ts  Geofabrik catalog, Nominatim, planet builds
application/setup.service.ts   fonts, sprites, catalog: a job, and by itself at the first start
application/style.service.ts   MapLibre styles from @protomaps/basemaps
infrastructure/                registry, archives (pmtiles), range cache, partial downloads,
                               places store and its SQLite migration, tar.gz reader, geometry
maps.events.ts                 Socket.IO /maps: watchJob, unwatchJob, job
```

CPU-heavy work stays off core's event loop: `pmtiles extract` is a child
process (never through a shell), and simplifying a big boundary (a country
from Nominatim) runs in a `worker_threads` worker (`geometry.worker.ts`).

## First-run setup

The Maps screen needs fonts and sprites (from
[protomaps/basemaps-assets](https://github.com/protomaps/basemaps-assets),
about 6 MB packed, unpacked in JavaScript: no `tar` or `unzip` binary) and the
Geofabrik region index. Core fetches them by itself at the first start with
internet (and every few minutes until it worked); the setup button on the
Maps screen (`POST /api/maps/setup`) does the same on demand.

## Adding regions

Open the panel (layers button on the map), press **ADD REGION** and search for
a city, state or country. Names resolve against the Geofabrik catalog first
(exact administrative borders, 554 entries); anything it doesn't cover falls
back to OpenStreetMap's Nominatim, so ambiguous names come back as a list:

```
Austin   Travis County, Texas, United States · 0.38° × 0.42°
Austin   Mower County, Minnesota · 0.13° × 0.07°
```

Selecting one outlines it on the map. Pick a detail level, and the exact cost
is measured with a real `pmtiles extract --dry-run` before anything downloads:

```
Archive        To download     Planet build
741 MB         779 MB          20261026
```

Confirm and the extract runs with live progress. Rough sizes at the default
zoom 15: a city like Berlin is ~65 MB, a country like Switzerland ~750 MB.
Each level down roughly halves that.

Deleting is the trash button on a region row, then a hold-to-confirm button
(admins only: a region is shared data).

Only one job runs at a time; a second request gets a `409`. Jobs live in
memory, so restarting core drops them; an interrupted download stays
resumable, and an archive left half-moved is swept on the next start.

### Resumable downloads

go-pmtiles can't resume an extract, but for one build, boundary and zoom
range it always requests the same byte ranges. So `pmtiles extract` reads
the planet build through a caching proxy on `127.0.0.1`
(`infrastructure/range-cache.ts`): every range it fetches is stored, a range
cut off midway is continued from its last byte (the last 1 MiB of it is
fetched again, in case a power cut left it unwritten), and the proxy retries
dropped connections itself. Running the extract again replays the stored
ranges from disk and only fetches what is missing. The size estimate (the
dry run) goes through the proxy as well; the ranges it fetched become the
download's first ones. go-pmtiles only ever talks plain HTTP to the proxy.

Each unfinished download is a folder (`infrastructure/partial.store.ts`, the
same layout the maps container used, so its downloads resume in core):

```
$MAPS_DATA_DIR/downloads/<name>/download.json     plan, build, ETag, status, last error
$MAPS_DATA_DIR/downloads/<name>/boundary.geojson  the --region polygon
$MAPS_DATA_DIR/downloads/<name>/ranges/           <start>-<end>[.part] of the build
$MAPS_DATA_DIR/downloads/<name>/<name>.pmtiles    the archive while it is written
```

A failure or a pause keeps the folder and marks the job `resumable`; a
restart of core leaves it as "interrupted". Resume continues it (always the
same build: the stored ETag is sent as `If-Match`, so a changed build fails
instead of mixing data); a cancel or discard removes it. While downloading,
a region needs about its archive size plus its transfer size on disk.

### Importing a region from a URL

Domain sync adds a region another outpost shares (or one from a bundle) with
an `import` job (`application/import.service.ts`): the finished `.pmtiles`
file streams into `downloads/import-<name>.pmtiles.partial`, a dropped
connection is retried three times with `Range: bytes=<size>-`, a failed job
keeps the partial file so the next sync resumes it. The file must have
exactly the announced size and a readable pmtiles header before it is moved
into `regions/`. Every field of the region record is checked again (it is
untrusted input); redirects are not followed.

## Places on the map

Right-click the map, long-press on touch, or use **SAVE PLACE AT MAP CENTRE**
in the panel's Places tab to drop a pin, then give it a name. Markers are
draggable: let go and the new position is saved. The Places tab lists the
places inside the current viewport.

Places are global, not owned by a region: deleting or re-downloading a
region leaves them alone. Core keeps them in `CORE_DATA_DIR/places.json`
(`infrastructure/places.store.ts`), at most 20 000 and `PLACES_MAX_MB`
(default 16) in all. The first start after the update from the maps
container moves them over from `$MAPS_DATA_DIR/offline-maps.db`
(`places-migration.ts`, with `node:sqlite`) and renames the database to
`offline-maps.db.migrated`.

Places sync with other outposts with the maps dataset (domain sync): each
carries its `origin`, the HLC of its last change and a change counter
`seq`; a deletion leaves a tombstone. Per place the later change wins. The
wire format is the maps container's, so outposts on an older version still
sync with this one.

## Configuration

Set in the root `.env` (see the root README):

| Variable | Default | Description |
|---|---|---|
| `MAPS_DATA_DIR` | `./data/maps` | Regions, unfinished downloads, the registry. Point at an SSD mount for large catalogs. |
| `MAPS_ASSETS_DIR` | `./data/maps-assets` | Map fonts and sprites (~20 MB). |
| `PLACES_MAX_MB` | `16` | Size limit of `places.json`. |
| `PMTILES_BIN` | `pmtiles` | The go-pmtiles tool (in core's image; set it in development). |

Re-running `./install.sh` re-asks the data folder and moves existing regions
and assets to a new path (e.g. a newly mounted SSD). `./uninstall.sh` keeps
them unless you confirm deleting them.

## Map files (/svc/maps/)

Read only (GET and HEAD), behind the login like everything under `/svc/`.
These are the URLs the maps container had behind core's passthrough, so saved
styles and other outposts keep working:

| Route | Purpose |
|---|---|
| `/svc/maps/tiles/:region/:z/:x/:y.mvt` | Vector tile (204 when there is none) |
| `/svc/maps/pmtiles/:region.pmtiles` | Raw archive, with HTTP range support |
| `/svc/maps/fonts/:fontstack/:range.pbf` | Glyphs |
| `/svc/maps/sprites/*` | Sprite sheets |
| `/svc/maps/api/styles/_all.json`, `/svc/maps/api/styles/:region.json` | MapLibre styles (the web app uses `/api/maps/styles/:name`) |

Styles take their scheme and host from the request (`req.secure`, `Host`), so
a page loaded over HTTPS gets `https://` tile URLs. Tiles are stored gzipped:
clients that send `Accept-Encoding: gzip` get the stored bytes, others get
them decompressed. Tiles, fonts, sprites and archives are sent with
`Cache-Control: public, max-age=604800, immutable`.

The `/pmtiles/` route serves proper `206 Partial Content` responses, so the
archive can be opened by other tools over HTTP (with a login token):

```sh
pmtiles show http://<pi>:8080/svc/maps/pmtiles/berlin.pmtiles
```

## Development

```sh
PMTILES_BIN=/path/to/pmtiles npm run dev:core   # (repo root) core with Maps, MODULES=maps
npm run dev:web                                 # (repo root) the web app with the Maps screen
cd apps/core && npm test                        # places store, migration, tiles, styles, tar
```

## Offline guarantees

Internet is needed exactly twice: the one-time setup, and each region
download. Everything the viewer loads afterwards (tiles, style, glyphs,
sprites, the app bundle and MapLibre's web worker) is served from the Pi.

To verify, disconnect from the network and reload the page. The map must
render fully. A CDN dependency sneaking into the style is the usual way this
breaks.

## Attribution

Map data © [OpenStreetMap](https://openstreetmap.org/copyright) contributors,
tiles by [Protomaps](https://protomaps.com), styles from
[@protomaps/basemaps](https://github.com/protomaps/basemaps), fonts and sprites
from [protomaps/basemaps-assets](https://github.com/protomaps/basemaps-assets)
(fonts under the SIL Open Font License).
