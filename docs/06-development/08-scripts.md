# Scripts

The shell scripts in the project root install, start, update, manage and
uninstall Outpost. They run on a Raspberry Pi (Bash 5) and on a Mac
(Bash 3.2), so they follow a few strict conventions. What each script does
for the user is in [Everyday commands](../04-operations/01-everyday-commands.md).

## Files

| File | Role |
|---|---|
| `get.sh` | One-line install: git, clone to `~/outpost`, `exec install.sh` |
| `install.sh` | Choose modules and the data folder, write `.env`, get images, autostart, then `exec start.sh` |
| `start.sh` | Get the images, recreate the containers; core starts the modules (`--boot`: only start core) |
| `stop.sh` | Stop core, then every module (nothing removed, switches kept) |
| `update.sh` | Move to the newest release tag, then its `install.sh --yes` |
| `manage.sh` | Status, start/stop, logs, module commands |
| `uninstall.sh` | Remove containers and images; data only after confirmation |
| `lib/common.sh` | Log helpers, the `compose` wrapper, `.env` helpers, Podman checks |
| `lib/platform.sh` | Linux and macOS differences, Bash 3.2 stand-ins |
| `lib/ui.sh` | Prompts, menus and the progress spinner |
| `lib/storage.sh` | The data folder(s): `storage_configure`, `prompt_dir`, `resync_dir` |
| `lib/images.sh` | `get_images`: download this commit's images, build what is missing |
| `lib/autostart.sh` | `outpost.service`, the start at boot |
| `lib/storage.sh` | `prompt_dir` and `resync_dir` (relocatable data) |
| `lib/modules.sh` | Module registry from the manifests, hooks, `core_api` |
| `lib/install.sh`, `lib/update.sh`, `lib/migrate.sh` | Steps of `install.sh` and `update.sh`, old layout and old name (offline-pi) migration |
| `lib/modules/<name>.sh` | One module's hooks |

Put logic in `lib/*.sh` rather than growing the entry scripts.

## Header

Every script starts the same way:

```bash
#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"
ROOT_DIR="$SCRIPT_DIR"

source "$ROOT_DIR/lib/common.sh"
```

`lib/common.sh` loads `lib/platform.sh` and `lib/ui.sh` itself. Source the
other `lib/` files the script needs after it, and call `load_module_hooks`
to load every `lib/modules/*.sh`.

## Logging

```bash
log_info "Building images"     # [info] in blue
log_warn "SSD not mounted"     # [warn] in yellow
log_error "Run ./install.sh first."   # [error] in red, on stderr
log_ok "core is up"            # a green check mark
```

## Prompts: lib/ui.sh

Interactive input goes through `lib/ui.sh`. It draws on stderr, so prompts
work inside `$(...)`, and it needs no dependencies.

| Function | Use |
|---|---|
| `ui_input QUESTION DEFAULT [VALIDATOR]` | Text; Enter keeps the default. The validator is a function that prints why an answer is wrong and returns non-zero. |
| `ui_confirm QUESTION y\|n` | Yes or no; returns 0 for yes. |
| `ui_select QUESTION DEFAULT ITEM...` | One of a list; each item is `"value\|label\|hint"`. |
| `ui_secret QUESTION` | Hidden input, for a password. Fails with `--yes` (someone has to type it). |
| `ui_multiselect QUESTION ITEM...` | Several of a list; items are `"value\|label\|hint\|on"`. The answer is the chosen values, comma separated. |
| `ui_run MESSAGE COMMAND [ARGS...]` | Run a long step with a spinner and its latest output line; the full output goes to `UI_LOG`, the end of it is shown on failure. |
| `ui_banner`, `ui_step N TOTAL TITLE`, `ui_note TEXT` | Headings and dimmed explanations. |

The answer of `ui_input`, `ui_secret`, `ui_select` and `ui_multiselect` is left in the
global `UI_REPLY` (Bash 3.2 has no namerefs). Read it right after the call:

```bash
ui_input "Port for the web app" "$port" valid_port
set_env PORT "$UI_REPLY"
```

Environment switches, set by the scripts' flags:

| Variable | Effect |
|---|---|
| `UI_PLAIN=true` | Line-by-line `read` prompts instead of menus (also used without a terminal) |
| `UI_ASSUME_YES=true` | Never ask; every prompt takes its default (`--yes`) |
| `UI_VERBOSE=true` | `ui_run` streams the output instead of a spinner (`--verbose`) |
| `UI_LOG=FILE` | Where `ui_run` writes the output (`install.log`, `start.log`) |

