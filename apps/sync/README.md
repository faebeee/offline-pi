# Sync (core screen)

Shares board posts, supplies, files, map regions and library books
between two outposts: paired devices over the network, or bundles on a
USB drive. A screen of core, no container: the API is core's domain
`sync` (`apps/core/src/domains/sync/`), the screen
`apps/web/src/routes/sync.tsx` + `apps/web/src/features/sync/`. Admins
only (`"admin": true`). User guide: `docs/03-modules/15-sync.md`.

## Data

All in `CORE_DATA_DIR`:

| File | What |
|---|---|
| `instance.json` | This device's id and display name |
| `sync/peers.json` | Paired devices: address, pairing secret, sharing profile, last sync (mode 600) |
| `sync/peers/<id>.json` | Per device: board cursor, files received (path -> sha256) |
| `sync/files-index.json` | SHA-256 of every shared file, by path, size and mtime |
| `sync/supplies/<id>.json` | The other devices' stock (Supplies shows it read only) |

Bundles are written to the Files folder: `Sync/outpost-sync-<name>-<time>/`.

## Settings

| Variable | Default | Description |
|---|---|---|
| `SYNC_TOMBSTONE_DAYS` | `180` | How long a deleted board post or place is remembered, so a sync doesn't bring it back. |
| `SYNC_AUTO_MINUTES` | `15` | Automatic sync: how often devices that stay in reach sync again. |
| `SYNC_DISCOVERY` | `true` | Announce this outpost over multicast DNS and list the others (`false`: neither). |

## How it works

- **Pull only.** Every byte is fetched by the device that receives it, so
  each side enforces its own settings: the sender serves only what its
  profile marks "send" (`SenderService`), the receiver takes only what it
  marks "receive". "Sync now" pulls, then asks the other side to pull
  (`POST /api/sync/peer/pull-request`); the other side only does when it
  has automatic sync on for this device.
- **Never by itself, unless asked.** Per paired device `auto` (off by
  default, `PUT /api/sync/peers/:id/auto`). `AutoSyncService` looks for
  auto devices every minute (signed `hello`); a signed `hello` from a
  device counts as seeing it and tells its current address (`?port=`).
  Seen after more than 5 minutes (or for the first time since start): sync;
  while in reach, again every `SYNC_AUTO_MINUTES`.
- **Discovery** (`DiscoveryService`, `discovery.ts`; `platform/mdns/`):
  DNS-SD over multicast DNS without a library: core binds UDP 5353 with
  `SO_REUSEADDR` next to avahi, joins 224.0.0.251 on every interface people
  use (re-checked every 30 s) and announces `_outpost._tcp` as
  `<name> (<id8>)` on host `outpost-<id8>.local` (unique by id: no probing
  or renaming needed), TXT `id`, `name`, `v`. It answers queries, asks
  every minute and keeps what it hears in a bounded cache
  (`Browser`: TTLs, goodbyes, only private IPv4 addresses, listed while
  heard within 5 minutes). `GET /api/sync/nearby` lists them for pairing;
  `PeerView.nearby` marks paired devices heard now. Announcements prove
  nothing: when a paired device is announced elsewhere than its stored
  address, the address is followed only after `GET
  /api/sync/peer/proof?challenge=` there returns HMAC(secret, challenge,
  the address it answered on) (`peerProof`): a stranger can't make it, and
  one passing the request on to the real device gets the real device's
  address signed, not its own. The proof route never notes the caller's
  address (unlike hello), so a stranger can't use it to move this device's
  entry on the other side either. Port 5353 not usable: discovery is off
  (`status: failed`), everything else works.
- **Pairing** (`PairingService`): X25519 key exchange, both sides prove
  knowledge of the 8-character code with an HMAC; the secret is derived
  with HKDF (salt: the code). The code never travels.
- **Peer API** (`/api/sync/peer/*`, `PeerController`): no session;
  `authMiddleware` lets it through (`isPeerPath`) and every route checks
  the caller itself: HMAC-signed requests (`PeerGuard`, time window around
  the clock offset learned at pairing, nonce cache), signed links for the
  maps and knowledge containers (`/blob/<kind>/<name>?peer&exp&sig`), and
  loopback plus a one-time token for bundle files (`/staged/<token>`).
  Excluded from the OpenAPI document.
- **Board**: posts carry a uid, origin, HLC (`platform/instance/hlc.ts`)
  and a local `seq`; deletions leave tombstones. Pages of changes since the
  peer's cursor, merged per post (later HLC wins), `pinned` local.
- **Missions**: like notes, per mission (`MissionsStore`).
- **Notes**: only notes with their own `sync` flag on (`NotesStore`), same
  merge as the board; a note with the flag off is left alone both ways.
- **Files**: SHA-256 per file; a local file still equal to what was last
  received from that peer is updated, anything else becomes a conflict copy.
- **Places on the map** (POIs, in the maps container's database) travel
  with the maps dataset: core stamps every POI change it makes (origin,
  HLC), the container keeps a `seq` and tombstones
  (`GET /api/pois/changes`, `POST /api/pois/apply`, `POST /api/pois/stamp`
  for POIs from before sync). With chosen regions only POIs inside their
  bounding boxes are sent; tombstones always go.
- **Maps / library**: the receiving container downloads the file
  (`POST /api/imports` on maps, `knowledge fetch-bg` on knowledge), core
  follows the job. Core only reads their folders (`/hostfs`).
- **Bundles**: `manifest.json` (offered datasets, file list with hashes,
  regions, books, record hashes), `records/`, `files/`, `blobs/`, and
  `signature` (HMAC of the manifest with the pairing secret) when made for
  a paired device.

## Development

`npm test` in `apps/core` runs the clock and board merge tests
(`node:test`). Two cores side by side on one machine work for trying it:
different `DATA_DIR`, `FILES_DIR` and `PORT`, e.g.

```sh
DATA_DIR=/tmp/a FILES_DIR=/tmp/a/files PORT=18090 node apps/core/dist/main.js
DATA_DIR=/tmp/b FILES_DIR=/tmp/b/files PORT=18091 node apps/core/dist/main.js
```

and the local admin token in `<DATA_DIR>/cli.token` as
`Authorization: Bearer` from loopback.
