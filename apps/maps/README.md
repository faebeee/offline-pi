# Offline Maps

Self-hosted vector map tiles with a browser viewer. Download a region once, then
pan and zoom with no internet connection.

Part of outpost: installed with the root `./install.sh` (pick `maps`) and
reached through core at `/maps` on `PORT` (8080). Add a region from the UI:
setup, search, download and delete all happen in the browser. See the root
README for install, start and uninstall.

The module has no UI of its own. The Maps screen is part of the single web
app (`apps/web`, React + TanStack, code in `apps/web/src/features/maps/` and
`apps/web/src/routes/maps.tsx`), built on the shared Outpost design system
(`@outpost/ui`, see `DESIGN.md`). The browser talks only to core: core's
maps domain (`apps/core/src/domains/maps/`) exposes `/api/maps/...`, calls
this backend's own `/api` on `MAPS_PORT`, and pushes job progress over the
Socket.IO namespace `/maps`. Raw map files (tiles, pmtiles, fonts, sprites)
go through core's passthrough at `/svc/maps/`.

The backend builds the absolute style URLs from the `X-Forwarded-Prefix` and
`Host` headers (`backend/src/common/public-base.ts`); core's maps domain sends
`/svc/maps`, so the style points at the passthrough.

The basemap follows the UI theme (moon/sun button in the header): the night
theme always loads the `dark` style, the day theme `light`. Both are the
Protomaps flavors with their ground, water and boundaries tuned to the Outpost
tokens (`backend/src/styles/style.service.ts`).

---

## How it works

