#!/usr/bin/env bash
# start.sh - (re)start Outpost from an existing installation: get the
# images of this version (download, or build when there are none), recreate
# the containers, then core starts the modules that are switched on in the
# dashboard. Run ./install.sh first. Without containers
# (OUTPOST_RUNTIME=processes): build if the checkout changed, then (re)start
# core as a plain program (lib/runtime.sh).
#
#   ./start.sh [--build] [--no-cache] [--boot]
#     --build     build the images here instead of downloading them
#     --no-cache  build them from scratch (implies --build)
#     --boot      only start the existing containers (used at boot by
#                 outpost.service); a full start when there are none
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"
ROOT_DIR="$SCRIPT_DIR"
# full output of the build and compose steps (install.sh passes its own)
if [[ -z "${UI_LOG:-}" ]]; then
  export UI_LOG="$ROOT_DIR/start.log"
  : >"$UI_LOG"
fi

# shellcheck source=lib/common.sh
source "$ROOT_DIR/lib/common.sh"
# shellcheck source=lib/modules.sh
source "$ROOT_DIR/lib/modules.sh"
# shellcheck source=lib/migrate.sh
source "$ROOT_DIR/lib/migrate.sh"
# shellcheck source=lib/images.sh
source "$ROOT_DIR/lib/images.sh"
# shellcheck source=lib/autostart.sh
source "$ROOT_DIR/lib/autostart.sh"
# shellcheck source=lib/runtime.sh
source "$ROOT_DIR/lib/runtime.sh"
load_module_hooks

BOOT=false
for arg in "$@"; do
  case "$arg" in
    --build) export IMAGES_BUILD=true ;;
    --no-cache) export IMAGES_BUILD=true IMAGES_NO_CACHE=true ;;
    --boot) BOOT=true ;;
    -h|--help) sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) log_error "Unknown option: $arg (see ./start.sh --help)"; exit 1 ;;
  esac
done

if [[ ! -f "$ENV_FILE" ]]; then
  log_error "Run ./install.sh first."
  exit 1
fi
if ! is_process_mode; then
  if ! has_cmd podman; then
    log_error "podman is required. Run ./install.sh first (or ./install.sh --processes to run without containers)."
    exit 1
  fi
  if is_macos; then
    case "$(macos_machine_state)" in
      running) ;;
      stopped) ui_run "Starting the Podman machine" podman machine start || exit 1 ;;
      none) log_error "No Podman machine. Run ./install.sh first."; exit 1 ;;
    esac
  fi
fi
load_env
read_lines MODS installed_modules
# the installed modules with a container of their own (Maps, Library and
# Network are served by core)
read_lines CMODS container_modules

# Every bind-mounted directory must be there (an unplugged SSD would
# otherwise make podman fail with a less helpful error). At boot the drive
# may take a moment to mount.
dirs_ready() {
  local var dir
  for var in $(active_dir_vars); do
    dir="${!var:-}"
    if [[ -z "$dir" || ! -d "$dir" ]]; then
      echo "$var '${dir}'"
      return 1
    fi
  done
}
tries=1
[[ "$BOOT" == true ]] && tries=60
missing=""
for i in $(seq 1 "$tries"); do
  if missing="$(dirs_ready)"; then break; fi
  if [[ "$i" -lt "$tries" ]]; then sleep 2; fi
done
if [[ -n "${missing:-}" ]]; then
  log_error "$missing is not available (is the drive mounted?). Re-run ./install.sh to pick another."
  exit 1
fi
# core mounts the folders of every module it serves, installed or not
ensure_core_dirs

failed=()
if is_process_mode; then
  # without containers: core is a plain program (lib/runtime.sh)
  if [[ "$BOOT" != true || ! -x "$(runtime_node)" ]]; then
    runtime_prepare || { log_error "Outpost was not started. Fix the error above (full output in ${UI_LOG##*/}) and re-run ./start.sh."; exit 1; }
  fi
  runtime_stop_core_container
  ui_run "Starting core" runtime_start || exit 1
  if [[ "$BOOT" == true ]]; then
    log_ok "Outpost started (boot)"
    exit 0
  fi
