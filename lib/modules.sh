#!/usr/bin/env bash
# lib/modules.sh - the module registry as seen by the shell scripts.
#
# A module is a directory apps/<service>/ with a module.json manifest
# (read by core for the dashboard and the gateway) and a compose service of
# the same name. lib/modules/<service>.sh may define hooks, named with the
# service's dashes turned into underscores:
#
#   <name>_configure    install.sh, every run while installed: prompts,
#                       device checks (the data folders are set before it,
#                       by lib/storage.sh)
#   <name>_post_build   install.sh, once the images are there: one-off setup
#   <name>_post_start   install.sh, last, after start.sh: what may cut the
#                       connection (network: switching the hotspot)
#   <name>_manage ARGS  ./manage.sh <service> ARGS
#   <name>_usage        lines for ./manage.sh's help
#
# core is a module too (apps/core), but always installed and running.
#
# Images build with the repo root as context (the npm/Turborepo monorepo),
# so shared workspaces such as packages/ui need no copying before a build.

# manifest_field FILE KEY - a string/number field of a module.json (the
# manifests keep one key per line, so no JSON parser is needed on the host).
manifest_field() {
  sed -n \
    -e "s/^[[:space:]]*\"$2\":[[:space:]]*\"\(.*\)\",\{0,1\}[[:space:]]*$/\1/p" \
    -e "s/^[[:space:]]*\"$2\":[[:space:]]*\([^\",]*\),\{0,1\}[[:space:]]*$/\1/p" \
    "$1" | head -n 1
}

# manifest_list FILE KEY - a one-line string array field, one item per line.
manifest_list() {
  sed -n "s/^[[:space:]]*\"$2\":[[:space:]]*\[\(.*\)\],\{0,1\}[[:space:]]*$/\1/p" "$1" | head -n 1 \
    | tr ',' '\n' | sed 's/[[:space:]"]//g' | sed '/^$/d'
}

# module_dirs SERVICE - the *_DIR variables the module bind-mounts.
module_dirs() {
  manifest_list "$ROOT_DIR/apps/$1/module.json" dirs
}

# all_modules - optional modules (their folder under apps/, the id in
# MODULES) by nav order.
all_modules() {
  local f
  for f in "$ROOT_DIR"/apps/*/module.json; do
    [[ "$(manifest_field "$f" optional)" == true ]] || continue
    printf '%s %s\n' "$(manifest_field "$f" num)" "$(basename "$(dirname "$f")")"
  done | sort -n | awk '{print $2}'
}

# has_container MODULE - it runs in a container of its own (compose service
# MODULE); false for a module core serves itself ("service": "core": Maps,
# Library, Network).
has_container() {
  [[ "$(manifest_field "$ROOT_DIR/apps/$1/module.json" service)" != core ]]
}

# container_modules - the installed modules with a container, one per line.
container_modules() {
  local m
  for m in $(installed_modules); do
    if has_container "$m"; then printf '%s\n' "$m"; fi
  done
  return 0
}

# core_mounted_dirs - "VAR:default" of every folder core's compose service
# mounts for a module it serves itself, installed or not (compose can't
# mount conditionally, so each must exist; see ensure_core_dirs).
core_mounted_dirs() {
  printf '%s\n' "MAPS_DATA_DIR:./data/maps" "MAPS_ASSETS_DIR:./data/maps-assets" \
    "KNOWLEDGE_CONTENT_DIR:./data/knowledge" "NETWORK_DATA_DIR:./data/network"
}

# ensure_core_dirs - creates the folders of core_mounted_dirs that belong to
# a module that isn't installed (an installed one's folder is checked by
# start.sh instead: a missing one may be an unplugged drive).
ensure_core_dirs() {
  local entry var dir m
  for entry in $(core_mounted_dirs); do
    var="${entry%%:*}"
    for m in $(installed_modules); do
      [[ " $(module_dirs "$m" | tr '\n' ' ') " == *" $var "* ]] && continue 2
    done
    dir="$(get_env "$var")"
    dir="${dir:-${entry#*:}}"
    [[ -d "$dir" ]] || mkdir -p "$dir"
  done
  return 0
}

# active_dir_vars - every *_DIR in use, once each: those of core and the
# screens it serves itself ("optional": false; Files: FILES_DATA_DIR) and
# of the installed modules.
active_dir_vars() {
  local f m seen=" " var
  {
    for f in "$ROOT_DIR"/apps/*/module.json; do
      if [[ "$(manifest_field "$f" optional)" == false ]]; then manifest_list "$f" dirs; fi
    done
    for m in $(installed_modules); do module_dirs "$m"; done
  } | while read -r var; do
    [[ -z "$var" || "$seen" == *" $var "* ]] && continue
    seen+="$var "
    printf '%s\n' "$var"
  done
}

