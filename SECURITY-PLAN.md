# Security and code quality plan

Result of a read-only audit (2026-11-30) of core, sync, the feature domains,
the containers, the scripts and CI. Work through it phase by phase, one
commit per item where it makes sense, each with its changelog line under
`## Unreleased` (`docs/07-changelog.md`). Tick an item off here when it is
merged, and note anything learned on the way.

Line numbers are from the audit and may have moved.

## Already solid (keep it that way)

- 256-bit session tokens stored as SHA-256, scrypt passwords, constant-time
  comparisons (CLI token, setup code), the setup race re-checked after the
  `await`, sessions ended on password change and account delete.
- `rulePath()` normalisation, case-sensitive routing, `trust proxy` off.
- `ValidationPipe` whitelists, 1 MB JSON limit.
- Files: `..`, NUL and symlinks blocked; HTML/SVG served sandboxed or as
  attachment.
- Tiptap and Markdown output sanitised (http(s)/mailto links only), map
  popups use `textContent`.
- Assistant write tools only create proposals, run as the confirming user.
- Sync: HMAC over method, URL, timestamp and nonce; `peers.json` mode 600.
- Root host helpers check their input with strict patterns, refuse symlinks.

## Phase 0: quick fixes

- [x] **Passthrough upgrade lets any method through.**
  `apps/core/src/platform/passthrough/passthrough.ts` (`attachUpgrade`):
  any request with an `Upgrade` header is piped raw to the container, so
  `POST /svc/network/...` skips core's API and `assertControl`. Only allow
  `GET` with `Upgrade: websocket`; send `websocket` upstream.
- [x] **Maps and Library without CSRF/admin checks.**
  `apps/core/src/domains/maps/api/maps.controller.ts`,
  `apps/core/src/domains/library/api/library.controller.ts` (`sync`,
  `selection`). A user can `PUT /api/library/selection {"keys":[]}` (prunes
  every ZIM) or delete every map region. `assertCsrf` on every mutation;
  `assertControl` on region delete, `force` downloads, setup, library
  selection and sync.
- [x] **Map imports follow redirects (SSRF).**
  `apps/maps/backend/src/imports/import.service.ts` `fetch(url)`: a paired
  peer answers the blob URL with a 302 to `127.0.0.1:<module port>`. Use
  `redirect: 'error'` (check the knowledge/aria2 download too).
- [x] **Hotspot ships with a known password.**
  `host/hotspot-pi/hotspot-fallback.env.example` (`hotspotpassword`),
  `install-hotspot-fallback.sh`. Generate a random key at install, refuse the
  template value and anything under 8 characters (WPA2 minimum).
- [x] **Remote HLC far in the future freezes records.**
  `apps/core/src/platform/instance/hlc.ts` accepts any 13-digit time;
  board/notes/missions stores and `apps/maps/backend/src/pois/pois.service.ts`
  keep the remote HLC. Refuse remote records whose HLC is more than one day
  ahead of the wall clock.
- [x] **Sync paging loops trust `more`.**
  `apps/core/src/domains/sync/application/run.service.ts` (8 loops): a peer
  answering `more: true` forever keeps the run busy and Cancel does nothing.
  Require `next > since`, cap pages, check `cancelled` in every loop.

### Phase 0 notes (done 2026-11-30, committed)

- Library: a selection that drops a selected or installed book needs an
  admin; adding needs the CSRF header only. The web app locks the
  checkboxes of kept books for users.
- Maps: region delete and `force` downloads are admin only (the delete
  button is disabled for users). Discard, cancel and pause of unfinished
  downloads stay open to every account (CSRF only): a user can cancel an
  admin's running download. Revisit with Phase 1 ownership.
- Remote HLCs: refused when more than 30 days ahead (`MAX_REMOTE_AHEAD_MS`
  in `platform/instance/hlc.ts`, mirrored in the maps POI service), not one
  day: a Pi without a real-time clock can be days behind a correct peer.
- Still open: the knowledge container's `fetch-bg` (aria2c) follows
  redirects and aria2c has no switch to stop that. Options: let core fetch
  and check the first response, or a proxy. The saved sync cursor
  (`state.*Cursor = c.next`) is not validated yet.