Regions are extracted out of the global [Protomaps](https://protomaps.com) planet
build using HTTP range requests, so adding a city downloads only that city's
tiles — not the 130 GB planet file. Each region lands in
`$MAPS_DATA_DIR/regions/<name>.pmtiles` (`MAPS_DATA_DIR` defaults to
`./data/maps`; point it at an external SSD mount to keep large catalogs off
the SD card).

The backend serves tiles, a MapLibre style, glyphs and sprites, all from
the Pi. Nothing is fetched from a CDN at runtime, which is what makes the
viewer work with the network unplugged.

```
bin/pmtiles                       go-pmtiles CLI (installed on first run)
$MAPS_DATA_DIR/regions/*.pmtiles      one archive per region
$MAPS_DATA_DIR/regions.json           registry: bbox, zoom range, build date, size
$MAPS_DATA_DIR/downloads/<name>/      an unfinished download (see "Resumable downloads")
$MAPS_DATA_DIR/offline-maps.db        default database: your points of interest
$MAPS_DATA_DIR/geofabrik-index.json   catalog of 554 named regions
$MAPS_ASSETS_DIR/fonts, .../sprites   vendored map assets
backend/                          NestJS server + region CLI (@outpost/maps-backend)
../../packages/maps-shared/       types shared by server, core and web (@outpost/maps-shared)
```

The module is part of the outpost monorepo (npm workspaces + Turborepo,
see the root `AGENTS.md`): `backend` is a workspace of its own, and
`@outpost/maps-shared` holds the `/api` contract (`Region`, `Theme`,
response shapes), so a registry change fails the typecheck everywhere it is
used. From the repo root:

```sh
npm install                                   # once, every workspace
npx turbo run build --filter=@outpost/maps-backend
npx turbo run typecheck                       # every workspace
```

### Backend

A NestJS app on the Express adapter, compiled with `tsc` to `backend/dist`
(decorator metadata rules out esbuild-based runners). Modules mirror the routes:

```
src/regions/    registry + open PMTiles handles; /api/regions, /tiles, /pmtiles
src/styles/     MapLibre style assembly; /api/styles
src/assets/     vendored glyphs and sprites; /fonts, /sprites
src/places/     name -> boundary lookup; /api/places
src/pois/       points of interest; /api/pois
src/db/         TypeORM entities and migrations
src/jobs/       job registry + SSE stream; /api/jobs
src/downloads/  the add-a-region pipeline; /api/downloads
src/imports/    a finished region from a URL (sync); /api/imports
src/setup/      first-run bootstrap; /api/status, /api/setup
src/tools/      go-pmtiles binary wrapper
src/cli/        headless `setup` and `assets:fetch`, through
                NestFactory.createApplicationContext
```

Regions are managed from the UI, so the CLI only covers headless bootstrap
(`npm run maps:setup` in the repo root). It shares the server's providers rather than duplicating
them.

## Adding regions

Open the panel (layers button on the map), press **ADD REGION** and search for a city, state or country. Names
resolve against the Geofabrik catalog first (exact administrative borders, 554
entries); anything it doesn't cover falls back to OpenStreetMap's Nominatim, so
ambiguous names come back as a list to pick from:

```
Austin   Travis County, Texas, United States · 0.38° × 0.42°
Austin   Mower County, Minnesota · 0.13° × 0.07°
```

Selecting one outlines it on the map. Pick a detail level, and the exact cost is
measured with a real `pmtiles extract --dry-run` before anything downloads:

```
Archive        To download     Planet build
741 MB         779 MB          20261026
```

Confirm and the extract runs with live progress. Rough sizes at the default zoom 15: a city
like Berlin is ~65 MB, a country like Switzerland ~750 MB. Each level down
roughly halves that.

Deleting is the trash button on a region row, then a hold-to-confirm button (hold for 3 s, or hold Space/Enter).

Only one download runs at a time — a second request gets a `409`. Jobs live in
memory, so restarting the server drops them; any half-written archive is swept
on the next boot.

### Resumable downloads

go-pmtiles can't resume an extract, but for one build, boundary and zoom
range it always requests the same byte ranges. So once the estimate is
accepted, `pmtiles extract` reads the planet build through a caching proxy
on `127.0.0.1` (`src/downloads/range-cache.ts`): every range it fetches is
stored, a range cut off midway is continued from its last byte (the last
1 MiB of it is fetched again, in case a power cut left it unwritten), and
the proxy retries dropped connections itself. Running the extract again
replays the stored ranges from disk and only fetches what is missing.

Each unfinished download is a folder (`src/downloads/partial.store.ts`):

```
$MAPS_DATA_DIR/downloads/<name>/download.json     plan, build, ETag, status, last error
$MAPS_DATA_DIR/downloads/<name>/boundary.geojson  the --region polygon
$MAPS_DATA_DIR/downloads/<name>/ranges/           <start>-<end>[.part] of the build
$MAPS_DATA_DIR/downloads/<name>/<name>.pmtiles    the archive while it is written
```

A failure or a pause (`POST /api/jobs/:id/pause`) keeps the folder and marks
the job `resumable`; a restart leaves it as "interrupted". `POST
/api/downloads/:name/resume` continues it (always the same build: the
stored ETag is sent as `If-Match`, so a changed build fails instead of
mixing data); a cancel or `DELETE /api/downloads/:name` removes it. Once the
region is added, the folder goes. While downloading, a region needs about
its archive size plus its transfer size on disk.

### Importing a region from a URL

`POST /api/imports` (`ImportRegionRequest`: `url`, the `region` record,
`force`) adds a finished `.pmtiles` archive fetched from a URL, e.g. another
Outpost sharing its regions (sync). It is an `import` job, so it waits for no
estimate and shares the one-job lock. The file streams into
`data/downloads/import-<name>.pmtiles.partial`; a dropped connection is
retried three times with `Range: bytes=<size>-`, and a failed job keeps the
partial file so importing the same region (same build and size) again
resumes it. A cancel deletes it. The finished file must have exactly
`region.bytes` bytes and a readable pmtiles header before it is moved into
`data/regions/` and the record is written. Bad input is a 400, an existing
region without `force` a 409.

## Points of interest

Right-click the map, long-press on touch, or use **SAVE PLACE AT MAP CENTRE** in
the panel's Places tab to drop a pin, then give it a name. Markers are square
"saved place" markers with a mono label, and they are draggable: let go and
the new position is saved.

The Places tab lists the POIs inside the current viewport and shows how many
are outside it. Clicking one flies to it and opens its editor, which also
deletes it (hold to confirm).

The API still stores an `emoji` per POI. The UI follows the Outpost design
system, which uses no emoji, so it neither shows nor edits it: new places get
the default and edits keep the existing value.

POIs are synced with other outposts by core's domain sync (with the maps
dataset): each row carries `origin`, `origin_name`, `hlc` (core stamps
every change it sends: `stamp` in the create/update body, `?hlc=` on
DELETE) and a change counter `seq`; deletions leave a row in
`poi_tombstones`. `GET /api/pois/changes?since=&boxes=` lists what changed,
`POST /api/pois/apply` merges another instance's changes (later `hlc`
wins), `POST /api/pois/stamp` gives POIs from before sync their origin and
clock. Migration `1764400000000-poi-sync` adds the columns and the table.

