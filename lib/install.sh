#!/usr/bin/env bash
# lib/install.sh - the steps of install.sh. Each step asks through lib/ui.sh
# and writes .env with set_env.

# ------------------------------------------------------------- validators --

valid_port() {
  if [[ ! "$1" =~ ^[0-9]+$ ]] || (( $1 < 1 || $1 > 65535 )); then
    echo "Enter a port between 1 and 65535."
    return 1
  fi
}

# ------------------------------------------------------------ host check --

# install_host_check - Raspberry Pi firmware device, Podman's state DB and
# API socket, written to .env (detected on every run).
# install_choose_runtime - containers (Podman, the default) or processes
# (lib/runtime.sh) into RUNTIME_CHOICE: --processes/--containers, else the
# current choice, else an install package's, else containers; on a first
# run without Podman it asks.
install_choose_runtime() {
  if [[ -z "$RUNTIME_CHOICE" ]]; then
    if [[ -f "$ENV_FILE" ]]; then
      RUNTIME_CHOICE="$(runtime_mode)"
    elif [[ "$(package_value RUNTIME)" == processes ]]; then
      # an install package made for running without containers
      RUNTIME_CHOICE=processes
    elif has_cmd podman || [[ "$UI_ASSUME_YES" == true ]]; then
      RUNTIME_CHOICE=containers
    else
      ui_select "Podman is not installed. How should Outpost run?" containers \
        "containers|Install Podman (recommended)|each part isolated, ready-made images" \
        "processes|Without containers|core as a plain program with its own Node.js; builds on this machine"
      RUNTIME_CHOICE="$UI_REPLY"
    fi
  fi
  if [[ -f "$ENV_FILE" && "$RUNTIME_CHOICE" != "$(runtime_mode)" ]]; then
    ui_note "Switching to $RUNTIME_CHOICE: the data stays; ./start.sh replaces what runs now."
  fi
}

install_host_check() {
  local vcio="" dev group graph_root sock

  # Firmware mailbox vcgencmd needs for voltages and throttle flags; current
  # kernels expose /dev/vcio_gencmd (group video), older ones only /dev/vcio.
  for dev in /dev/vcio_gencmd /dev/vcio; do
    if [[ -c "$dev" ]]; then
      vcio="$dev"
      break
    fi
  done
  if [[ -n "$vcio" ]]; then
    set_env VCIO_DEVICE "$vcio"
    log_ok "Raspberry Pi firmware interface ($vcio)"
    if [[ ! -r "$vcio" || ! -w "$vcio" ]]; then
      group="$(file_group "$vcio")"
      log_warn "$USER cannot access $vcio, so voltage/throttle readings will be missing."
      log_warn "Fix with: sudo usermod -aG $group $USER  (then log out and back in, and re-run ./install.sh)"
    fi
  else
    set_env VCIO_DEVICE /dev/null
    if is_pi; then
      log_warn "No /dev/vcio* device: voltage and throttle readings will be unavailable."
    else
      log_info "Not a Raspberry Pi: no voltage and throttle readings."
    fi
  fi

  # without containers there is no Podman to find
  is_process_mode && return 0

  # Podman's state DB (containers card, read-only) and its API socket (core
  # starts and stops the modules through it). On macOS both are paths in the
  # Podman machine, which is where core runs.
  graph_root="$(podman info --format '{{.Store.GraphRoot}}' 2>/dev/null || true)"
  set_env PODMAN_GRAPH_ROOT "$graph_root"
  if ! is_macos && [[ -n "$graph_root" && ! -f "$graph_root/db.sql" ]]; then
    log_warn "No $graph_root/db.sql (Podman older than 4.8 or the boltdb backend?): the containers card will be empty."
  fi
  if is_macos; then
    log_ok "Podman API socket (in the Podman machine)"
  elif has_cmd systemctl && systemctl --user enable --now podman.socket >/dev/null 2>&1; then
    log_ok "podman.socket enabled (module start/stop)"
  else
    log_warn "Could not enable podman.socket; modules can't be started from the dashboard until it runs (systemctl --user enable --now podman.socket)."
  fi
  sock="$(podman info --format '{{.Host.RemoteSocket.Path}}' 2>/dev/null || true)"
  set_env PODMAN_SOCKET "${sock#unix://}"
}

# ---------------------------------------------------------------- basics --

# install_basics - port and who can reach it (install.sh --advanced;
# otherwise the defaults: 8080, every device). Who may log in is set in the
# web app (the first visit creates the admin account).
install_basics() {
  local port bind
  port="$(get_env PORT)"; port="${port:-8080}"
  bind="$(get_env BIND_ADDRESS)"; bind="${bind:-0.0.0.0}"
  ui_input "Port for the web app" "$port" valid_port
  set_env PORT "$UI_REPLY"
  ui_select "Who can open it?" "$bind" \
    "0.0.0.0|Every device on the network|LAN, Wi-Fi hotspot (0.0.0.0)" \
    "127.0.0.1|Only this machine|127.0.0.1"
  set_env BIND_ADDRESS "$UI_REPLY"
}

