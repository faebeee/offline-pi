#!/usr/bin/env bash
# lib/modules/network.sh - devices on the Pi's Wi-Fi hotspot (apps/network).
#
# Core (rootless, domain network; no container of its own) lists the
# devices and keeps the block list; the host helper host/network-guard
# (root, systemd) enforces it with nftables and switches the hotspot on and
# off when install.sh or ./manage.sh network hotspot asks (never the web
# app: core takes that request only with the scripts' local token).
# The configure hook offers to install or re-point that helper, because it
# needs the absolute NETWORK_DATA_DIR and sudo.

NETWORK_GUARD_ENV="/etc/outpost-network-guard.env"

# network_helpers_external - the host helpers are installed by whoever runs
# install.sh, as root, afterwards (OUTPOST_HOST_HELPERS=external: an
# Outpost OS image's first start and its `outpost` command, image/README.md),
# so no sudo prompt here.
network_helpers_external() { [[ "${OUTPOST_HOST_HELPERS:-}" == external ]]; }

network_configure() {
  local new leases
  # set by install.sh's storage step (lib/storage.sh)
  new="$(get_env NETWORK_DATA_DIR)"

  # the leases folder is bind-mounted, so it has to exist
  leases="$(get_env NETWORK_LEASES_PATH)"; leases="${leases:-/var/lib/NetworkManager}"
  if is_macos; then
    ui_note "Network: on macOS there is no hotspot to watch (the screen stays empty)."
    set_env NETWORK_LEASES_PATH "$new"
    return 0
  fi
  if [[ ! -d "$leases" ]]; then
    log_warn "Network: $leases not found (no NetworkManager?); devices are listed without IP and hostname."
    set_env NETWORK_LEASES_PATH "$new"
  fi

  network_ensure_guard "$new"
  network_ensure_hotspot_name
  network_ask_hotspot "$new"
}

# network_guard_current - the helper installed on the host is this
# version's (an older one may reject what install.sh asks of it, e.g. a
# hotspot on a chosen interface).
network_guard_current() {
  local f
  for f in outpost-network-guard.sh outpost-network-hotspot.sh; do
    cmp -s "$ROOT_DIR/host/network-guard/$f" "/usr/local/bin/$f" || return 1
  done
}

# network_ensure_guard DATA_DIR - the host helper that makes blocking work
# and switches the hotspot: offer to install it, re-point it to DATA_DIR or
# update it to this version.
network_ensure_guard() {
  local new="$1" guard_dir=""
  network_helpers_external && return 0
  [[ -r "$NETWORK_GUARD_ENV" ]] && guard_dir="$(sed -n 's/^DATA_DIR=//p' "$NETWORK_GUARD_ENV" | head -n 1)"
  if [[ "$guard_dir" == "$(cd "$new" && pwd -P)" ]]; then
    network_guard_current && return 0
    ui_note "Network: the helper on the host is from an older version of Outpost."
  elif [[ -n "$guard_dir" ]]; then
    ui_note "Network: the blocking helper still watches $guard_dir."
  else
    ui_note "Network: blocking devices and switching the hotspot need a small helper on the host (root, systemd, nftables)."
  fi
  # unattended (--yes, e.g. update.sh): no sudo password prompt
  if [[ "${UI_ASSUME_YES:-}" != true ]] && ui_confirm "Network: install it now (asks for your sudo password)?" y; then
    if sudo "$ROOT_DIR/host/network-guard/install-network-guard.sh" --data-dir "$new"; then
      return 0
    fi
    log_warn "Network: the helper was not installed; blocking stays without effect."
  fi
  log_warn "Install it later: sudo $ROOT_DIR/host/network-guard/install-network-guard.sh"
}

# The hotspot name (host/hotspot-name, root): devices on the hotspot open
# Outpost at http://<name>.local:<PORT>, and its captive portal (phones that
# join show the welcome page; popup by default). Offered like the guard:
# install, or update it to this version or to a new PORT; the name and the
# portal are asked only with --advanced. The installed name: hotspot_name,
# its other settings: hotspot_setting (lib/platform.sh).
valid_hotspot_name() {
  if [[ ! "$1" =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$ ]]; then
    echo "Use letters a-z, digits and '-' (no '.local'), at most 63 characters."
    return 1
  fi
}

valid_portal_mode() {
  case "$1" in
    popup | quiet | off) ;;
    *) echo "Use popup, quiet or off."; return 1 ;;
  esac
}

