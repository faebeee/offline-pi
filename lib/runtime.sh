#!/usr/bin/env bash
# lib/runtime.sh - process mode: Outpost without containers
# (OUTPOST_RUNTIME=processes in .env, ./install.sh --processes).
#
# Core runs as a plain Node program from the checkout. Everything it needs
# lives in .runtime/ (gitignored): its own Node (node/), the native tools of
# the modules (bin/: pmtiles, kiwix-serve, kiwix-manage), each downloaded
# from tools.lock's pinned version and checked against its SHA-256; the
# build stamp; on hosts without a systemd user manager the pid and log
# file. iw and the IEEE vendor list (Network) come from the system's
# packages. Core is run by lib/run-core.sh: through the systemd user unit
# outpost.service (Restart=on-failure, hardened when the host allows it),
# otherwise in the background with a pid file.
#
# Needs: ROOT_DIR, lib/common.sh (logging, get_env, has_cmd, ui_*),
# lib/modules.sh (installed_modules, module_dirs, core_mounted_dirs),
# lib/autostart.sh (the unit file, autostart_supported).

RUNTIME_DIR="$ROOT_DIR/.runtime"
TOOLS_LOCK="$ROOT_DIR/tools.lock"
CORE_UNIT="outpost.service"

# runtime_mode - "processes" or "containers" (the default).
runtime_mode() {
  if [[ "$(get_env OUTPOST_RUNTIME)" == processes ]]; then echo processes; else echo containers; fi
}

is_process_mode() { [[ "$(runtime_mode)" == processes ]]; }

# lock_get KEY - a value of tools.lock (read, never sourced).
lock_get() {
  sed -n "s/^${1}=//p" "$TOOLS_LOCK" | head -n 1
}

# runtime_os / runtime_arch - this host as tools.lock names it (linux|darwin,
# arm64|x64); fail on anything else (32-bit ARM: Outpost needs a 64-bit OS).
runtime_os() {
  case "$(uname -s)" in
    Linux) echo linux ;;
    Darwin) echo darwin ;;
    *) return 1 ;;
  esac
}
runtime_arch() {
  case "$(uname -m)" in
    aarch64|arm64) echo arm64 ;;
    x86_64|amd64) echo x64 ;;
    *) return 1 ;;
  esac
}

# runtime_supported - this host can run process mode; says why not.
runtime_supported() {
  if ! runtime_os >/dev/null || ! runtime_arch >/dev/null; then
    log_error "Running without containers needs 64-bit Linux or macOS (this is $(uname -s) $(uname -m))."
    return 1
  fi
  local tool
  for tool in curl tar; do
    if ! has_cmd "$tool"; then
      log_error "Running without containers needs '$tool'. Install it and re-run ./install.sh."
      return 1
    fi
  done
}

# runtime_offline WHAT - true (and says why) when downloads are not allowed:
# OUTPOST_OFFLINE_INSTALL=true (the first boot of an Outpost OS image, see
# image/README.md), where everything must already be in place. A download
# there means the image was built wrong, not a slow network.
runtime_offline() {
  [[ "${OUTPOST_OFFLINE_INSTALL:-}" == true ]] || return 1
  log_error "Offline install: $1 would need the internet, but it should be in place already (image built incompletely?)."
  return 0
}

sha256_of() {
  if has_cmd sha256sum; then sha256sum "$1" | awk '{print $1}'; else shasum -a 256 "$1" | awk '{print $1}'; fi
}

# fetch_verified URL FILE SHA256 - download URL to FILE; fails (and leaves no
# FILE) unless its SHA-256 matches.
fetch_verified() {
  local url="$1" file="$2" want="$3" got
  if [[ -z "$want" ]]; then
    log_error "No checksum for $(basename "$file") in tools.lock."
    return 1
  fi
  runtime_offline "downloading $url" && return 1
  rm -f "$file.part"
  if ! curl -fsSL --retry 3 --connect-timeout 20 -o "$file.part" "$url"; then
    rm -f "$file.part"
    log_error "Could not download $url"
    return 1
  fi
  got="$(sha256_of "$file.part")"
  if [[ "$got" != "$want" ]]; then
    rm -f "$file.part"
    log_error "Checksum mismatch for $url (got $got, expected $want): not used."
    return 1
  fi
  mv "$file.part" "$file"
}