# ------------------------------------------------------------- assistant --

# ollama_version URL - the version of the Ollama answering at URL, empty if none.
ollama_version() {
  local out
  has_cmd curl || return 0
  out="$(curl -fsS -m 3 "${1%/}/api/version" 2>/dev/null)" || return 0
  sed -n 's/.*"version" *: *"\([^"]*\)".*/\1/p' <<<"$out"
}

# install_assistant - the Assistant screen talks to an Ollama Outpost does not
# install: the host's (ASSISTANT_OLLAMA_URL). Offered when one answers here;
# unattended (--yes, update.sh) the current choice stays. Core runs with host
# networking, so the URL is the same for it as for this script (not on macOS,
# where core runs in the Podman machine: there the Mac is
# host.containers.internal, and Ollama must listen beyond localhost).
install_assistant() {
  local current url version models
  current="$(get_env ASSISTANT_OLLAMA_URL)"
  url="${current:-http://127.0.0.1:11434}"
  version="$(ollama_version "$url")"

  if [[ "${INSTALL_ADVANCED:-}" == true ]]; then
    ui_input "Assistant: Ollama to use (URL, empty = no Assistant)" "${current:-${version:+$url}}"
    url="$UI_REPLY"
    if [[ -n "$url" ]] && [[ -z "$(ollama_version "$url")" ]]; then
      log_warn "Assistant: no Ollama answers at $url right now; set anyway (the screen says so until it does)."
    fi
    set_env ASSISTANT_OLLAMA_URL "$url"
    return 0
  fi

  if [[ -z "$version" ]]; then
    if [[ -n "$current" ]]; then
      log_warn "Assistant: Ollama at $current does not answer; the Assistant shows that until it does."
    else
      ui_note "Assistant: to ask a language model on the Pi, install Ollama (curl -fsSL https://ollama.com/install.sh | sh), add a model (ollama pull qwen2.5:1.5b) and re-run ./install.sh."
    fi
    return 0
  fi
  # unattended: keep what was chosen (an update never switches it on)
  [[ "${UI_ASSUME_YES:-}" == true ]] && return 0
  models="$(curl -fsS -m 3 "${url%/}/api/tags" 2>/dev/null | grep -o '"name"' | wc -l | tr -d ' ')"
  if ui_confirm "Assistant: use the Ollama on this computer ($version, ${models:-0} model(s)) for the Assistant screen?" y; then
    if is_macos && [[ "$url" == *127.0.0.1* || "$url" == *localhost* ]]; then
      url="http://host.containers.internal:${url##*:}"
      ui_note "Assistant: core runs in the Podman machine; Ollama must listen beyond localhost (OLLAMA_HOST=0.0.0.0)."
    fi
    set_env ASSISTANT_OLLAMA_URL "$url"
  else
    set_env ASSISTANT_OLLAMA_URL ""
  fi
}

# --------------------------------------------------------------- modules --

# install_choose_modules - the modules to build and create (MODULES).
install_choose_modules() {
  local m f state desc entry old
  local -a items=()
  # modules merged into another: say where they went (the old name drops out
  # of MODULES below, installed_modules already ignores it)
  # and preselect their replacement
  local merged=" "
  old="$(get_env MODULES)"
  for entry in $(retired_modules); do
    if [[ ",$old," == *",${entry%%:*},"* ]]; then
      if [[ "${entry#*:}" == core ]]; then
        ui_note "${entry%%:*} is now built in: always there, nothing to select."
      else
        ui_note "The ${entry%%:*} module is now part of ${entry#*:}; keep ${entry#*:} selected to use it."
        merged+="${entry#*:} "
      fi
    fi
  done
  for m in $(all_modules); do
    f="$ROOT_DIR/apps/$m/module.json"
    if is_installed "$m" || [[ "$merged" == *" $m "* ]]; then state=on; else state=off; fi
    desc="$(manifest_field "$f" description)"
    items+=("$m|$(module_label "$m")|$desc|$state")
  done
  ui_note "Always included: home, Files, Board, Supplies, System, Logs, Info, Settings, Diagnostics."
  ui_note "Installed modules are switched on and off in the web app."
  ui_multiselect "Which modules should be installed?" "${items[@]}"
  set_env MODULES "$UI_REPLY"
}

# --------------------------------------------------------------- summary --

# install_summary - where to open it, the modules, where the data lives.
install_summary() {
  local var ip
  load_env
  ip="$(lan_ip)"
  printf '\n' >&2
  printf '  %-22s %s\n' "Web app" "http://localhost:${PORT}" >&2
  if [[ -n "$ip" && "${BIND_ADDRESS}" != 127.0.0.1 ]]; then
    printf '  %-22s %s\n' "" "http://${ip}:${PORT}" >&2
  fi
  printf '  %-22s %s\n' "Modules" "${MODULES:-none}" >&2
  for var in $(active_dir_vars); do
    printf '  %-22s %s\n' "$var" "${!var:-}" >&2
  done
  printf '\n' >&2
}