network_ensure_hotspot_name() {
  local name port portal current=false
  has_cmd nmcli || return 0
  network_helpers_external && return 0
  port="$(get_env PORT)"; port="${port:-8080}"
  name="$(hotspot_name)"
  portal="$(hotspot_setting PORTAL)"
  if [[ -n "$name" ]]; then
    cmp -s "$ROOT_DIR/host/hotspot-name/outpost-hotspot-name.sh" /usr/local/bin/outpost-hotspot-name.sh \
      && cmp -s "$ROOT_DIR/host/hotspot-name/portal-hosts" /usr/local/share/outpost-hotspot-name/portal-hosts \
      && [[ "$(hotspot_setting PORT)" == "$port" ]] && current=true
    [[ "$current" == true && "${INSTALL_ADVANCED:-}" != true ]] && return 0
    [[ "$current" == true ]] || ui_note "Network: the hotspot name ($name.local) on the host is from an older version of Outpost or for another port."
  else
    ui_note "Network: devices on the hotspot can open Outpost by name (http://outpost.local) and see it as soon as they join (captive portal), with a small helper on the host (root, avahi, nftables)."
  fi
  # an older helper had no portal: it comes with this version
  portal="${portal:-popup}"
  # unattended (--yes, e.g. update.sh): no sudo password prompt
  if [[ "${UI_ASSUME_YES:-}" == true ]]; then
    log_warn "Install it later: sudo $ROOT_DIR/host/hotspot-name/install-hotspot-name.sh"
    return 0
  fi
  name="${name:-outpost}"
  if [[ "${INSTALL_ADVANCED:-}" == true ]]; then
    ui_input "Network: the hotspot name (opened as <name>.local)" "$name" valid_hotspot_name
    name="$UI_REPLY"
    ui_select "Network: the captive portal on the hotspot" "$portal" \
      "popup|Popup|phones that join show Outpost's welcome page (while the Pi has no internet)" \
      "quiet|Quiet|phones are told they are online: no page, they stay connected" \
      "off|Off|nothing: people type the address"
    portal="$UI_REPLY"
    # nothing changed and up to date: no sudo
    [[ "$current" == true && "$name" == "$(hotspot_name)" && "$portal" == "$(hotspot_setting PORTAL)" ]] && return 0
  fi
  if ui_confirm "Network: set up $name.local now (asks for your sudo password)?" y; then
    if sudo "$ROOT_DIR/host/hotspot-name/install-hotspot-name.sh" --name "$name" --portal "$portal" --port "$port"; then
      return 0
    fi
    log_warn "Network: the hotspot name was not set up."
  fi
  log_warn "Set it up later: sudo $ROOT_DIR/host/hotspot-name/install-hotspot-name.sh"
}

# The hotspot is switched here and with ./manage.sh network hotspot on|off,
# never from the web app. The choice is applied at the very end of
# install.sh (network_post_start): switching drops everyone on the hotspot,
# maybe the SSH session running the installer.
NETWORK_HOTSPOT_CHOICE=""
NETWORK_HOTSPOT_UNIT="/etc/systemd/system/outpost-network-hotspot.path"

# network_wifi_ifaces - this host's Wi-Fi interfaces, one per line as
# "name|state" (state: hotspot, connected to <SSID>, not connected).
network_wifi_ifaces() {
  local out line dev type state con
  if has_cmd nmcli && out="$(nmcli -t -f DEVICE,TYPE,STATE,CONNECTION device status 2>/dev/null)"; then
    while IFS=: read -r dev type state con; do
      [[ "$type" == wifi ]] || continue
      case "$state" in
        connected*) state="connected${con:+ to $con}" ;;
        *) state="not connected" ;;
      esac
      printf '%s|%s\n' "$dev" "$state"
    done <<<"$out"
    return 0
  fi
  # without NetworkManager: iw lists every wireless interface
  out="$(iw dev 2>/dev/null || true)"
  dev=""
  while IFS= read -r line; do
    case "$line" in
      *Interface\ *) dev="${line##*Interface }" ;;
      *type\ AP*) [[ -n "$dev" ]] && printf '%s|hotspot\n' "$dev"; dev="" ;;
      *type\ *) [[ -n "$dev" ]] && printf '%s|\n' "$dev"; dev="" ;;
    esac
  done <<<"$out"
}

# network_ap_iface - the interface the hotspot runs on now (empty when off).
network_ap_iface() {
  local out line dev=""
  out="$(iw dev 2>/dev/null || true)"
  while IFS= read -r line; do
    case "$line" in
      *Interface\ *) dev="${line##*Interface }" ;;
      *type\ AP*) printf '%s\n' "$dev"; return 0 ;;
    esac
  done <<<"$out"
  return 0
}

