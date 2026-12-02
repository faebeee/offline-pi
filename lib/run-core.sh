#!/usr/bin/env bash
# lib/run-core.sh - runs core without a container (process mode,
# OUTPOST_RUNTIME=processes): the settings of .env in the environment, the
# paths compose would give it in the container, .runtime's Node and tools.
# Started by outpost.service (systemd user unit) or in the background by
# ./start.sh (lib/runtime.sh); not meant to be run by hand, but harmless
# (./stop.sh first: it would find the port taken).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT_DIR"

# shellcheck source=lib/common.sh
source "$ROOT_DIR/lib/common.sh"
# shellcheck source=lib/modules.sh
source "$ROOT_DIR/lib/modules.sh"
# shellcheck source=lib/autostart.sh
source "$ROOT_DIR/lib/autostart.sh"
# shellcheck source=lib/runtime.sh
source "$ROOT_DIR/lib/runtime.sh"

if [[ ! -f "$ENV_FILE" ]]; then
  log_error "No .env: run ./install.sh first."
  exit 1
fi
NODE="$(runtime_node)"
if [[ ! -x "$NODE" || ! -f "$ROOT_DIR/apps/core/dist/main.js" ]]; then
  log_error "Outpost is not built for process mode: run ./start.sh (or ./install.sh --processes)."
  exit 1
fi

# every setting, as compose's env_file gives it to the container
load_env export

# every *_DIR absolute: core runs from apps/core, a relative path in .env
# means the checkout
while IFS= read -r var; do
  [[ -n "${!var:-}" ]] || continue
  export "$var=$(runtime_abs "${!var}")"
done < <(sed -n 's/^\([A-Z][A-Z0-9_]*_DIR\)=.*/\1/p' "$ENV_FILE" | sort -u)

# what compose sets in the container (compose.yml, service core)
export OUTPOST_RUNTIME=processes
export NODE_ENV=production
export PORT="${PORT:-8080}"
export HOST="${BIND_ADDRESS:-0.0.0.0}"
export DATA_DIR
DATA_DIR="$(runtime_abs "${CORE_DATA_DIR:-./data/core}")"
export FILES_DIR
FILES_DIR="$(runtime_abs "${FILES_DATA_DIR:-./data/files}")"
export OUTPOST_DIR="$ROOT_DIR"
# the host itself, not a read-only mount of it
export HOST_ROOT=/
# the modules' folders are the host's *_DIR paths (module-dirs.ts falls
# back to them); compose's in-container paths must not leak in
unset MAPS_PATH MAPS_ASSETS_PATH KNOWLEDGE_PATH NETWORK_PATH NETWORK_LEASES

# .runtime's tools; iw is in /usr/sbin on Debian, which a user's PATH and a
# systemd user unit often lack
export PATH="$RUNTIME_DIR/bin:$RUNTIME_DIR/node/bin:$PATH:/usr/sbin:/sbin"
[[ -x "$RUNTIME_DIR/bin/pmtiles" ]] && export PMTILES_BIN="$RUNTIME_DIR/bin/pmtiles"
[[ -x "$RUNTIME_DIR/bin/kiwix-serve" ]] && export KIWIX_SERVE_BIN="$RUNTIME_DIR/bin/kiwix-serve"
[[ -x "$RUNTIME_DIR/bin/kiwix-manage" ]] && export KIWIX_MANAGE_BIN="$RUNTIME_DIR/bin/kiwix-manage"

mkdir -p "$DATA_DIR" "$FILES_DIR"
cd "$ROOT_DIR/apps/core"
# node:sqlite (places migration, podman's DB) is still flagged experimental
exec "$NODE" --enable-source-maps --disable-warning=ExperimentalWarning dist/main.js
