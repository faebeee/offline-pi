#!/usr/bin/env bash
#
# outpost-hotspot-name.sh
#
# Gives the Pi a name on its Wi-Fi hotspot, so devices that joined it open
# Outpost at http://<name>.local:8080 (default name: outpost) instead of
# http://10.42.0.1:8080. Two ways, because clients resolve ".local"
# differently:
#
#   mDNS:  avahi-publish announces <name>.local with the hotspot's address
#          (outpost-hotspot-name.service). iPhone, iPad, Mac, Windows 10+,
#          Android 12+ and Linux ask this way.
#   DNS:   NetworkManager's dnsmasq (the hotspot's DHCP and DNS server)
#          answers <name>.local and <name> from a hosts file it watches
#          (hostsdir, see install-hotspot-name.sh), for clients that send
#          ".local" to their DNS server instead.
#
# And, with PORTAL=popup or quiet, the captive portal:
#
#   DNS:   the same hosts file points the phones' connectivity-check names
#          (portal-hosts) at the Pi, so their checks reach core;
#   nft:   the table ip outpost_portal sends ports 80 and 443 of the
#          hotspot's address to Outpost's PORT (core serves HTTP and HTTPS
#          there), so the checks, http://<name>.local and
#          https://<name>.local work without a port. Only traffic to the
#          Pi itself: phones' other traffic is left alone.
#
#   Core then answers each check: "online" while the Pi has internet, in
#   quiet mode or once the phone went through the welcome page; otherwise
#   (popup) a redirect to the welcome page, which the phone shows by itself.
#
# Run by NetworkManager's dispatcher (90-outpost-hotspot-name) as
#   outpost-hotspot-name.sh IFACE ACTION
# with CONNECTION_ID and IP4_ADDRESS_0 in the environment: on "up" of the
# hotspot profile it writes the hosts file and starts the mDNS service, on
# "down" it stops the service. The installer runs it with --apply to bring
# it in line with the hotspot's current state.
#
# Config: /etc/outpost-hotspot-name.env (NAME=..., CONNECTION=<NetworkManager
# profile>, default pi-hotspot; PORTAL=popup|quiet|off, default off;
# PORT=<Outpost's PORT>, default 8080).
#
# Usage: sudo outpost-hotspot-name.sh --apply
#        outpost-hotspot-name.sh IFACE up|down   (NetworkManager dispatcher)

set -euo pipefail

ENV_FILE="/etc/outpost-hotspot-name.env"
RUN_ENV="/run/outpost-hotspot-name.env"
HOSTS_DIR="/var/lib/outpost-hotspot-name"
HOSTS_FILE="$HOSTS_DIR/hosts"
SERVICE="outpost-hotspot-name.service"
PORTAL_HOSTS="/usr/local/share/outpost-hotspot-name/portal-hosts"
NFT_TABLE="outpost_portal"
DEFAULT_IP="10.42.0.1"
LOG_TAG="outpost-hotspot-name"

log() {
    logger -t "$LOG_TAG" "$*" 2>/dev/null || true
    echo "[$LOG_TAG] $*"
}

if [[ $EUID -ne 0 ]]; then
    echo "This script must be run as root." >&2
    exit 1
fi

[[ -f "$ENV_FILE" ]] || { log "ERROR: $ENV_FILE not found."; exit 1; }
NAME="$(sed -n 's/^NAME=//p' "$ENV_FILE" | head -n 1)"
CON="$(sed -n 's/^CONNECTION=//p' "$ENV_FILE" | head -n 1)"
CON="${CON:-pi-hotspot}"
PORTAL="$(sed -n 's/^PORTAL=//p' "$ENV_FILE" | head -n 1)"
PORTAL="${PORTAL:-off}"
PORT="$(sed -n 's/^PORT=//p' "$ENV_FILE" | head -n 1)"
PORT="${PORT:-8080}"
# the installer checks them; check again, the file is root's but be strict
if [[ ! "$NAME" =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$ ]]; then
    log "ERROR: NAME='$NAME' in $ENV_FILE is not a valid name (a-z, 0-9, -)."
    exit 1
fi
case "$PORTAL" in
    popup | quiet | off) ;;
    *) log "WARNING: PORTAL='$PORTAL' in $ENV_FILE is not popup, quiet or off; the portal stays off."; PORTAL=off ;;
esac
if [[ ! "$PORT" =~ ^[0-9]{1,5}$ ]] || (( PORT < 1 || PORT > 65535 )); then
    log "WARNING: PORT='$PORT' in $ENV_FILE is not a port; the portal stays off."
    PORTAL=off
fi

