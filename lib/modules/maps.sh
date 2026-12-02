#!/usr/bin/env bash
# lib/modules/maps.sh - offline vector maps (apps/maps), served by core.
#
# No container and no post-build step: core fetches fonts, sprites and the
# region catalog by itself at the first start with internet (or from the
# Maps screen), and its image has the pmtiles tool.

# The data folders are set by install.sh's storage step (lib/storage.sh).
maps_configure() {
  local assets
  assets="$(get_env MAPS_ASSETS_DIR)"
  # bind-mounted into core; creating them first keeps them ours
  mkdir -p "$(get_env MAPS_DATA_DIR)/regions" "$assets"
  # an install package brings the fonts and sprites (no internet needed)
  if [[ -d "$ROOT_DIR/offline/maps-assets" && ! -d "$assets/fonts" ]]; then
    cp -R "$ROOT_DIR/offline/maps-assets/." "$assets/" && log_ok "Maps: fonts and sprites from the install package"
  fi
}
