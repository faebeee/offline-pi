#!/usr/bin/env bash
# uninstall.sh - remove outpost: containers and images always; data and
# .env only after confirmation (or with --purge). See ./uninstall.sh --help.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

# ------------------------------------------------------------ app config --
APP_NAME="outpost"
# Images to remove: every version of Outpost's own images (downloaded from
# ghcr.io or built here; older installs named them localhost/outpost-*) and
# the upstream base kiwix-serve.
IMAGES=()
if command -v podman >/dev/null 2>&1; then
  while IFS= read -r image; do
    IMAGES+=("$image")
  done < <(podman images --format '{{.Repository}}:{{.Tag}}' 2>/dev/null \
    | grep -E '/outpost-(core|maps|knowledge|network|files|board|supplies):' || true)
fi
IMAGES+=(ghcr.io/kiwix/kiwix-serve:3.8.2)
# Persistent data directories as VAR=default (same vars as .env).
DATA_DIR_VARS=(
  CORE_DATA_DIR=./data/core
  MAPS_DATA_DIR=./data/maps
  MAPS_ASSETS_DIR=./data/maps-assets
  KNOWLEDGE_CONTENT_DIR=./data/knowledge
  NETWORK_DATA_DIR=./data/network
  FILES_DATA_DIR=./data/files
)
# podman.socket was enabled by install.sh for core; other tools may use it.
EXTRA_STEPS=("leaves podman.socket enabled (stop it with: systemctl --user disable --now podman.socket)")
# The boot unit install.sh writes (lib/autostart.sh) goes with Outpost.
AUTOSTART_UNIT_FILE="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/outpost.service"
if [[ -f "$AUTOSTART_UNIT_FILE" ]]; then
  EXTRA_STEPS+=("removes the start at boot ($AUTOSTART_UNIT_FILE)")
fi
# process mode (OUTPOST_RUNTIME=processes): core runs without a container,
# its Node and tools are in .runtime/ (not data: downloaded again by install.sh)
if [[ -d "$SCRIPT_DIR/.runtime" ]]; then
  EXTRA_STEPS+=("stops core if it runs without containers and removes .runtime/ (its Node and tools)")
fi
app_uninstall_hook() {
  local pid
  if grep -q 'process mode (OUTPOST_RUNTIME=processes)' "$AUTOSTART_UNIT_FILE" 2>/dev/null; then
    systemctl --user stop outpost.service >/dev/null 2>&1 || true
  fi
  pid="$(cat "$SCRIPT_DIR/.runtime/core.pid" 2>/dev/null || true)"
  if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
    kill -TERM "$pid" 2>/dev/null || true
    sleep 3
    kill -KILL "$pid" 2>/dev/null || true
  fi
  if [[ -d "$SCRIPT_DIR/.runtime" ]]; then
    rm -rf "${SCRIPT_DIR:?}/.runtime"
    log_ok "Removed .runtime/ (Node and tools of process mode)"
  fi
  if [[ -f "$AUTOSTART_UNIT_FILE" ]]; then
    systemctl --user disable outpost.service >/dev/null 2>&1 || true
    rm -f "$AUTOSTART_UNIT_FILE"
    systemctl --user daemon-reload 2>/dev/null || true
    log_ok "Removed the start at boot"
  fi
}
# The Network module's host helper (root, systemd) has its own uninstaller.
if [[ -f /etc/systemd/system/outpost-network-guard.path ]]; then
  EXTRA_STEPS+=("leaves the Network guard installed (remove it with: sudo host/network-guard/uninstall-network-guard.sh)")
fi
if [[ -f /etc/outpost-hotspot-name.env ]]; then
  EXTRA_STEPS+=("leaves the hotspot name and captive portal installed (remove them with: sudo host/hotspot-name/uninstall-hotspot-name.sh)")
fi

# ------------------------------------------------------------------------
# Everything below is generic; only the config block above is specific.
# ------------------------------------------------------------------------

log_info()  { printf '\033[1;34m[info]\033[0m %s\n' "$*"; }
log_warn()  { printf '\033[1;33m[warn]\033[0m %s\n' "$*"; }
log_error() { printf '\033[1;31m[error]\033[0m %s\n' "$*" >&2; }
log_ok()    { printf '\033[1;32m\xe2\x9c\x94\033[0m %s\n' "$*"; }