# network_ask_hotspot DATA_DIR - on, off, or leave it (the default, also
# with --yes, so update.sh never switches it); for on (and to tell the
# Network screen which interface to watch) the Wi-Fi interface.
network_ask_hotspot() {
  local dir="$1" now="off" ap iface entry name state def
  local -a ifaces=() items=()
  if [[ ! -f "$NETWORK_HOTSPOT_UNIT" ]]; then
    ui_note "Network: switching the hotspot needs the helper above; without it the hotspot stays as it is."
    return 0
  fi
  ap="$(network_ap_iface)"
  [[ -n "$ap" ]] && now="on (${ap})"
  ui_select "Network: Wi-Fi hotspot (now $now)" keep \
    "keep|Leave it as it is|now $now" \
    "on|On|phones and laptops can join the Pi's own Wi-Fi" \
    "off|Off|the Pi stays on its usual Wi-Fi as a client"
  local choice="$UI_REPLY"
  NETWORK_HOTSPOT_CHOICE=""
  if [[ "$choice" == off ]]; then
    [[ -n "$ap" ]] && network_set_choice off
    return 0
  fi
  # left on as it is: its interface is known, nothing to ask
  if [[ "$choice" == keep && -n "$ap" ]]; then
    set_env NETWORK_IFACE "$ap"
    return 0
  fi

  # which interface: the hotspot's (and the one the Network screen watches)
  read_lines ifaces network_wifi_ifaces
  if [[ ${#ifaces[@]} -eq 0 ]]; then
    [[ "$choice" == on ]] && log_warn "Network: no Wi-Fi interface found (nmcli device status); the hotspot can't be switched on."
    return 0
  fi
  def="$(get_env NETWORK_IFACE)"; def="${def:-$ap}"; def="${def:-${ifaces[0]%%|*}}"
  if [[ ${#ifaces[@]} -eq 1 ]]; then
    iface="${ifaces[0]%%|*}"
    ui_note "Network: the hotspot uses $iface, the only Wi-Fi interface."
  else
    for entry in "${ifaces[@]}"; do
      name="${entry%%|*}"; state="${entry#*|}"
      [[ "$name" == "$ap" ]] && state="hotspot"
      items+=("$name|$name|$state")
    done
    ui_select "Network: the hotspot's Wi-Fi interface" "$def" ${items[@]+"${items[@]}"}
    iface="$UI_REPLY"
  fi
  set_env NETWORK_IFACE "$iface"
  if [[ "$choice" == on && "$iface" != "$ap" ]]; then
    NETWORK_HOTSPOT_CHOICE="on $iface"
    ui_note "Network: the hotspot starts on $iface at the end of the install ($iface is also its interface at boot)."
    if [[ -n "${SSH_CONNECTION:-}" ]]; then
      ui_note "If you are connected over that Wi-Fi interface, this session ends then; Outpost keeps running."
    fi
  fi
}

# network_set_choice off - remember switching off (applied at the end).
network_set_choice() {
  NETWORK_HOTSPOT_CHOICE="$1"
  ui_note "Network: the hotspot is switched off at the end of the install."
  if [[ -n "${SSH_CONNECTION:-}" ]]; then
    ui_note "If you are connected through the hotspot, this session ends then; Outpost keeps running."
  fi
}

# network_post_start - apply the hotspot choice, last of all (see above):
# the host helper (outpost-network-hotspot.path) switches it within seconds.
network_post_start() {
  [[ -n "$NETWORK_HOTSPOT_CHOICE" ]] || return 0
  local dir
  dir="$(get_env NETWORK_DATA_DIR)"
  if printf '%s\n' "$NETWORK_HOTSPOT_CHOICE" >"$dir/hotspot.request"; then
    case "$NETWORK_HOTSPOT_CHOICE" in
      off) log_ok "Network: switching the Wi-Fi hotspot off (takes a few seconds)" ;;
      *) log_ok "Network: starting the Wi-Fi hotspot on ${NETWORK_HOTSPOT_CHOICE#on } (takes a few seconds)" ;;
    esac
  else
    log_warn "Network: could not switch the hotspot; try ./manage.sh network hotspot ${NETWORK_HOTSPOT_CHOICE%% *}"
  fi
}

network_usage() {
  cat <<USAGE
  network status              hotspot interface, devices, blocking helper
  network clients             every device seen: MAC, IP, signal, vendor
  network block MAC [NOTE]    cut a device off the hotspot
  network unblock MAC         let it back in
  network hotspot on [IFACE]|off
                              switch the Wi-Fi hotspot (through the helper; not in the web app)
  network install-guard       (re)install the blocking helper (sudo)
  network hotspot-name [NAME] open Outpost at http://NAME.local on the hotspot (sudo; default outpost)
  network portal [popup|quiet|off]
                              the captive portal on the hotspot (sudo; no argument: show it)
USAGE
}

# network_api METHOD PATH [JSON] - core_api for the network commands: the
# response body on success; on an error core's message and exit 1.
network_api() {
  local out msg
  if out="$(core_api "$@" 2>&1)"; then
    printf '%s' "$out"
    return 0
  fi
  msg="$(sed -n 's/.*"message":"\([^"]*\)".*/\1/p' <<<"$out")"
  log_error "Network: ${msg:-${out:-core did not answer; is Outpost running? (./start.sh)}}"
  exit 1
}

# network_mac_arg MAC - a MAC address as typed (aa:bb:.., AA-BB-.., aabb.ccdd..);
# core checks it, this only keeps the URL plain.
network_mac_arg() {
  if [[ ! "$1" =~ ^[0-9A-Fa-f:.-]{12,17}$ ]]; then
    log_error "'$1' is not a MAC address."
    exit 1
  fi
}

# network_json_string TEXT - TEXT as a JSON string body (quotes, backslashes;
# control characters become spaces).
network_json_string() {
  local v
  v="$(printf '%s' "$1" | tr '\000-\037' ' ')"
  v="${v//\\/\\\\}"; v="${v//\"/\\\"}"
  printf '"%s"' "$v"
}

# network_mac_of JSON FALLBACK - the "mac" of a device core answered with.
network_mac_of() {
  local mac
  mac="$(sed -n 's/^{"mac":"\([0-9a-f:]*\)".*/\1/p' <<<"$1")"
  printf '%s' "${mac:-$2}"
}

network_manage() {
  local out mac note
  case "${1:-}" in
    status)
      network_api GET /api/network/cli/status
      ;;
    clients)
      network_api GET /api/network/cli/clients
      ;;
    block)
      [[ -n "${2:-}" ]] || return 2
      mac="$2"
      network_mac_arg "$mac"
      shift 2
      note="$*"
      out="$(network_api POST "/api/network/clients/$mac/block" "{\"note\":$(network_json_string "${note:0:100}")}")" || exit 1
      log_ok "Blocked $(network_mac_of "$out" "$mac")."
      ;;
    unblock)
      [[ -n "${2:-}" && -z "${3:-}" ]] || return 2
      network_mac_arg "$2"
      out="$(network_api DELETE "/api/network/clients/$2/block")" || exit 1
      log_ok "Unblocked $(network_mac_of "$out" "$2")."
      ;;
    hotspot)
      case "${2:-}" in
        on)
          if [[ -n "${3:-}" ]]; then
            [[ -z "${4:-}" ]] || return 2
            if [[ ! "$3" =~ ^[A-Za-z0-9._-]{1,15}$ ]]; then
              log_error "'$3' is not an interface name (e.g. wlan0)."
              exit 1
            fi
            network_api POST /api/network/hotspot "{\"state\":\"on\",\"interface\":\"$3\"}" >/dev/null
          else
            network_api POST /api/network/hotspot '{"state":"on"}' >/dev/null
          fi
          ;;
        off)
          [[ -z "${3:-}" ]] || return 2
          network_api POST /api/network/hotspot '{"state":"off"}' >/dev/null
          ;;
        *) return 2 ;;
      esac
      log_ok "Hotspot ${2}${3:+ on $3} requested; the host helper switches it in a few seconds."
      ;;
    install-guard)
      load_env
      sudo "$ROOT_DIR/host/network-guard/install-network-guard.sh" --data-dir "${NETWORK_DATA_DIR:-./data/network}"
      ;;
    hotspot-name)
      if [[ -n "${2:-}" ]] && ! valid_hotspot_name "$2" >&2; then
        exit 1
      fi
      load_env
      sudo "$ROOT_DIR/host/hotspot-name/install-hotspot-name.sh" ${2:+--name "$2"} --port "${PORT:-8080}"
      ;;
    portal)
      if [[ -z "${2:-}" ]]; then
        if [[ -z "$(hotspot_name)" ]]; then
          log_info "The hotspot helper is not installed: ./manage.sh network portal popup sets it up."
        else
          log_info "Captive portal: $(hotspot_setting PORTAL | grep . || echo off)"
        fi
        return 0
      fi
      valid_portal_mode "$2" >&2 || exit 1
      [[ -z "${3:-}" ]] || return 2
      load_env
      sudo "$ROOT_DIR/host/hotspot-name/install-hotspot-name.sh" --portal "$2" --port "${PORT:-8080}"
      ;;
    *) return 2 ;;
  esac
}