# module_label SERVICE - human name from its manifest.
module_label() {
  manifest_field "$ROOT_DIR/apps/$1/module.json" label
}

# installed_modules - the MODULES list from .env, one per line, only known ones.
installed_modules() {
  local list m known
  list="$(get_env MODULES)"
  known=" $(all_modules | tr '\n' ' ') "
  for m in ${list//,/ }; do
    [[ "$known" == *" $m "* ]] && printf '%s\n' "$m"
  done
  return 0
}

# retired_modules - modules that no longer exist (merged into another), one
# per line as "SERVICE:REPLACEMENT". start.sh removes their containers and
# images, install.sh says where they went.
retired_modules() {
  # REPLACEMENT "core": now a screen core serves itself, always there
  printf '%s\n' "files:core" "board:core" "supplies:core"
}

# remove_retired_modules - containers and images of retired modules.
# Also those of modules core now serves itself (Maps, Library, Network had
# containers of their own before).
remove_retired_modules() {
  local entry m why gone=""
  has_cmd podman || return 0
  for entry in $(retired_modules); do gone+="${entry%%:*} "; done
  for m in $(all_modules); do
    if ! has_container "$m"; then gone+="$m "; fi
  done
  for m in $gone; do
    why="retired module"
    is_module "$m" && why="now part of core"
    if podman container exists "outpost-$m" 2>/dev/null; then
      podman rm -f "outpost-$m" >/dev/null && log_ok "Removed outpost-$m ($why)"
    fi
    for img in $(podman images --format '{{.Repository}}:{{.Tag}}' 2>/dev/null); do
      case "$img" in
        */outpost-"$m":*) podman rmi "$img" >/dev/null 2>&1 && log_ok "Removed image $img ($why)" ;;
      esac
    done
  done
  return 0
}

# is_module SERVICE - one of the optional modules.
is_module() {
  [[ " $(all_modules | tr '\n' ' ') " == *" $1 "* ]]
}

# is_installed SERVICE - no `installed_modules | grep -q`: with pipefail,
# grep exiting early makes the pipeline fail at random (SIGPIPE).
is_installed() {
  local m
  for m in $(installed_modules); do
    [[ "$m" == "$1" ]] && return 0
  done
  return 1
}

# run_hook SERVICE HOOK [ARGS...] - call the module's hook if it defines one.
# Returns 127 when the hook does not exist.
run_hook() {
  local service="$1" hook="$2" fn
  shift 2
  fn="${service//-/_}_${hook}"
  if declare -F "$fn" >/dev/null; then
    "$fn" "$@"
  else
    return 127
  fi
}