# compose - run the available podman compose backend with the given args.
# Always project "outpost" on the root compose.yml (see lib/common.sh).
compose() {
  local -a args=(-p "$APP_NAME" -f "$SCRIPT_DIR/compose.yml")
  if podman compose version >/dev/null 2>&1; then
    podman compose "${args[@]}" "$@"
  else
    podman-compose "${args[@]}" "$@"
  fi
}

usage() {
  cat <<USAGE
Usage: ./uninstall.sh [--purge] [--yes]

Stops and removes the $APP_NAME containers and images. Persistent data is
kept unless you confirm deleting it (or pass --purge).

  --purge   also delete the data directories and .env (asks once, unless --yes)
  --yes     don't ask; without --purge the data is kept
USAGE
}

PURGE=false
ASSUME_YES=false
for arg in "$@"; do
  case "$arg" in
    --purge) PURGE=true ;;
    -y|--yes) ASSUME_YES=true ;;
    -h|--help) usage; exit 0 ;;
    *) log_error "Unknown option: $arg"; usage; exit 1 ;;
  esac
done

# confirm QUESTION DEFAULT(y|n) - plain read, so it works even if the app's
# dependencies (gum etc.) are already gone. --yes answers the default, so
# "delete data?" (default n) stays no unless --purge was given.
confirm() {
  local question="$1" default="$2" hint reply
  if [[ "$ASSUME_YES" == true ]]; then
    [[ "$default" == y ]]
    return
  fi
  if [[ "$default" == y ]]; then hint="[Y/n]"; else hint="[y/N]"; fi
  read -r -p "$question $hint " reply
  reply="${reply:-$default}"
  [[ "$reply" =~ ^[Yy] ]]
}

ENV_FILE="$SCRIPT_DIR/.env"
if [[ -f "$ENV_FILE" ]]; then
  # shellcheck disable=SC1090
  source "$ENV_FILE"
fi