# runtime_lock_key PREFIX - e.g. NODE_SHA256_LINUX_ARM64 for this host.
runtime_lock_key() {
  local os arch
  os="$(runtime_os)"; arch="$(runtime_arch)"
  printf '%s_%s_%s\n' "$1" "$(printf '%s' "$os" | tr '[:lower:]' '[:upper:]')" "$(printf '%s' "$arch" | tr '[:lower:]' '[:upper:]')"
}

runtime_node() { printf '%s\n' "$RUNTIME_DIR/node/bin/node"; }

# runtime_install_node - tools.lock's Node into .runtime/node (once per version).
runtime_install_node() {
  local version os arch name tmp
  version="$(lock_get NODE_VERSION)"
  if [[ -x "$(runtime_node)" && "$(cat "$RUNTIME_DIR/node/.outpost-version" 2>/dev/null)" == "$version" ]]; then
    return 0
  fi
  os="$(runtime_os)"; arch="$(runtime_arch)"
  name="node-v$version-$os-$arch"
  mkdir -p "$RUNTIME_DIR"
  tmp="$RUNTIME_DIR/$name.tar.gz"
  fetch_verified "https://nodejs.org/dist/v$version/$name.tar.gz" "$tmp" "$(lock_get "$(runtime_lock_key NODE_SHA256)")" || return 1
  rm -rf "$RUNTIME_DIR/node.new" "$RUNTIME_DIR/node.old"
  mkdir -p "$RUNTIME_DIR/node.new"
  tar -xzf "$tmp" -C "$RUNTIME_DIR/node.new" --strip-components=1 || return 1
  rm -f "$tmp"
  printf '%s\n' "$version" >"$RUNTIME_DIR/node.new/.outpost-version"
  if [[ -d "$RUNTIME_DIR/node" ]]; then mv "$RUNTIME_DIR/node" "$RUNTIME_DIR/node.old"; fi
  mv "$RUNTIME_DIR/node.new" "$RUNTIME_DIR/node"
  rm -rf "$RUNTIME_DIR/node.old"
}

# tool_current NAME VERSION - .runtime/bin/NAME is there in VERSION.
tool_current() {
  [[ -x "$RUNTIME_DIR/bin/$1" && "$(cat "$RUNTIME_DIR/bin/.$1-version" 2>/dev/null)" == "$2" ]]
}

# runtime_install_pmtiles - go-pmtiles for Maps.
runtime_install_pmtiles() {
  local version os arch asset tmp
  version="$(lock_get PMTILES_VERSION)"
  tool_current pmtiles "$version" && return 0
  os="$(runtime_os)"; arch="$(runtime_arch)"
  [[ "$arch" == x64 ]] && arch=x86_64
  mkdir -p "$RUNTIME_DIR/bin"
  if [[ "$os" == linux ]]; then
    asset="go-pmtiles_${version}_Linux_${arch}.tar.gz"
  else
    asset="go-pmtiles-${version}_Darwin_${arch}.zip"
  fi
  tmp="$RUNTIME_DIR/$asset"
  fetch_verified "https://github.com/protomaps/go-pmtiles/releases/download/v$version/$asset" "$tmp" \
    "$(lock_get "$(runtime_lock_key PMTILES_SHA256)")" || return 1
  if [[ "$os" == linux ]]; then
    tar -xzf "$tmp" -C "$RUNTIME_DIR/bin" pmtiles || return 1
  else
    unzip -oq "$tmp" pmtiles -d "$RUNTIME_DIR/bin" || return 1
  fi
  rm -f "$tmp"
  chmod 755 "$RUNTIME_DIR/bin/pmtiles"
  printf '%s\n' "$version" >"$RUNTIME_DIR/bin/.pmtiles-version"
}