- Existing hotspot installs keep `/usr/local/bin/hotspot-fallback.sh` until
  the installer is re-run, so the refusal of the example password only
  applies after that.

## Phase 1: ownership (authorization)

Write one rule into AGENTS.md: only the creator or an admin may edit,
delete, move or share an item. Then apply it:

- [x] **Notes** `apps/core/src/domains/notes/infrastructure/notes.store.ts`:
  - moving (`parentId`) someone else's note, then deleting your own parent,
    deletes theirs (`remove()` checks only the root of the subtree);
  - anyone can set `sync: true` on someone else's private note (shares it
    with peers).
  Re-parent and `sync` only for the owner or an admin; delete only if the
  caller owns every note in the subtree (or is admin).
- [x] **Missions** `missions.store.ts`: same `sync` rule.
- [x] **Board** `board.store.ts` `update()`, `board.controller.ts`: anyone
  edits any post and sets a free-text `author`. Add `createdBy` from the
  session, edits by the creator or an admin, `author` from the account.
- [x] **Files** `files.controller.ts` `PUT raw/...?overwrite=true` needs
  only CSRF, but works as a delete (delete is admin-only). Admin only, or
  the uploader only.

- [x] The rule in AGENTS.md ("Accounts and login", **Ownership**).

### Phase 1 notes (done 2026-11-30, committed)

- The rule as applied: deleting, replacing and switching sharing are for
  the creator or an admin; editing content stays as open as each feature
  intends. Notes and missions stay collaborative (anyone edits the text);
  board posts are edited by whoever posted them (or an admin); anyone may
  still mark a post done.
- Notes: moving stays open (organising the tree); instead a delete needs
  ownership of every note in the subtree, which closes the
  move-then-delete hole. `canDelete` reflects that, `canShare` is new.
- Board: `createdBy` is stored from the session and not synced. Posts from
  before this change and from peers have none: admin only. The typed
  `author` stays (a check-in can be about someone else); the card also
  shows the account when it differs. Delete is now creator or admin
  (before: admin only).
- Files has no uploader record, so overwrite is admin only (not "uploader
  only").
- Still open: maps discard/cancel/pause of unfinished downloads stay open
  to every account (the maps container records no owner for jobs).
- Tests: board, notes and missions specs cover the new rules.

## Phase 2: safe by default (structural)

- [x] **Global guard**: CSRF on every non-GET unless `@Public()`, an
  `@AdminOnly()` decorator, instead of a manual `assertCsrf`/`assertControl`
  in every method. One source for the login rules now copied three times
  (`authMiddleware`, the `attachUpgrade` callback, `AuthIoAdapter`).
- [x] **CSP**: a strict policy for the SPA (`default-src 'self'`, no inline
  script); `Content-Security-Policy: sandbox allow-scripts allow-popups
  allow-forms` on `/svc/*` so kiwix pages (a crafted ZIM, possibly pushed by
  a peer) don't run on core's origin with the admin's cookie
  (`apps/web/src/features/library/Reader.tsx` reads `contentWindow.location`;
  needs another way).
- [x] **Passthrough headers**: strip upstream `Set-Cookie`, replace (not
  append) `X-Forwarded-For`.
- [x] **Socket.IO `/` namespace** gets no auth (`auth-io.adapter.ts`); add
  `server.use(...)` on the main namespace.
- [x] `securityHeaders` matches the raw `req.path`, use `rulePath()`.
- [x] `GET /api/modules` `controlError` and `/api/docs` only for admins.
- [x] **Tests** for `auth.middleware` (`rulePath`, `adminOnlyPath`,
  `isPeerPath`), passthrough, `AuthService.resolve`, `SessionsStore`, the
  login brake.

### Phase 2 notes (done 2026-11-30, committed)

- `SecurityGuard` (global, `platform/http/security.guard.ts`): CSRF on
  every non-GET unless `@NoCsrf()` (only `PeerController`), `@AdminOnly()`.
  The existing `assertCsrf`/`assertControl` calls were kept (they run after
  the guard, harmless); migrating them to `@AdminOnly()` is cleanup, not
  security. Logout now needs the header too (the web app sends it).
- One login rule, `access()` in `auth.middleware.ts`, for HTTP, the
  passthrough upgrades and Socket.IO (namespace `/<id>` as `/api/<id>`;
  `/` now checked via `server.use`).
- CSP: the SPA's in `web.ts` (inline theme boot by hash, computed at
  start). Checked in headless Chrome on every screen: no violations.
  Not checked: a live map with tiles (maps container not reachable from
  the dev core); maplibre's worker is a file (`worker-src 'self' blob:`).