# valid_ipv4 IP - a dotted IPv4 address (it ends up in config files)
valid_ipv4() {
    [[ "$1" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]
}

# iface_ip IFACE - the interface's first IPv4 address
iface_ip() {
    ip -4 -o addr show dev "$1" 2>/dev/null | awk 'NR == 1 {sub(/\/.*/, "", $4); print $4}' || true
}

# hosts_lines IP - the hosts file's lines: the name, and with the portal on
# the connectivity-check names (portal-hosts: "NAME" or "NAME ADDRESS")
hosts_lines() {
    local ip="$1" host addr rest
    printf '%s %s.local %s\n' "$ip" "$NAME" "$NAME"
    [[ "$PORTAL" != off && -r "$PORTAL_HOSTS" ]] || return 0
    while read -r host addr rest || [[ -n "$host" ]]; do
        [[ -z "$host" || "$host" == \#* ]] && continue
        [[ "$host" =~ ^[a-z0-9.-]{1,253}$ ]] || continue
        if [[ -n "$addr" ]]; then
            valid_ipv4 "$addr" || continue
            printf '%s %s\n' "$addr" "$host"
        else
            printf '%s %s\n' "$ip" "$host"
        fi
    done < "$PORTAL_HOSTS"
}

# write_hosts IP - the hosts file dnsmasq watches; replaced in one step,
# so dnsmasq never reads half of it
write_hosts() {
    local ip="$1" tmp want
    mkdir -p "$HOSTS_DIR"
    chmod 755 "$HOSTS_DIR"
    want="$(hosts_lines "$ip")"
    if [[ -f "$HOSTS_FILE" ]] && [[ "$(cat "$HOSTS_FILE")" == "$want" ]]; then
        return 0
    fi
    tmp="$(mktemp "$HOSTS_DIR/.hosts.XXXXXX")"
    printf '%s\n' "$want" > "$tmp"
    chmod 644 "$tmp"
    mv -f "$tmp" "$HOSTS_FILE"
}

# portal_up IFACE IP - send ports 80 and 443 of the hotspot's address to
# Outpost's PORT (one nft transaction: the table is replaced as a whole)
portal_up() {
    local iface="$1" ip="$2" err rules
    if [[ "$PORTAL" == off ]]; then
        portal_down
        return 0
    fi
    if ! command -v nft >/dev/null 2>&1; then
        log "WARNING: nft not found: the captive portal's port 80 is not set up."
        return 0
    fi
    if [[ ! "$iface" =~ ^[A-Za-z0-9_.:-]{1,15}$ ]]; then
        log "WARNING: '$iface' is not an interface name: the captive portal's port 80 is not set up."
        return 0
    fi
    rules="table ip $NFT_TABLE {}
delete table ip $NFT_TABLE
table ip $NFT_TABLE {
    chain prerouting {
        type nat hook prerouting priority dstnat; policy accept;
        iifname \"$iface\" ip daddr $ip tcp dport { 80, 443 } redirect to :$PORT
    }
}"
    if ! err="$(printf '%s\n' "$rules" | nft -f - 2>&1)"; then
        log "ERROR: nft failed: $err"
        return 0
    fi
    log "Captive portal ($PORTAL): ports 80 and 443 of $ip on $iface go to Outpost on port $PORT."
}

# portal_down - no more redirect (the hotspot is down or the portal off)
portal_down() {
    command -v nft >/dev/null 2>&1 || return 0
    if nft list table ip "$NFT_TABLE" >/dev/null 2>&1; then
        nft delete table ip "$NFT_TABLE" 2>/dev/null || true
        log "Captive portal: ports 80 and 443 are no longer redirected."
    fi
}

# own_name - avahi already announces the host name itself: publishing the
# same name again would collide with it
own_name() {
    local host
    host="$(hostname -s 2>/dev/null | tr '[:upper:]' '[:lower:]')"
    [[ "$host" == "$NAME" ]]
}

up() {
    local iface="$1" ip="$2"
    [[ -n "$ip" ]] || ip="$(iface_ip "$iface")"
    [[ -n "$ip" ]] || ip="$DEFAULT_IP"
    if ! valid_ipv4 "$ip"; then
        log "ERROR: '$ip' is not an IPv4 address; nothing announced."
        exit 1
    fi
    write_hosts "$ip"
    portal_up "$iface" "$ip"
    if own_name; then
        log "The Pi's host name is already '$NAME': avahi announces $NAME.local itself."
        systemctl stop --no-block "$SERVICE" 2>/dev/null || true
    else
        printf 'HOTSPOT_FQDN=%s.local\nHOTSPOT_IP=%s\n' "$NAME" "$ip" > "$RUN_ENV"
        # restart: the address may have changed
        systemctl restart --no-block "$SERVICE"
    fi
    log "Hotspot '$CON' on $iface: $NAME.local is $ip."
}

down() {
    systemctl stop --no-block "$SERVICE" 2>/dev/null || true
    rm -f "$RUN_ENV"
    portal_down
    log "Hotspot '$CON' is down: $NAME.local is no longer announced."
}

# apply - bring the announcement in line with the hotspot's current state
apply() {
    local dev
    dev="$(nmcli -g GENERAL.DEVICES connection show --active "$CON" 2>/dev/null | head -n 1 || true)"
    if [[ -n "$dev" ]]; then
        up "$dev" ""
    else
        # the hosts file is only read while the hotspot runs; write it now
        # so the first start already answers
        write_hosts "$DEFAULT_IP"
        down
    fi
}

case "${1:-}" in
    --apply) apply; exit 0 ;;
esac

IFACE="${1:-}"
ACTION="${2:-}"
case "$ACTION" in
    up | down) ;;
    *) exit 0 ;;
esac
[[ "${CONNECTION_ID:-}" == "$CON" ]] || exit 0

if [[ "$ACTION" == up ]]; then
    # IP4_ADDRESS_0 is "10.42.0.1/24 0.0.0.0"
    addr="${IP4_ADDRESS_0:-}"
    addr="${addr%% *}"
    up "$IFACE" "${addr%%/*}"
else
    down
fi
