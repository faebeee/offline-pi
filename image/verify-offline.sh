#!/usr/bin/env bash
# image/verify-offline.sh - runs inside the built image with its network cut
# off (image/build-image.sh: unshare --net + chroot, as root): proves the
# first start needs no internet. Every package the install and the host
# helpers would fetch is installed, and the very code the install runs
# (Node, the tools, the build: lib/runtime.sh) finds everything in place
# with OUTPOST_OFFLINE_INSTALL=true, which refuses any download.
set -euo pipefail

STAGE=/tmp/outpost-image
: "${OUTPOST_USER:?}"
HOME_DIR="/home/$OUTPOST_USER"
CHECKOUT="$HOME_DIR/outpost"
failed=0

ok() { printf '\033[1;32m\xe2\x9c\x94\033[0m %s\n' "$*"; }
fail() { printf '\033[1;31m[error]\033[0m %s\n' "$*" >&2; failed=1; }

# the check means nothing with a network
if curl -fsS -m 5 -o /dev/null https://downloads.raspberrypi.com/ 2>/dev/null; then
  fail "The network is reachable here: the check must run without one."
  exit 1
fi
ok "No network"

read -r -a packages <<<"$(sed -n 's/^APT_PACKAGES=//p' "$STAGE/image.lock")"
for p in "${packages[@]}"; do
  status="$(dpkg-query -W -f='${Status}' "$p" 2>/dev/null || true)"
  [[ "$status" == "install ok installed" ]] || fail "Package $p is missing."
done
ok "Packages: ${packages[*]}"
for c in git curl tar nmcli iw nft avahi-publish rsync runuser loginctl systemctl; do
  command -v "$c" >/dev/null 2>&1 || fail "Command $c is missing."
done
[[ -d /usr/share/ieee-data ]] || fail "/usr/share/ieee-data is missing (Network's vendor list)."

id "$OUTPOST_USER" >/dev/null 2>&1 || fail "No $OUTPOST_USER account."
for f in /usr/local/sbin/outpost-firstboot /usr/local/bin/outpost /etc/systemd/system/outpost-firstboot.service; do
  [[ -e "$f" ]] || fail "$f is missing."
done
[[ -L /etc/systemd/system/multi-user.target.wants/outpost-firstboot.service ]] || fail "outpost-firstboot.service is not enabled."
[[ -f "$CHECKOUT/offline/maps-assets/fonts/Noto Sans Regular/0-255.pbf" ]] || fail "The map fonts are missing."
[[ -f "$CHECKOUT/offline/maps-assets/sprites/light.json" ]] || fail "The map sprites are missing."
[[ -f "$CHECKOUT/.env" ]] && fail "The image has a .env: every device must make its own at the first start."
[[ -d "$CHECKOUT/data" ]] && fail "The image has a data folder: every device must start with none (accounts, certificates, identity)."

# the install's own steps, downloads refused (lib/runtime.sh: runtime_offline)
out="$(cd "$CHECKOUT" && runuser -u "$OUTPOST_USER" -- /usr/bin/env -i HOME="$HOME_DIR" USER="$OUTPOST_USER" \
  LANG=C.UTF-8 PATH=/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin OUTPOST_OFFLINE_INSTALL=true \
  /bin/bash -c '
    set -euo pipefail
    ROOT_DIR="$PWD"
    source lib/common.sh; source lib/modules.sh; source lib/autostart.sh; source lib/runtime.sh
    runtime_supported
    runtime_install_node
    runtime_install_all_tools
    runtime_build
    "$(runtime_node)" --version
    "$RUNTIME_DIR/bin/pmtiles" version >/dev/null 2>&1 || "$RUNTIME_DIR/bin/pmtiles" --help >/dev/null 2>&1
    "$RUNTIME_DIR/bin/kiwix-manage" --version >/dev/null 2>&1 || "$RUNTIME_DIR/bin/kiwix-serve" --version >/dev/null 2>&1
    [[ -f apps/core/dist/main.js && -f apps/web/dist/index.html ]]
  ' 2>&1)" || { printf '%s\n' "$out" >&2; fail "The install would not run offline (above)."; }
[[ $failed -eq 0 ]] && ok "Node $(tail -n 1 <<<"$out"), the tools and the build are in place: nothing to download"

exit "$failed"
