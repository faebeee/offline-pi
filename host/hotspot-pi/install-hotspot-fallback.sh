#!/usr/bin/env bash
#
# install-hotspot-fallback.sh
#
# Installs the hotspot-fallback script and systemd service on a
# Raspberry Pi running Raspberry Pi OS Bookworm (NetworkManager).
#
# Usage: sudo ./install-hotspot-fallback.sh

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

BIN_PATH="/usr/local/bin/hotspot-fallback.sh"
ENV_PATH="/etc/hotspot-fallback.env"
SERVICE_PATH="/etc/systemd/system/hotspot-fallback.service"

if [[ $EUID -ne 0 ]]; then
    echo "Please run this installer as root (e.g. sudo $0)" >&2
    exit 1
fi

if ! command -v nmcli >/dev/null 2>&1; then
    echo "ERROR: nmcli not found. This installer expects NetworkManager" >&2
    echo "(Raspberry Pi OS Bookworm or newer)." >&2
    exit 1
fi

if ! systemctl is-active --quiet NetworkManager; then
    echo "WARNING: NetworkManager does not appear to be active." >&2
    echo "Make sure it is enabled before rebooting: sudo systemctl enable --now NetworkManager" >&2
fi

echo "Installing hotspot-fallback.sh to $BIN_PATH"
install -m 755 "$SCRIPT_DIR/hotspot-fallback.sh" "$BIN_PATH"

if [[ -f "$ENV_PATH" ]]; then
    echo "Config file $ENV_PATH already exists, leaving it untouched."
else
    echo "Creating config file $ENV_PATH from template (edit it with real credentials!)"
    # a random hotspot key: a well-known default would let anyone nearby in
    hotspot_key="$(LC_ALL=C tr -dc 'A-HJ-NP-Za-km-z2-9' < /dev/urandom | head -c 16 || true)"
    if (( ${#hotspot_key} != 16 )); then
        echo "ERROR: could not generate a hotspot password." >&2
        exit 1
    fi
    tmp="$(mktemp "$ENV_PATH.XXXXXX")"
    awk -v key="$hotspot_key" '/^HOTSPOT_PASSWORD=/ { print "HOTSPOT_PASSWORD=\"" key "\""; next } { print }' \
        "$SCRIPT_DIR/hotspot-fallback.env.example" > "$tmp"
    chmod 600 "$tmp"
    mv -f "$tmp" "$ENV_PATH"
    echo "Hotspot password (also in $ENV_PATH): $hotspot_key"
fi

echo "Installing systemd service to $SERVICE_PATH"
install -m 644 "$SCRIPT_DIR/hotspot-fallback.service" "$SERVICE_PATH"

echo "Reloading systemd and enabling hotspot-fallback.service"
systemctl daemon-reload
systemctl enable hotspot-fallback.service

cat <<EOF

Installation complete.

IMPORTANT: Before rebooting, edit $ENV_PATH and set your real
WIFI_IFACE and PREFERRED_SSID/PASSWORD. HOTSPOT_PASSWORD holds a random
key (shown above on a new install); change it there if you like, 8 to 63
characters (the hotspot is called Basecamp-1 unless you change HOTSPOT_SSID):

    sudo nano $ENV_PATH

You can test it immediately without rebooting by running:

    sudo hotspot-fallback.sh            (asks which WiFi interface to use)
    sudo systemctl start hotspot-fallback.service
    journalctl -u hotspot-fallback.service -f

EOF