# Resolve every data directory (from .env, else its default) to an absolute
# path, relative paths being relative to the app directory.
declare -a DATA_PATHS=()
for entry in "${DATA_DIR_VARS[@]}"; do
  var="${entry%%=*}"
  default="${entry#*=}"
  path="${!var:-$default}"
  [[ "$path" != /* ]] && path="$SCRIPT_DIR/${path#./}"
  DATA_PATHS+=("$var=$path")
done

echo
log_info "This removes $APP_NAME from this machine:"
echo "  - stops and removes its containers"
echo "  - removes the image(s): ${IMAGES[*]}"
for entry in "${DATA_PATHS[@]}"; do
  if [[ "$PURGE" == true ]]; then
    echo "  - DELETES ${entry%%=*}: ${entry#*=}"
  else
    echo "  - keeps ${entry%%=*}: ${entry#*=} (you'll be asked)"
  fi
done
for step in ${EXTRA_STEPS[@]+"${EXTRA_STEPS[@]}"}; do
  echo "  - $step"
done
echo "The source checkout, Podman itself, podman-restart.service and lingering"
echo "are left alone (other software may use them)."
echo
if [[ "$ASSUME_YES" != true ]] && ! confirm "Uninstall $APP_NAME?" n; then
  log_warn "Cancelled; nothing was changed."
  exit 0
fi

# ------------------------------------------------------------ containers --
if command -v podman >/dev/null 2>&1; then
  log_info "Stopping and removing containers..."
  if [[ -f "$ENV_FILE" ]]; then
    compose --env-file "$ENV_FILE" down || log_warn "compose down reported an error; continuing."
  else
    compose down || log_warn "compose down reported an error; continuing."
  fi
  # containers compose doesn't know about any more (modules removed from MODULES)
  for name in $(podman ps -a --format '{{.Names}}' | grep -E '^(outpost|offline-pi)-' || true); do
    podman rm -f "$name" >/dev/null && log_ok "Removed container $name"
  done

  for image in "${IMAGES[@]}"; do
    if podman image exists "$image" 2>/dev/null; then
      if podman rmi "$image" >/dev/null; then
        log_ok "Removed image $image"
      else
        log_warn "Could not remove image $image (still used by another container?)."
      fi
    fi
  done
else
  log_warn "podman not found; skipping container and image removal."
fi

# -------------------------------------------------------------- app hook --
# Optional: the config block may define app_uninstall_hook to undo the
# app's own host-level changes (system config files, services).
if declare -F app_uninstall_hook >/dev/null; then
  app_uninstall_hook || log_warn "Removing the host configuration reported an error; continuing."
fi

# ------------------------------------------------------------------ data --
# safe_data_path PATH - whether PATH (absolute, resolved) may be deleted as
# a data folder; otherwise UNSAFE_REASON says why. Not a system or home
# folder, at least two levels deep, not the root of a drive (a whole SSD
# set as a *_DIR by mistake) and not a drive folder under /media or /mnt.
safe_data_path() {
  local p="${1%/}" mnt rest
  UNSAFE_REASON=""
  case "$p" in
    ""|/home|/media|/mnt|/srv|/var|/usr|/etc|/opt|/root|/boot|/run|/tmp|/Users|/Volumes|"${HOME%/}")
      UNSAFE_REASON="a system or home folder"; return 1 ;;
    /media/*|/run/media/*|/Volumes/*|/mnt/*)
      rest="${p#/run}"; rest="${rest#/media/}"; rest="${rest#/Volumes/}"; rest="${rest#/mnt/}"
      # /media/<user>/<drive> (or /mnt/<drive>, /Volumes/<drive>) is a drive, not a folder on it
      case "$p" in
        /media/*|/run/media/*) [[ "$rest" == */*/* ]] || { UNSAFE_REASON="a drive or its folder under /media"; return 1; } ;;
        *) [[ "$rest" == */* ]] || { UNSAFE_REASON="a drive"; return 1; } ;;
      esac ;;
  esac
  rest="${p#/}"
  [[ "$rest" == */* ]] || { UNSAFE_REASON="a top-level folder"; return 1; }
  # the root of a mounted drive: df names the mount point a path is on
  mnt="$(df -P "$p" 2>/dev/null | awk 'NR == 2 { print $NF }' || true)"
  if [[ -n "$mnt" && "${mnt%/}" == "$p" ]]; then
    UNSAFE_REASON="the root of a mounted drive"; return 1
  fi
  return 0
}

all_deleted=true
for entry in "${DATA_PATHS[@]}"; do
  var="${entry%%=*}"
  path="${entry#*=}"
  if [[ ! -d "$path" ]]; then
    # Missing usually means an unplugged/unmounted drive, not "no data":
    # keep .env so the data is found again once the drive is back.
    log_warn "$var '$path' not found (drive not mounted?); leaving it and .env alone."
    all_deleted=false
    continue
  fi
  path="$(cd "$path" && pwd)"
  # Never rm -rf something that obviously isn't app data, nor the app
  # checkout itself or anything containing it (e.g. DATA_DIR=.).
  if [[ "$SCRIPT_DIR/" == "$path"/* ]]; then
    log_error "Refusing to delete $var='$path': it contains the app itself."
    all_deleted=false
    continue
  fi
  if ! safe_data_path "$path"; then
    log_error "Refusing to delete $var='$path' ($UNSAFE_REASON); remove it yourself if you really mean it."
    all_deleted=false
    continue
  fi
  size="$(du -sh "$path" 2>/dev/null | cut -f1)"
  delete=false
  if [[ "$PURGE" == true ]]; then
    delete=true
  elif confirm "Delete $var '$path' (${size:-?})? This cannot be undone." n; then
    delete=true
  fi
  if [[ "$delete" == true ]]; then
    if rm -rf "$path"; then
      log_ok "Deleted $path"
    else
      log_error "Could not fully delete '$path'."
      all_deleted=false
    fi
  else
    log_ok "Kept $var at $path"
    all_deleted=false
  fi
done

# .env points at the data; keep it while any data is kept so a later
# ./install.sh picks the same locations up again.
if [[ -f "$ENV_FILE" ]]; then
  if [[ "$all_deleted" == true ]]; then
    rm -f "$ENV_FILE"
    log_ok "Removed .env"
  else
    log_info "Kept .env (it points at the kept data)."
  fi
fi

echo
log_ok "$APP_NAME uninstalled."
echo "Run ./install.sh to install it again. Leftover build layers can be"
echo "cleaned up with 'podman image prune'."