POIs are global, not owned by a region. They are stored in `$MAPS_DATA_DIR/offline-maps.db`
so deleting or re-downloading the region they sit in leaves them alone, and a
POI near a border shows up on every region that covers it.

### Storage

POIs go through [TypeORM](https://typeorm.io), so the engine is a configuration
choice rather than something baked into the queries. The default is a sqlite
file at `$MAPS_DATA_DIR/offline-maps.db`, which is what a self-hosted install
wants and which is persisted along with the archives.

To move to Postgres, set `MAPS_DATABASE_URL` in the root `.env` and restart
(`DATABASE_URL` inside the container) — nothing else
changes, and the migrations run themselves on boot:

```sh
DATABASE_URL=postgres://maps:secret@localhost:5432/maps npm start
```

Both drivers ship with the backend (`better-sqlite3`, `pg`). better-sqlite3
publishes N-API prebuilds, so there is still nothing to compile and the
container image keeps installing with `--ignore-scripts`.

Keeping that promise honest costs a little discipline:

- Entities and migrations are listed explicitly in `src/config/database.ts` —
  TypeORM's glob loading does not work under ESM.
- Column types are ones every dialect agrees on. `uuid` becomes a native uuid on
  Postgres and a `varchar` on sqlite; `@CreateDateColumn` becomes `timestamp`
  and `datetime`. The migration picks those few spellings off the connection at
  run time instead of hardcoding SQL.
- Primary keys are generated with `randomUUID()` in the service, not by a column
  default — Postgres would need `gen_random_uuid()` and sqlite has no equivalent.
- `synchronize` is off. Schema changes are migrations, which run on boot.

```sh
npm run -w @outpost/maps-backend migration:show      # what has been applied
npm run -w @outpost/maps-backend migration:run       # apply pending (also automatic on boot)
npm run -w @outpost/maps-backend migration:revert    # undo the last one
```

## Running

```sh
npm run dev:maps    # (repo root) backend on :8081, reloading
npm run dev:core    # (repo root) core, which proxies the browser to it
npm run dev:web     # (repo root) the web app with the Maps screen
```

Turborepo builds `@outpost/maps-shared` first and runs its `tsc --watch`
too. Backend dev runs `tsc --watch` next to `node --watch dist/main.js`, so a saved
`.ts` file restarts the server.

### In Outpost

The service `maps` in `compose.yml` in the repo root runs as container
`outpost-maps` (image `<OUTPOST_REGISTRY>/outpost-maps:sha-<commit>`) with host networking,
listening on `127.0.0.1:MAPS_PORT`; only core is reachable from the LAN.
The image builds only the backend. `./install.sh` builds the image and runs the first-run setup
(pmtiles binary, fonts, sprites); the same by hand:

```sh
podman compose run --rm --no-deps maps node backend/dist/cli/main.js setup
```

Start/stop it with the switch on the home page or
`./manage.sh start|stop maps`; follow its log with `./manage.sh logs maps`.

## Configuration

Set in the root `.env` (see the root README):

| Variable | Default | Description |
|---|---|---|
| `MAPS_DATA_DIR` | `./data/maps` | Regions, the POI db and the registry. Point at an SSD mount for large catalogs. |
| `MAPS_ASSETS_DIR` | `./data/maps-assets` | Vendored fonts and sprites (~100 MB). |
| `MAPS_PORT` | `8081` | Internal port (loopback only), called by core (API) and passed through at `/svc/maps/`. |
| `MAPS_ALLOWED_ORIGINS` | empty | Extra origins allowed to call `/api`. |
| `MAPS_DATABASE_URL` | empty | Empty uses sqlite in `MAPS_DATA_DIR`; a `postgres://` URL uses Postgres. |
| `MAPS_DB_LOGGING` | `false` | `true` logs every SQL statement. |

Re-running `./install.sh` re-asks both directories and moves existing
regions, POIs and assets to a new path (e.g. a newly mounted SSD).
`./uninstall.sh` keeps them unless you confirm deleting them.

## API

These are the backend's own routes on `MAPS_PORT`; the browser reaches them
through core (`/api/maps/...`, raw files under `/svc/maps/`).

| Route | Purpose |
|---|---|
| `GET /api/regions` | Registry of downloaded regions |
| `GET /api/styles/_all.json` | MapLibre style with **every** region as its own source. What the viewer loads. `?theme=…` (the viewer sends `dark` or `light`, following the UI theme) |
| `GET /api/styles/:region.json` | MapLibre style for one region. `?theme=light\|dark\|white\|grayscale\|black` |
| `GET /tiles/:region/:z/:x/:y.mvt` | Vector tile |
| `GET /pmtiles/:region.pmtiles` | Raw archive, with HTTP range support |
| `GET /fonts/:fontstack/:range.pbf` | Glyphs |
| `GET /sprites/*` | Sprite sheets |

Region management:

| Route | Purpose |
|---|---|
| `GET /api/status` | What first-run setup still has to do |
| `POST /api/setup` | Install the pmtiles binary, vendor fonts and sprites |
| `GET /api/places?q=` | Candidate boundaries for a place name |
| `POST /api/downloads` | Start a download; parks on an estimate |
| `POST /api/imports` | Import a finished region archive from a URL (an `import` job) |
| `POST /api/downloads/:id/confirm` | Accept the estimate, run the extract |
| `GET /api/downloads` | Unfinished downloads (paused, failed, interrupted) |
| `POST /api/downloads/:name/resume` | Go on with an unfinished download |
| `DELETE /api/downloads/:name` | Delete an unfinished download and what it fetched |
| `POST /api/jobs/:id/pause` | Pause a running download, keeping what it fetched |
| `GET /api/jobs`, `GET /api/jobs/:id` | Job state |
| `GET /api/jobs/:id/events` | Server-sent progress stream (core relays it to the browser on the `/maps` socket) |
| `DELETE /api/jobs/:id` | Cancel a job (a download deletes what it fetched), or decline an estimate |
| `DELETE /api/regions/:name` | Delete an archive and its registry entry |
| `GET /api/pois` | Points of interest; `?bbox=minLon,minLat,maxLon,maxLat` to limit |
| `POST /api/pois` | Create one from `{ name, emoji, lat, lon }` |
| `PATCH /api/pois/:id` | Update any subset of those fields |
| `DELETE /api/pois/:id` | Delete one |

Map data (`/tiles`, `/pmtiles`, `/fonts`, `/sprites`) is readable from any
origin so QGIS and the pmtiles CLI keep working. `/api` is not: it answers only
the origin that served the UI, and mutating requests are additionally
rejected when `Sec-Fetch-Site` says cross-site — otherwise any page you visit
could start a 50 GB download on your disk. Set `MAPS_ALLOWED_ORIGINS` (comma
separated) if you front it with something unusual.

Tiles are stored gzipped and stream through uncompressed-on-demand: clients that
send `Accept-Encoding: gzip` get the stored bytes untouched, others get them
decompressed.

The `/pmtiles/` route serves proper `206 Partial Content` responses, so the
archive can be opened directly by other tools over HTTP:

```sh
pmtiles show http://<pi>:8080/svc/maps/pmtiles/berlin.pmtiles
```

QGIS can add the same URL as a vector tile layer.

## Offline guarantees

Internet is needed exactly twice: the one-time setup, and each region download.
Everything the viewer loads afterwards — tiles, style, glyphs, sprites, the app
bundle and MapLibre's web worker — is served from the Pi.

To verify, disconnect from the network and reload the page. The map must render
fully. A CDN dependency sneaking into the style is the usual way this breaks.

## Attribution

Map data © [OpenStreetMap](https://openstreetmap.org/copyright) contributors,
tiles by [Protomaps](https://protomaps.com), styles from
[@protomaps/basemaps](https://github.com/protomaps/basemaps), fonts and sprites
from [protomaps/basemaps-assets](https://github.com/protomaps/basemaps-assets)
(fonts under the SIL Open Font License).