- kiwix: `sandbox` would break the viewer (it needs core's origin and the
  SameSite=Strict cookie, and drives the content frame), so book pages get
  `script-src 'none'` via an allowlist of kiwix's own pages
  (`KIWIX_PAGES`: welcome, viewer, nojs, search; plain spellings only).
  `KNOWLEDGE_BOOK_SCRIPTS=true` turns it off. Not checked against a real
  book (none installed on the dev machine): try a Wikipedia ZIM and the
  in-book search on the Pi.
- The login brake moved to `platform/auth/login-brake.ts` (same behaviour)
  to be testable.
- New specs: `auth.middleware`, `auth.service` (sessions, CLI token),
  `login-brake`, `security.guard`, passthrough (`svcCsp`, cookies, XFF),
  `web` (CSP).

## Phase 3: limit the damage if core is compromised

Core runs as the host user (rootless root), mounts host `/` at `/hostfs`
(ro), `pid: host`, `keep-groups`, and reaches `podman.socket`. A core RCE
can read `~/.ssh` and start a container mounting `$HOME`; with Raspberry Pi
OS's NOPASSWD sudo that is root. (Check `/etc/sudoers.d/010_pi-nopasswd` on
the Pi.)

- [ ] Bind only what core reads (`/sys`, `/etc/os-release`, `/etc/hostname`,
  `/etc/fstab`, podman's state DB and socket dir, the `*_DIR`s) instead of
  `/`.
- [ ] A socket proxy that only allows start, stop, logs, inspect and exec on
  `outpost-*` containers.
- [ ] `cap_drop: [ALL]`, `security_opt: [no-new-privileges]`, `read_only:
  true` (+ tmpfs), non-root user where possible, for core and the modules.
- [ ] Modules on 127.0.0.1 accept any local process (incl. DNS rebinding
  from a browser on the Pi): shared secret header from core plus a `Host`
  allow-list.
- [ ] Docs: recommend removing NOPASSWD sudo.

## Phase 4: resource limits and durability

- [x] **Files uploads** (`shared-folder.ts`): count free space while
  streaming (chunked uploads skip the check), reserve bytes of uploads in
  flight, limit concurrent uploads per user.
- [x] **Notes/missions**: a total byte budget per store (5000 x 200 KB of
  notes breaks `JSON.stringify`).
- [x] **Sync limits**: byte-limited reader for peer answers
  (`peer.client.ts`), caps on items per page, tombstones and POIs, clamp
  `deletedAt` to now, `REPEAT_MS` for peer `pull-request`
  (`auto-sync.service.ts`), upper bound on blob link `exp`
  (`peer-guard.service.ts`).
- [x] **`JsonFile`** (`platform/storage/json-file.ts`): fsync file and
  directory around the rename, unique tmp name; fail loudly instead of
  falling back when `users.json` exists but can't be parsed (else a power
  cut reopens first-run setup).

### Phase 4 notes (done 2026-12-01, not committed yet)

- `JsonFile` (`platform/storage/json-file.ts`): options `{ mode, critical }`;
  save writes `<name>.<random>.tmp`, fsyncs, renames, fsyncs the folder. A
  broken file is renamed `<name>.broken-<time>` (the next save can't
  destroy it); `critical` (users.json, instance.json, sync/peers.json)
  throws at init instead, so core stops with a message. Troubleshooting
  page has the way out.