`uninstall.sh` is the exception: it is self-contained, uses plain
`read -r -p` prompts and works without `.env` and without Podman.

## Portability: macOS Bash 3.2

macOS ships Bash 3.2 and BSD tools. Therefore:

- No `mapfile` or `readarray`: use `read_lines NAME COMMAND` from
  `lib/platform.sh`.
- No associative arrays (`declare -A`) and no namerefs: use plain functions
  or globals like `UI_REPLY`.
- No `sed -i` (GNU and BSD differ): `set_env` uses `awk` and a temp file.
- No GNU-only flags of `stat`, `df` or `sed`: use the helpers
  (`file_group`, `free_space`) or flags both versions know.
- Test `is_macos` for what differs: Podman runs in a Podman machine, USB
  devices can't be passed through, and `start.sh` forwards `PORT` into the
  VM.

## Compose

Every compose call goes through `compose` in `lib/common.sh`:

```bash
compose up -d --no-start --force-recreate maps
```

It adds `-p outpost -f compose.yml --env-file .env`, plus
`compose.macos.yml` on a Mac. It prefers `podman compose` and falls back to
`podman-compose` (always `podman-compose` on macOS). Never call `docker`,
`docker-compose` or `podman-compose` directly.

## .env

- Only `install.sh` writes `.env`, with `set_env KEY VALUE` (replaces or
  appends; any character is fine in the value). `start.sh` and `manage.sh`
  only read it (`get_env KEY`, `load_env`). `update.sh` never writes it.
- `start.sh` requires `.env` and never prompts:
  `log_error "Run ./install.sh first."`.
- A new setting goes into `.env.example` and gets a default in
  `compose.yml`, so existing installs work without it.

## Hooks

Module hooks live in `lib/modules/<name>.sh`, named `<name>_<hook>` with
dashes turned into underscores. `run_hook` calls them and returns 127 when a
module has none.

| Hook | Called by |
|---|---|
| `<name>_configure` | `install.sh`, every run while installed, after the data folders are set |
| `<name>_post_build` | `install.sh`, once the images are there |
| `<name>_post_start` | `install.sh`, last, after `start.sh`: what may cut the connection (Network: switching the hotspot) |
| `<name>_manage` / `<name>_usage` | `./manage.sh <name> <cmd>`; return 2 for an unknown command |

A configure hook does not ask for data directories: `storage_configure`
has already set every `*_DIR` in the manifest's `dirs` (inside the data
folder, or one by one with `--advanced`). It asks only what the module
cannot run without, and anything optional only with `--advanced`:

```bash
radio_configure() {
  mkdir -p "$(get_env RADIO_DATA_DIR)/recordings"
  if [[ "${INSTALL_ADVANCED:-}" == true ]]; then
    ui_input "Radio: PIN for recording (empty = none)" "$(get_env RADIO_PIN)"
    set_env RADIO_PIN "$UI_REPLY"
  fi
}
```

## Safety rules

- `install.sh` is idempotent: safe to re-run, the current answers are the
  defaults. Keep its questions few: a default and `--advanced` beat a
  prompt.
- Destructive commands confirm first and never silently delete data.
- `uninstall.sh` keeps every `*_DIR` unless each is confirmed (or
  `--purge`), and never deletes `/`, `$HOME`, mount roots or anything
  containing the checkout.
- Module start and stop go through core (`core_api`), so the web app's
  state stays right. `core_api` sends the local admin token from
  `CORE_DATA_DIR/cli.token` (written by core at every start) as
  `Authorization: Bearer`, so the scripts need no login; a password in a
  request body goes through stdin, never on the command line.
- `./manage.sh users` and `users reset-password NAME` manage accounts
  through the same API (`ui_secret` for the password).
- `./manage.sh backup [--files] [DEST]` (`lib/backup.sh`) asks core for a
  backup (`POST /api/system/backup`), waits for it and copies the file core
  wrote in `CORE_DATA_DIR/backup/`. `./manage.sh restore FILE` needs no
  API: it stops Outpost, puts the zip at `CORE_DATA_DIR/restore/pending.zip`
  and starts it again; core applies it at its start
  (`applyPendingRestore`, before any store loads) and writes
  `restore/result.json`, which the script reports.
- Every installer has an uninstaller that reverses it, also for host
  utilities like `host/hotspot-pi`.
