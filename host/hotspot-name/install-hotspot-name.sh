#!/usr/bin/env bash
#
# install-hotspot-name.sh
#
# Installs the hotspot name: devices on the Pi's Wi-Fi hotspot open Outpost
# at http://<name>.local:8080 (default name: outpost), and optionally the
# captive portal: phones that join the hotspot show Outpost's welcome page
# by themselves, and http://<name>.local works without a port. See
# outpost-hotspot-name.sh for how it works. Installs avahi-daemon and
# avahi-utils (avahi-publish), and nftables for the portal, if missing.
#
# Re-run it to change a setting; it keeps the current ones otherwise.
#
# Usage: sudo ./install-hotspot-name.sh [--name NAME] [--connection PROFILE]
#                                       [--portal popup|quiet|off] [--port PORT]
#
#   --name NAME           the name without ".local" (a-z, 0-9, -; default:
#                         the current one, else outpost)
#   --connection PROFILE  the hotspot's NetworkManager profile (default: the
#                         current one, else pi-hotspot, as made by
#                         host/hotspot-pi)
#   --portal MODE         the captive portal: popup (phones show the welcome
#                         page by themselves), quiet (phones are told they
#                         are online, no page) or off (default: the current
#                         one, else off)
#   --port PORT           Outpost's PORT (.env), where the portal sends
#                         ports 80 and 443 (default: the current one, else
#                         8080)

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

BIN_PATH="/usr/local/bin/outpost-hotspot-name.sh"
HOOK_PATH="/etc/NetworkManager/dispatcher.d/90-outpost-hotspot-name"
SERVICE_PATH="/etc/systemd/system/outpost-hotspot-name.service"
ENV_PATH="/etc/outpost-hotspot-name.env"
DNSMASQ_DIR="/etc/NetworkManager/dnsmasq-shared.d"
DNSMASQ_CONF="$DNSMASQ_DIR/outpost-hotspot-name.conf"
HOSTS_DIR="/var/lib/outpost-hotspot-name"
SHARE_DIR="/usr/local/share/outpost-hotspot-name"

usage() { echo "Usage: sudo $0 [--name NAME] [--connection PROFILE] [--portal popup|quiet|off] [--port PORT]"; }

NAME=""
CON=""
PORTAL=""
PORT=""
while [[ $# -gt 0 ]]; do
    case "$1" in
        --name)
            [[ $# -ge 2 && -n "$2" ]] || { usage >&2; exit 1; }
            NAME="$2"; shift 2 ;;
        --name=*) NAME="${1#--name=}"; shift ;;
        --connection)
            [[ $# -ge 2 && -n "$2" ]] || { usage >&2; exit 1; }
            CON="$2"; shift 2 ;;
        --connection=*) CON="${1#--connection=}"; shift ;;
        --portal)
            [[ $# -ge 2 && -n "$2" ]] || { usage >&2; exit 1; }
            PORTAL="$2"; shift 2 ;;
        --portal=*) PORTAL="${1#--portal=}"; shift ;;
        --port)
            [[ $# -ge 2 && -n "$2" ]] || { usage >&2; exit 1; }
            PORT="$2"; shift 2 ;;
        --port=*) PORT="${1#--port=}"; shift ;;
        -h|--help) usage; exit 0 ;;
        *) echo "Unknown option: $1" >&2; usage >&2; exit 1 ;;
    esac
done

if [[ $EUID -ne 0 ]]; then
    echo "Please run this installer as root (e.g. sudo $0)" >&2
    exit 1
fi

if ! command -v systemctl >/dev/null 2>&1 || ! command -v nmcli >/dev/null 2>&1; then
    echo "ERROR: the hotspot name needs systemd and NetworkManager (Raspberry Pi OS Bookworm or newer)." >&2
    exit 1
fi

# keep the current settings unless given
if [[ -f "$ENV_PATH" ]]; then
    [[ -n "$NAME" ]] || NAME="$(sed -n 's/^NAME=//p' "$ENV_PATH" | head -n 1)"
    [[ -n "$CON" ]] || CON="$(sed -n 's/^CONNECTION=//p' "$ENV_PATH" | head -n 1)"
    [[ -n "$PORTAL" ]] || PORTAL="$(sed -n 's/^PORTAL=//p' "$ENV_PATH" | head -n 1)"
    [[ -n "$PORT" ]] || PORT="$(sed -n 's/^PORT=//p' "$ENV_PATH" | head -n 1)"
fi
NAME="$(printf '%s' "${NAME:-outpost}" | tr '[:upper:]' '[:lower:]')"
NAME="${NAME%.local}"
CON="${CON:-pi-hotspot}"
PORTAL="${PORTAL:-off}"
PORT="${PORT:-8080}"
case "$PORTAL" in
    popup | quiet | off) ;;
    *) echo "ERROR: --portal must be popup, quiet or off (not '$PORTAL')." >&2; exit 1 ;;
esac
if [[ ! "$PORT" =~ ^[0-9]{1,5}$ ]] || (( PORT < 1 || PORT > 65535 )); then
    echo "ERROR: '$PORT' is not a port." >&2
    exit 1
