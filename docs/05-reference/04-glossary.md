# Glossary

Terms used across these docs and in the project, in alphabetical order.

| Term | Meaning |
|---|---|
| **Account** | A user name and password that can log in to Outpost, with a role: admin or user. Kept in `CORE_DATA_DIR/users.json`, managed on the Users screen. |
| **Admin** | The role of an account that may also do the control actions: start and stop modules, block devices, delete shared files, Board posts and supplies, pin posts, and manage accounts. The first account is always an admin. |
| **api-client** | `@outpost/api-client` (`packages/api-client`): the web app's typed client, generated from core's OpenAPI document with `npm run api:gen`. |
| **Compose project** | The set of containers defined in `compose.yml`, always named `outpost`. Run through Podman Compose (`podman compose` or `podman-compose`). |
| **Core** | The part of Outpost that always runs (`apps/core`, NestJS). The only service the network reaches: it serves the web app, the API, live updates and the passthrough, and starts and stops the modules. |
| **Domain** | One feature of core's API, a folder in `apps/core/src/domains/<name>/` with its routes under `/api/<name>/`. Usually one per module. |
| **dependsOn** | A manifest field: installed modules started together with this one (for example a module that needs another one to work). |
| **Installed** | A module listed in `MODULES` in `.env`. It is built and has a container. Chosen with `./install.sh`. |
| **kiwix** | The open-source reader for ZIM files. The Library module runs `kiwix-serve`, which serves the books and their search. |
| **Lingering** | A systemd setting (`loginctl enable-linger`) that starts a user's services at boot without a login. Keeps Outpost running after you log out. |
| **Manifest** | A module's `apps/<name>/module.json`: id, label, path, port variable, health check, data directories, requirements. Core and the scripts read it. |
| **Module** | One feature of Outpost you choose at install (Maps, Library, Network), served by core with its data in its own folder; or a screen that is always there (System, Logs, Info). |
| **Module gate** | The part of a screen that shows "not installed", "not configured" or "not running, START" instead of the screen while its module is not running. |
| **Outpost design system** | The design system of the web app: tokens, fonts, icons, components, motion and illustrations in `packages/ui`, specified in `DESIGN.md`. |
| **Passthrough** | Core's streaming forwarder from `/svc/<module>/` to a module's process (the Library's `kiwix-serve`), for raw files the API doesn't wrap: kiwix articles. Map tiles and `.pmtiles` ranges under `/svc/maps/` are answered by core itself. |
| **PMTiles** | A single-file archive of map tiles that is read with HTTP range requests. Each map region is one `.pmtiles` file. |
| **Podman** | The container engine Outpost uses, rootless (as your user, not root). Never Docker. |
| **Podman machine** | On macOS, the small Linux VM in which Podman runs the containers (`podman machine start`). |
| **podman.socket** | The user's Podman API socket. Core reads its own container's state through it (System screen, Diagnostics). |
| **outpost.service** | The systemd user unit `install.sh` sets up so Outpost starts when the host boots (`./manage.sh autostart on\|off`). |
| **podman-restart.service** | A Podman systemd user service that starts the containers with `restart: always` after a reboot. Outpost doesn't use it; it has `outpost.service`. |
| **POI** | Point of interest: a place saved on the Maps screen, kept in the maps database. |
| **Reconcile** | What core does when it starts: bring every installed module into its desired state (started when switched on and configured, stopped when switched off). |
| **Region** | A map area downloaded on the Maps screen (a country or a smaller area), stored as one `.pmtiles` file in `MAPS_DATA_DIR`. |
| **requires** | A manifest field: settings that must be set before a module may start (for example a hypothetical `radio` module that requires `RADIO_DEVICE`). |
| **Role** | `admin` or `user`, set per account on the Users screen. |
| **Running** | A module whose container is up. |
| **Session** | A login in one browser: a random token in the httpOnly cookie `outpost_session`, valid 30 days. Only its hash is stored (`CORE_DATA_DIR/sessions.json`). Logging out, a new password or deleting the account ends it. |
| **Status strip** | The thin line at the top of every screen: the same everywhere: the link LED to core (`CORE · LIVE`), the Pi's vitals (temperature, voltage, CPU, memory, disk) and the UTC clock. |
| **Switched on / off** | Whether an installed module should run. Chosen on the home page, stored in `CORE_DATA_DIR/modules.json`, kept across reboots. |
| **Turborepo** | The build tool that runs `build`, `typecheck` and `dev` across the npm workspaces in the right order. |
| **User** | The role of an account that can use every screen but not the control actions. Also: anyone with an account. |
| **Workspace** | One npm package of the monorepo (`@outpost/<name>`), in `apps/` or `packages/`. |
| **ZIM** | The file format of offline Wikipedia and other books. One file per book, read by kiwix. Stored in `KNOWLEDGE_CONTENT_DIR`. |

## Installed, switched on, running

Three states that are easy to mix up:

1. **Installed**: chosen in `./install.sh`, listed in `MODULES`. Only
   installed modules have a container.
2. **Switched on**: chosen on the home page. Core keeps it running and
   starts it again after a reboot. Files, Board, Supplies, Notes, Missions
   and the system screens are part of core and always on.
3. **Running**: the container is up right now. A switched-on module may be
   briefly not running while it starts, after a crash, or when it is not
   configured (`requires`).

See [How it works](../01-overview/01-how-it-works.md) for the whole picture.
