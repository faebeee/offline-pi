#!/usr/bin/env bash
# image/prepare-outpost.sh - runs inside the image being built, as the
# outpost account, in its checkout (image/chroot-setup.sh): Node and every
# module's tools into .runtime/ (tools.lock, checksums checked) and the
# build (npm ci, turbo), exactly as ./install.sh --processes would at the
# first start. Every module's tools, whichever are chosen later: the device
# can't fetch one then.
set -euo pipefail

ROOT_DIR="$PWD"
if [[ ! -f "$ROOT_DIR/lib/runtime.sh" ]]; then
  echo "Run it in the checkout." >&2
  exit 1
fi

# shellcheck source=lib/common.sh
source "$ROOT_DIR/lib/common.sh"
# shellcheck source=lib/modules.sh
source "$ROOT_DIR/lib/modules.sh"
# shellcheck source=lib/autostart.sh
source "$ROOT_DIR/lib/autostart.sh"
# shellcheck source=lib/runtime.sh
source "$ROOT_DIR/lib/runtime.sh"

runtime_supported
log_info "Node.js $(lock_get NODE_VERSION)"
runtime_install_node
log_info "pmtiles $(lock_get PMTILES_VERSION), kiwix-tools $(lock_get KIWIX_TOOLS_VERSION)"
runtime_install_all_tools
log_info "Building Outpost (npm ci, turbo)"
runtime_build
log_ok "Built $(cat "$RUNTIME_DIR/build.stamp")"