- Files (`shared-folder.ts`): `inFlight` map of uploads with the bytes
  still to come; `checkRoom` subtracts the others' pending bytes; a chunked
  upload rechecks every 32 MB; `MAX_UPLOADS_PER_USER` 3, `MAX_UPLOADS` 8
  (429). The web app uploads one at a time, so no UI change.
- Notes/missions: `ByteBudget` (`platform/storage/byte-budget.ts`),
  `NOTES_MAX_MB`/`MISSIONS_MAX_MB` (32). Growth past it 409, shrinking
  always allowed; `applyRemote` skips what doesn't fit.
- Sync:
  - `PeerClient`: `readLimited` (48 MB, also the declared length), idle
    timeout of 60 s per chunk instead of a total timeout. That also fixes
    the "Files transfer over 60 s aborted" bug from Code quality.
  - `checkPage` in `sources.ts`: arrays checked, 1000 entries per peer
    page, 50000 per bundle record, bundle record files up to 128 MB.
  - `pruneTombstones` (age plus `MAX_TOMBSTONES` 20000, newest kept) and
    `remoteDeletedAt` (clamped to now) in board, notes, missions; maps POIs
    the same (`MAX_POI_TOMBSTONES`), plus `MAX_POIS` 20000 and at most
    50000 entries per `apply`.
  - `applyRemote` in board/notes/missions works on `Map`s by id and writes
    the arrays back at the end (was `find`/`filter` per item, quadratic on
    a big bundle).
  - Pull-request: `PULL_GAP_MS` 2 min per peer (not `REPEAT_MS`: that would
    refuse the legitimate fetch-back after an automatic sync).
  - Blob links: `exp` at most `BLOB_LINK_MS` + 1 h + the peer's known
    clock offset ahead.
- Tests: json-file, record-merge (incl. ByteBudget), shared-folder,
  peer.client, notes budget. 56 pass.
- Not tested on a Pi: a real sync with a large file (idle timeout path)
  and a bundle import.

## Phase 5: supply chain and CI

- [x] Signed release tags, `git verify-tag` in `update.sh` against a pinned
  key.
- [x] Images signed (cosign) and pulled by digest (CI writes the digests at
  the tag).
- [x] `get.sh` served from the release tag with a checksum.
- [x] `images.yml`: actions pinned by SHA, `packages: write` only on the jobs
  that push, base images and build downloads pinned (vcgencmd from
  `raspberrypi/utils` master, pmtiles without checksum).
- [x] A CI workflow: `npm run typecheck`, `npm test` (core), `shellcheck`,
  `/bin/bash -n` on every script.
- [x] `producer | grep -q` under pipefail: `lib/update.sh:103`,
  `host/hotspot-pi/hotspot-fallback.sh`, `uninstall-hotspot-fallback.sh`.
- [x] `load_env` sources unquoted `.env` values (`lib/common.sh`): read with
  `get_env` or quote on write.
- [x] `uninstall.sh`: refuse mount roots (`findmnt`), shallow paths, `/media/*`
  roots; ideally require a marker file written by outpost.
- [x] Root `hotspot-fallback.sh` sources `/etc/hotspot-fallback.env`; parse
  keys instead.

### Phase 5 notes (done 2026-12-01, not committed yet)

- **Signed tags**: SSH signing (`git tag -s`), keys in
  `.github/release-signers` (allowed-signers format). `verify_release` in
  `lib/update.sh` runs before the merge, against the *installed* version's
  file (trust on first use: a release can only add keys for the next).
  Soft while the file lists no key (warns; `OUTPOST_REQUIRE_SIGNED=true`
  hardens). **Maintainer action:** add your key to the file and commit it,
  then sign from the following release on. `get.sh`'s fresh clone can't
  check (it has no earlier trust anchor).
- **Images**: keyless cosign in `images.yml` (job `manifest`,
  `id-token: write`), signing the manifest list digest
  (`podman manifest push --digestfile`). On the Pi, `pull_image` in
  `lib/images.sh`: `cosign verify` (identity: this repo's `images.yml` on
  main or `v*` tags), then `podman pull repo@digest` and tag. Optional
  (cosign is not installed by `install.sh`; `OUTPOST_VERIFY_IMAGES`). "CI
  writes digests at the tag" dropped: the signed digest serves the same
  purpose without a commit after the tag. Unverified in CI until the next
  push to main runs.