# runtime_install_kiwix - kiwix-serve and kiwix-manage for the Library.
runtime_install_kiwix() {
  local version os arch dir tmp
  version="$(lock_get KIWIX_TOOLS_VERSION)"
  tool_current kiwix-serve "$version" && tool_current kiwix-manage "$version" && return 0
  os="$(runtime_os)"; arch="$(runtime_arch)"
  case "$os-$arch" in
    linux-arm64) dir="kiwix-tools_linux-aarch64-$version" ;;
    linux-x64) dir="kiwix-tools_linux-x86_64-$version" ;;
    darwin-arm64) dir="kiwix-tools_macos-arm64-$version" ;;
    darwin-x64) dir="kiwix-tools_macos-x86_64-$version" ;;
  esac
  mkdir -p "$RUNTIME_DIR/bin"
  tmp="$RUNTIME_DIR/$dir.tar.gz"
  fetch_verified "https://download.kiwix.org/release/kiwix-tools/$dir.tar.gz" "$tmp" \
    "$(lock_get "$(runtime_lock_key KIWIX_SHA256)")" || return 1
  tar -xzf "$tmp" -C "$RUNTIME_DIR" || return 1
  install -m 755 "$RUNTIME_DIR/$dir/kiwix-serve" "$RUNTIME_DIR/$dir/kiwix-manage" "$RUNTIME_DIR/bin/" || return 1
  rm -rf "$tmp" "${RUNTIME_DIR:?}/$dir"
  printf '%s\n' "$version" >"$RUNTIME_DIR/bin/.kiwix-serve-version"
  printf '%s\n' "$version" >"$RUNTIME_DIR/bin/.kiwix-manage-version"
}

# runtime_install_tools - the tools of the installed modules.
runtime_install_tools() {
  if is_installed maps; then runtime_install_pmtiles || return 1; fi
  if is_installed knowledge; then runtime_install_kiwix || return 1; fi
  return 0
}

# runtime_install_all_tools - every module's tools, whatever is installed
# (an Outpost OS image: the modules are chosen on the device, offline).
runtime_install_all_tools() {
  runtime_install_pmtiles && runtime_install_kiwix
}