# load_module_hooks - source every lib/modules/*.sh.
load_module_hooks() {
  local f
  for f in "$ROOT_DIR"/lib/modules/*.sh; do
    # shellcheck disable=SC1090
    source "$f"
  done
}


# core_api METHOD PATH [JSON] - call core's API on this Pi as its local
# admin (manage.sh: module start/stop, accounts). Core writes the token to
# CORE_DATA_DIR/cli.token when it starts (only this user can read it) and
# accepts it only on a connection from the machine itself. The request goes
# to curl as a config on stdin, so neither the token nor a password in the
# body ever shows up in `ps`. On macOS curl runs inside the Podman machine,
# where core listens (the Mac's port forward is not a local connection).
# Prints the response body (also on an error); fails when core is
# unreachable or answers an error.
core_api() {
  local method="$1" path="$2" body="${3:-}" port dir token
  port="$(get_env PORT)"
  dir="$(get_env CORE_DATA_DIR)"; dir="${dir:-./data/core}"
  [[ "$dir" == /* ]] || dir="$ROOT_DIR/${dir#./}"
  token="$(cat "$dir/cli.token" 2>/dev/null || true)"
  {
    printf 'url = "http://127.0.0.1:%s%s"\n' "${port:-8080}" "$path"
    printf 'request = "%s"\n' "$method"
    printf 'silent\nshow-error\nfail-with-body\n'
    printf 'header = "X-Pi-Monitor: 1"\n'
    [[ -n "$token" ]] && printf 'header = "Authorization: Bearer %s"\n' "$token"
    if [[ -n "$body" ]]; then
      body="${body//\\/\\\\}"; body="${body//\"/\\\"}"
      printf 'header = "Content-Type: application/json"\n'
      printf 'data-binary = "%s"\n' "$body"
    fi
  } | if is_macos && [[ "$(get_env OUTPOST_RUNTIME)" != processes ]]; then
    # core runs in the Podman machine: its loopback is there
    podman machine ssh -- curl --config -
  elif has_cmd curl; then
    curl --config -
  else
    return 1
  fi
}

# setup_code - the first-run code for creating the admin account in the web
# app, while no account exists (core writes CORE_DATA_DIR/setup.code).
setup_code() {
  local dir
  dir="$(get_env CORE_DATA_DIR)"; dir="${dir:-./data/core}"
  [[ "$dir" == /* ]] || dir="$ROOT_DIR/${dir#./}"
  cat "$dir/setup.code" 2>/dev/null
}

# version_newer A B - A (x.y.z) is a higher version than B; a pre-release
# suffix ("-rc.1") is ignored.
version_newer() {
  local a="${1%%-*}" b="${2%%-*}" i x y
  local IFS=.
  # shellcheck disable=SC2206
  local -a pa=($a) pb=($b)
  for i in 0 1 2; do
    x="${pa[$i]:-0}"; y="${pb[$i]:-0}"
    [[ "$x" =~ ^[0-9]+$ && "$y" =~ ^[0-9]+$ ]] || return 1
    (( 10#$x > 10#$y )) && return 0
    (( 10#$x < 10#$y )) && return 1
  done
  return 1
}

# update_available - the newest release core's update check found
# (CORE_DATA_DIR/update.json, no network), when it is newer than this
# checkout's version; empty otherwise.
update_available() {
  local dir latest installed
  dir="$(get_env CORE_DATA_DIR)"; dir="${dir:-./data/core}"
  [[ "$dir" == /* ]] || dir="$ROOT_DIR/${dir#./}"
  [[ -r "$dir/update.json" ]] || return 0
  latest="$(sed -n 's/.*"latest":"\([^"]*\)".*/\1/p' "$dir/update.json" | head -n 1)"
  installed="$(sed -n 's/^  "version": *"\([^"]*\)".*/\1/p' "$ROOT_DIR/package.json" | head -n 1)"
  [[ -n "$latest" && -n "$installed" ]] || return 0
  if version_newer "$latest" "$installed"; then
    printf '%s\n' "$latest"
  fi
}

# module_stop / module_start SERVICE - through core, so the dashboard knows
# (and doesn't start it again at the next boot); falls back to compose.
module_stop() {
  core_api POST "/api/modules/$1/stop" >/dev/null 2>&1 || compose stop "$1" >/dev/null 2>&1 || true
}
module_start() {
  core_api POST "/api/modules/$1/start" >/dev/null 2>&1 || compose start "$1" >/dev/null 2>&1
}