else
  # switched back from process mode: that core holds the port
  runtime_stop_process_core
  # --boot: the containers are there from the last start, core starts the
  # modules switched on; nothing to download or recreate
  if [[ "$BOOT" == true ]] && podman container exists outpost-core 2>/dev/null; then
    ui_run "Starting core" podman start outpost-core
    log_ok "Outpost started (boot)"
    exit 0
  fi

  # the images of this version; a failed download or build stops here and
  # the running containers keep their old images
  if ! get_images core ${CMODS[@]+"${CMODS[@]}"}; then
    log_error "The running containers keep their old images."
    exit 1
  fi

  # Modules: create (or recreate after a build) without starting; core starts
  # the ones switched on. --force-recreate: podman-compose only replaces a
  # container when the compose config changed, not when the image did.
  # One at a time, so a module that can't be created (e.g. a device
  # is unplugged: podman resolves devices at creation) doesn't stop the rest.
  # the project used to be called offline-pi: its containers go first
  migrate_project_rename

  # create_module SERVICE - create its container; compose backends without
  # --no-start start it instead (core stops it again right away if it is
  # switched off).
  create_module() {
    compose up --no-start --force-recreate "$1" || compose up -d --force-recreate "$1"
  }
  for m in ${CMODS[@]+"${CMODS[@]}"}; do
    if ! ui_run "Creating $(module_label "$m")" create_module "$m"; then
      failed+=("$m")
      log_warn "Could not create $(module_label "$m"); it stays unavailable until ./start.sh succeeds for it."
    fi
  done

  # Remove containers of modules that are no longer installed.
  for m in $(all_modules); do
    if ! is_installed "$m" && podman container exists "outpost-$m" 2>/dev/null; then
      podman rm -f "outpost-$m" >/dev/null && log_ok "Removed $(module_label "$m") (no longer in MODULES)"
    fi
  done
  remove_retired_modules

  ui_run "Starting core" compose up -d --force-recreate core
  # images of earlier versions are no longer used: free the disk
  remove_old_images
fi

PORT="${PORT:-8080}"
# macOS: the containers' host network is the Podman machine's; forward the
# port from the Mac (not persistent, so on every start)
if is_macos && ! is_process_mode && ! macos_expose_port "$PORT" "${BIND_ADDRESS:-0.0.0.0}"; then
  log_warn "Could not forward port $PORT from the Mac into the Podman machine."
fi

# wait_for_core - until core answers (it starts the modules meanwhile).
wait_for_core() {
  local i
  for i in $(seq 1 90); do
    curl -fsS -o /dev/null "http://127.0.0.1:${PORT}/api/system/status" 2>/dev/null && return 0
    sleep 1
  done
  return 1
}
if has_cmd curl && ! ui_run "Waiting for the web app" wait_for_core; then
  log_warn "Core does not answer yet; see './manage.sh logs'."
fi

LAN_IP="$(lan_ip)"
# HTTPS on the same port unless TLS=false (core's certificate, see the Connect screen)
scheme=https
[[ "${TLS:-true}" == false ]] && scheme=http
echo
log_ok "Outpost is up and running!"
echo "  Local:   http://localhost:${PORT}"
if [[ -n "$LAN_IP" && "${BIND_ADDRESS:-0.0.0.0}" != "127.0.0.1" ]]; then
  echo "  LAN:     ${scheme}://${LAN_IP}:${PORT}"
fi
if [[ "${BIND_ADDRESS:-0.0.0.0}" != "127.0.0.1" ]] && name="$(hotspot_name)" && [[ -n "$name" ]]; then
  # with the captive portal the helper sends ports 80 and 443 to PORT
  portal="$(hotspot_setting PORTAL)"
  if [[ -n "$portal" && "$portal" != off ]]; then
    echo "  Hotspot: ${scheme}://${name}.local (captive portal: $portal)"
  else
    echo "  Hotspot: ${scheme}://${name}.local:${PORT}"
  fi
fi
[[ "${BIND_ADDRESS:-0.0.0.0}" != "127.0.0.1" ]] && echo "  Phones:  open Connect in the web app for QR codes to scan"
echo "  Modules: ${MODS[*]:-none} (start and stop them on the dashboard)"
if latest="$(update_available)" && [[ -n "$latest" ]]; then
  log_info "Update available: Outpost $latest (install it with ./update.sh)"
fi
# first run: the admin account needs the one-time setup code
if code="$(setup_code)" && [[ -n "$code" ]]; then
  echo
  log_info "First run: open Outpost in a browser and create the admin account"
  log_info "with this setup code (also: ./manage.sh users setup-code):"
  echo
  printf '      \033[1m%s\033[0m\n' "$code"
fi
if [[ ${#failed[@]} -gt 0 ]]; then
  log_warn "Not available: ${failed[*]} (see the errors above)"
fi
echo
echo "Use './manage.sh status' for the state of every module, './manage.sh logs [module]' to follow logs."