# runtime_host_packages - what Network needs from the system: iw and the IEEE
# vendor list (Debian: ieee-data). Asks before installing; without them the
# Network screen says what is missing.
runtime_host_packages() {
  is_installed network || return 0
  [[ "$(runtime_os)" == linux ]] || return 0
  local need=() pm
  has_cmd iw || [[ -x /usr/sbin/iw || -x /sbin/iw ]] || need+=(iw)
  [[ -d /usr/share/ieee-data ]] || need+=(ieee-data)
  [[ ${#need[@]} -eq 0 ]] && return 0
  pm="$(package_manager)"
  if runtime_offline "installing ${need[*]}"; then
    log_warn "Network needs ${need[*]}; the Network screen says what is missing."
  elif [[ -n "$pm" ]] && ui_confirm "Network needs ${need[*]}. Install with $pm now (sudo)?" y; then
    ui_run "Installing ${need[*]}" pkg_install "${need[@]}" || log_warn "Could not install ${need[*]}; the Network screen will say what is missing."
  else
    log_warn "Network needs ${need[*]} (e.g. sudo apt-get install ${need[*]})."
  fi
  return 0
}

# runtime_build_stamp - the commit and local changes the build is from.
runtime_build_stamp() {
  local head changes
  # an install package's build on a device without git: its stamp
  if ! has_cmd git && [[ -n "$(package_value BUILD_STAMP)" ]]; then
    package_value BUILD_STAMP
    return 0
  fi
  head="$(git -C "$ROOT_DIR" rev-parse HEAD 2>/dev/null || echo none)"
  changes="$(git -C "$ROOT_DIR" status --porcelain --untracked-files=no -- apps packages package.json package-lock.json 2>/dev/null || true)"
  if [[ -n "$changes" ]]; then
    head+="-$(printf '%s' "$changes" | git -C "$ROOT_DIR" hash-object --stdin 2>/dev/null || echo dirty)"
  fi
  printf '%s\n' "$head"
}

# runtime_build - npm ci and the build of core and the web app, with
# .runtime's Node; skipped when the checkout hasn't changed since.
runtime_build() {
  local stamp
  stamp="$(runtime_build_stamp)"
  if [[ -f "$ROOT_DIR/apps/core/dist/main.js" && -f "$ROOT_DIR/apps/web/dist/index.html" \
    && "$(cat "$RUNTIME_DIR/build.stamp" 2>/dev/null)" == "$stamp" ]]; then
    return 0
  fi
  runtime_offline "building Outpost (npm ci)" && return 1
  (
    export PATH="$RUNTIME_DIR/node/bin:$PATH" NODE_ENV=
    cd "$ROOT_DIR" || exit 1
    npm ci --no-audit --no-fund --loglevel=error || exit 1
    npx --no-install turbo run build --filter=@outpost/core || exit 1
  ) || return 1
  printf '%s\n' "$stamp" >"$RUNTIME_DIR/build.stamp"
}

# runtime_prepare - Node, tools, system packages and the build; for
# install.sh and start.sh (not at boot).
runtime_prepare() {
  runtime_supported || return 1
  ui_run "Getting Node.js $(lock_get NODE_VERSION)" runtime_install_node || return 1
  ui_run "Getting the modules' tools" runtime_install_tools || return 1
  runtime_host_packages
  ui_run "Building Outpost (a few minutes the first time)" runtime_build || return 1
}

# runtime_abs PATH - PATH relative to the checkout made absolute.
runtime_abs() {
  case "$1" in
    /*) printf '%s\n' "$1" ;;
    *) printf '%s\n' "$ROOT_DIR/${1#./}" ;;
  esac
}

# runtime_data_dirs - every folder core writes, absolute, one per line.
runtime_data_dirs() {
  local entry var dir
  dir="$(get_env CORE_DATA_DIR)"; runtime_abs "${dir:-./data/core}"
  dir="$(get_env FILES_DATA_DIR)"; runtime_abs "${dir:-./data/files}"
  for entry in $(core_mounted_dirs); do
    var="${entry%%:*}"
    dir="$(get_env "$var")"
    runtime_abs "${dir:-${entry#*:}}"
  done
}

# runtime_systemd - the user's systemd manager runs core (Linux with a user
# session or lingering); otherwise a background process with a pid file.
runtime_systemd() { autostart_supported; }

# runtime_can_harden - the user manager can sandbox a service (mount
# namespaces need unprivileged user namespaces, as rootless Podman does).
runtime_can_harden() {
  has_cmd systemd-run || return 1
  systemd-run --user --quiet --wait --collect -p ProtectSystem=strict -p ProtectHome=read-only -p PrivateTmp=yes true >/dev/null 2>&1
}

# runtime_write_unit - outpost.service runs core (lib/run-core.sh) directly.
# Started by start.sh; enabled at boot by autostart_enable.
runtime_write_unit() {
  local file hardening="" dir
  file="$(autostart_unit_file)"
  mkdir -p "$(dirname "$file")"
  if runtime_can_harden; then
    hardening="# the container's protection, as far as systemd can give it: the
# system and home read only, except the data folders
ProtectSystem=strict
ProtectHome=read-only
PrivateTmp=yes"
    while IFS= read -r dir; do
      hardening+=$'\n'"ReadWritePaths=-$dir"
    done < <(runtime_data_dirs)
  fi
  cat >"$file" <<UNIT
# Written by Outpost ($ROOT_DIR), process mode (OUTPOST_RUNTIME=processes).
# Rewritten by ./start.sh; ./manage.sh autostart on|off enables it at boot.
[Unit]
Description=Outpost: the offline app (core, without containers)
Wants=network-online.target
After=network-online.target

[Service]
Type=simple
WorkingDirectory=$ROOT_DIR/apps/core
ExecStart=$ROOT_DIR/lib/run-core.sh
Restart=on-failure
RestartSec=5
# core stops kiwix-serve itself on SIGTERM; whatever is left goes after it
KillMode=mixed
TimeoutStopSec=30
NoNewPrivileges=yes
$hardening

[Install]
WantedBy=default.target
UNIT
  systemctl --user daemon-reload
}

runtime_pid() { cat "$RUNTIME_DIR/core.pid" 2>/dev/null; }

# runtime_running - core runs in process mode.
runtime_running() {
  local pid
  if runtime_systemd; then
    systemctl --user is-active --quiet "$CORE_UNIT"
  else
    pid="$(runtime_pid)"
    [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null
  fi
}

# runtime_start - (re)start core.
runtime_start() {
  if runtime_systemd; then
    runtime_write_unit
    systemctl --user restart "$CORE_UNIT"
    return
  fi
  runtime_stop >/dev/null 2>&1 || true
  mkdir -p "$RUNTIME_DIR"
  # keep the log small: one old copy
  if [[ -f "$RUNTIME_DIR/core.log" && $(wc -c <"$RUNTIME_DIR/core.log") -gt 10485760 ]]; then
    mv "$RUNTIME_DIR/core.log" "$RUNTIME_DIR/core.log.1"
  fi
  nohup "$ROOT_DIR/lib/run-core.sh" >>"$RUNTIME_DIR/core.log" 2>&1 </dev/null &
  printf '%s\n' "$!" >"$RUNTIME_DIR/core.pid"
}

# runtime_stop - stop core (it stops kiwix-serve).
runtime_stop() {
  local pid i
  if runtime_systemd; then
    systemctl --user stop "$CORE_UNIT" 2>/dev/null || true
    return 0
  fi
  pid="$(runtime_pid)"
  [[ -n "$pid" ]] || return 0
  if kill -0 "$pid" 2>/dev/null; then
    kill -TERM "$pid" 2>/dev/null || true
    for i in $(seq 1 30); do
      kill -0 "$pid" 2>/dev/null || break
      sleep 1
    done
    kill -KILL "$pid" 2>/dev/null || true
  fi
  rm -f "$RUNTIME_DIR/core.pid"
}

# runtime_process_unit - outpost.service is process mode's (not the
# containers' boot unit, whose stop would run stop.sh).
runtime_process_unit() {
  grep -q 'process mode (OUTPOST_RUNTIME=processes)' "$(autostart_unit_file)" 2>/dev/null
}

# runtime_stop_process_core - after switching back to containers: stop a
# core still running as a process (it holds PORT).
runtime_stop_process_core() {
  if [[ -n "$(runtime_pid)" ]] || { runtime_systemd && runtime_process_unit; }; then
    runtime_stop
    log_ok "Stopped core running without containers"
  fi
  return 0
}

# runtime_logs - follow core's log.
runtime_logs() {
  if runtime_systemd; then
    journalctl --user -u "$CORE_UNIT" -f -n 100
  else
    tail -n 100 -f "$RUNTIME_DIR/core.log"
  fi
}

# runtime_stop_core_container - after switching to process mode: the core
# container of this checkout holds PORT, so it is stopped (not removed;
# restart: on-failure doesn't bring a stopped container back). Only when
# its compose project folder is this checkout: another Outpost on the same
# machine keeps running. Nothing else is touched.
runtime_stop_core_container() {
  has_cmd podman || return 0
  if is_macos && [[ "$(macos_machine_state)" != running ]]; then return 0; fi
  local dir
  podman container exists outpost-core 2>/dev/null || return 0
  [[ "$(podman inspect -f '{{.State.Running}}' outpost-core 2>/dev/null)" == true ]] || return 0
  dir="$(podman inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' outpost-core 2>/dev/null || true)"
  if [[ -n "$dir" && "$dir" != "$ROOT_DIR" ]]; then
    log_warn "The container outpost-core of another checkout ($dir) runs; stop it if it uses port ${PORT:-8080}."
    return 0
  fi
  podman stop outpost-core >/dev/null 2>&1 && log_ok "Stopped the container outpost-core (Outpost now runs without containers)"
  return 0
}