- **get.sh**: the release job attaches `get.sh` and `get.sh.sha256`;
  docs show the check. The one-line `curl | bash` from main stays.
- **images.yml**: `permissions: {}` at the top, per job; actions pinned by
  SHA (checkout v4.4.0, cosign-installer v4.1.4), `persist-credentials:
  false`. Base images pinned by digest (node:22-slim, debian:bookworm-slim,
  python:3.13-slim-bookworm, kiwix-serve:3.8.2); vcgencmd at a fixed
  raspberrypi/utils commit (fetched by SHA); pmtiles archives checked by
  SHA-256 (matches GitHub's asset digests). Both stages built locally.
  Dependabot keeps actions and base images current. `actionlint` clean.
- **ci.yml**: typecheck, `npm test`, `bash -n`, `shellcheck -x -S warning`
  (settings in `.shellcheckrc`: SC2034 off, shared globals in lib/). All
  scripts were made shellcheck-clean.
- **Scripts**: pipefail pipelines captured first (`lib/update.sh`,
  `hotspot-fallback.sh` via `has_connection`, `uninstall-hotspot-fallback.sh`,
  `outpost-network-hotspot.sh`'s `awk ... exit`). `load_env` parses
  instead of sourcing (shell-critical keys skipped). `uninstall.sh`
  `safe_data_path` (system folders, top level, `df` mount roots, drive
  folders under /media, /run/media, /mnt, /Volumes). `hotspot-fallback.sh`
  `read_config` with an allow-list. Tested with /bin/bash 3.2. Marker file
  for data folders not done (existing installs have none).
- Not tested: the workflows themselves (they run on the next push), and
  the scripts on a Pi.

## Later

- [x] (done 2026-12-01: HTTPS on the same port, core's own CA with name constraints, Connect screen) Optional TLS (self-signed at install); today passwords and cookies
  cross the hotspot in clear text. At least document it.
- [ ] Login brake per user name plus a global ceiling (per IP only today;
  on macOS every client shares one IP).
- [ ] Pairing: longer code or a PAKE (the ~40-bit code can be cracked
  offline by someone on the path); re-pairing an existing id resets its
  profile; per-IP pairing brake, wrong proofs don't close the code.
- [ ] Sync: reject remote `origin === this instance` for records not ours;
  ignore remote `parentId` pointing at a private note, break cycles; nonce
  cache survives restarts; unsigned bundles claiming a paired id refused.
- [ ] USB drives mounted `nosuid,nodev` (`host/usb-storage/usb-storage.sh`).
- [ ] Wi-Fi passwords to `nmcli` without the command line.
- [ ] Root guards: refuse a symlinked or foreign-owned `DATA_DIR`
  (`host/network-guard/*.sh`).
- [ ] Maps tiles: validate `region` with `NAME_PATTERN`
  (`apps/maps/backend/src/regions/tiles.controller.ts`).
- [ ] `CreateDownloadRequest.placeId`/`name` `MaxLength`.

## Code quality alongside

- [x] **Bug** (fixed in phase 4): `peer.client.ts` `AbortSignal.timeout(60_000)` covers the
  whole body, so any Files transfer over 60 s is aborted. Idle timeout
  instead.
- [ ] `run.service.ts` (850 lines): one generic `pullRecords()` for the six
  paging loops; split plan, execute, export.
- [ ] One `applyRemote` merge loop in `platform/sync/record-merge.ts`
  (board, notes, missions, POIs validate differently today).
- [ ] `equalHex` (`pairing.service.ts`) duplicates `safeEqualHex`
  (`peer-auth.ts`); `canonical()`'s body hash is documented but unused.
- [ ] `safeJoin`/name validation in one place for maps paths
  (`tiles.controller`, `archive.service`).
- [ ] `Content-Disposition` in `files.controller.ts`: RFC 5987 encoding plus
  an ASCII `filename=` fallback.
- [ ] `NotesStore.subtree()`/`depth()` are O(n²).