fi
if [[ ! "$NAME" =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$ ]]; then
    echo "ERROR: '$NAME' is not a valid name: letters a-z, digits and '-', at most 63 characters." >&2
    exit 1
fi
if [[ "$CON" == *$'\n'* || "$CON" == *=* ]]; then
    echo "ERROR: '$CON' is not a valid profile name." >&2
    exit 1
fi

if ! command -v avahi-publish >/dev/null 2>&1 || ! systemctl list-unit-files avahi-daemon.service >/dev/null 2>&1; then
    if command -v apt-get >/dev/null 2>&1; then
        echo "Installing avahi-daemon and avahi-utils"
        apt-get update -qq
        apt-get install -y avahi-daemon avahi-utils
    else
        echo "ERROR: avahi-daemon and avahi-publish (avahi-utils) are needed; install them first." >&2
        exit 1
    fi
fi
if [[ "$PORTAL" != off ]] && ! command -v nft >/dev/null 2>&1; then
    if command -v apt-get >/dev/null 2>&1; then
        echo "Installing nftables (the captive portal's port 80)"
        apt-get install -y nftables
    else
        echo "ERROR: the captive portal needs nft (nftables); install it first, or use --portal off." >&2
        exit 1
    fi
fi
if ! systemctl is-active --quiet avahi-daemon.service; then
    echo "Enabling avahi-daemon.service"
    systemctl enable --now avahi-daemon.service
fi

echo "Installing outpost-hotspot-name.sh to $BIN_PATH"
install -m 755 "$SCRIPT_DIR/outpost-hotspot-name.sh" "$BIN_PATH"

echo "Installing the captive portal's names to $SHARE_DIR/portal-hosts"
install -d -m 755 "$SHARE_DIR"
install -m 644 "$SCRIPT_DIR/portal-hosts" "$SHARE_DIR/portal-hosts"

echo "Writing $ENV_PATH (name: $NAME, hotspot profile: $CON, portal: $PORTAL, port: $PORT)"
printf '# Written by install-hotspot-name.sh; re-run it to change.\nNAME=%s\nCONNECTION=%s\nPORTAL=%s\nPORT=%s\n' "$NAME" "$CON" "$PORTAL" "$PORT" > "$ENV_PATH.tmp"
chmod 644 "$ENV_PATH.tmp"
mv -f "$ENV_PATH.tmp" "$ENV_PATH"

echo "Installing the mDNS service to $SERVICE_PATH"
install -m 644 "$SCRIPT_DIR/outpost-hotspot-name.service" "$SERVICE_PATH"

echo "Installing the NetworkManager dispatcher hook to $HOOK_PATH"
install -d -m 755 "$(dirname "$HOOK_PATH")"
install -m 755 "$SCRIPT_DIR/90-outpost-hotspot-name" "$HOOK_PATH"

# the hotspot's dnsmasq reads this directory (NetworkManager's shared mode)
# and watches the hosts folder, so a new address needs no restart
echo "Installing the hotspot DNS entry to $DNSMASQ_CONF"
install -d -m 755 "$DNSMASQ_DIR" "$HOSTS_DIR"
dns_changed=true
want="# outpost: answer <name>.local on the hotspot (install-hotspot-name.sh)
hostsdir=$HOSTS_DIR"
if [[ -f "$DNSMASQ_CONF" && "$(cat "$DNSMASQ_CONF")" == "$want" ]]; then
    dns_changed=false
fi
printf '%s\n' "$want" > "$DNSMASQ_CONF"
chmod 644 "$DNSMASQ_CONF"

systemctl daemon-reload
# usually started on demand over D-Bus; make sure it may run
systemctl enable NetworkManager-dispatcher.service >/dev/null 2>&1 || true

"$BIN_PATH" --apply

hotspot_up=false
if nmcli -t -f NAME connection show --active 2>/dev/null | grep -Fx -- "$CON" >/dev/null; then
    hotspot_up=true
fi

if [[ "$PORTAL" == off ]]; then
    cat <<EOF

Installation complete. Devices on the hotspot open Outpost at:

    http://$NAME.local:$PORT

EOF
else
    cat <<EOF

Installation complete. Devices on the hotspot open Outpost at:

    http://$NAME.local

The captive portal is on ($PORTAL): $(if [[ "$PORTAL" == popup ]]; then echo "phones that join the hotspot show Outpost's welcome page while the Pi has no internet."; else echo "phones that join the hotspot are told they are online and stay connected."; fi)

EOF
fi
if [[ "$hotspot_up" == true && "$dns_changed" == true ]]; then
    cat <<EOF
The hotspot runs now: $NAME.local is announced over mDNS already. The DNS
answer for older devices starts with the hotspot's next start (reboot, or
./manage.sh network hotspot off, then on).

EOF
fi
cat <<EOF
Change the name: sudo $0 --name NAME
The portal:      sudo $0 --portal popup|quiet|off
Remove it:       sudo $SCRIPT_DIR/uninstall-hotspot-name.sh
EOF
