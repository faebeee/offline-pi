#!/usr/bin/env bash
# image/chroot-setup.sh - runs inside the image being built (chroot, as
# root, with internet), started by image/build-image.sh with the payload in
# /tmp/outpost-image: the packages, the outpost account, the checkout with
# Node, the tools and the build (prepare-outpost.sh), the first start
# (files/outpost-firstboot) and the `outpost` command.
#
# Environment: OUTPOST_USER, OUTPOST_COMMIT, OUTPOST_REPO, OUTPOST_VERSION.
set -euo pipefail

STAGE=/tmp/outpost-image
: "${OUTPOST_USER:?}" "${OUTPOST_COMMIT:?}" "${OUTPOST_REPO:?}" "${OUTPOST_VERSION:?}"
HOME_DIR="/home/$OUTPOST_USER"
CHECKOUT="$HOME_DIR/outpost"
BOOT_DIR=/boot/firmware
[[ -d "$BOOT_DIR" ]] || BOOT_DIR=/boot

step() { printf '\033[1;34m[image]\033[0m %s\n' "$*"; }

# as_outpost CMD... - CMD as the outpost account, in the checkout.
as_outpost() {
  (cd "$CHECKOUT" && runuser -u "$OUTPOST_USER" -- /usr/bin/env -i HOME="$HOME_DIR" USER="$OUTPOST_USER" \
    LOGNAME="$OUTPOST_USER" LANG=C.UTF-8 PATH=/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin "$@")
}

# services must not start inside the chroot (apt's postinst scripts)
printf '#!/bin/sh\nexit 101\n' >/usr/sbin/policy-rc.d
chmod 755 /usr/sbin/policy-rc.d
trap 'rm -f /usr/sbin/policy-rc.d' EXIT

# ----------------------------------------------------------------- packages --
step "Packages: everything the install and the host helpers would fetch"
read -r -a packages <<<"$(sed -n 's/^APT_PACKAGES=//p' "$STAGE/image.lock")"
apt-get update -qq
apt-get install -y -qq --no-install-recommends "${packages[@]}"
# nftables' own service would flush NetworkManager's hotspot rules: off
# (host/network-guard uses the nft command only)
systemctl disable nftables.service >/dev/null 2>&1 || true

# ----------------------------------------------------------------- account --
# A system-like account with its own uid range (2000+): the login account
# Raspberry Pi Imager creates keeps 1000, and logs go to its own journal.
step "The $OUTPOST_USER account"
if ! id "$OUTPOST_USER" >/dev/null 2>&1; then
  useradd --create-home --home-dir "$HOME_DIR" --shell /usr/sbin/nologin \
    --user-group -K UID_MIN=2000 -K UID_MAX=2999 -K GID_MIN=2000 -K GID_MAX=2999 \
    --comment "Outpost" "$OUTPOST_USER"
fi
passwd -l "$OUTPOST_USER" >/dev/null
# the Pi's firmware interface (/dev/vcio*: voltages, throttling)
usermod -aG video "$OUTPOST_USER"
chmod 750 "$HOME_DIR"

# ---------------------------------------------------------------- checkout --
step "The checkout ($OUTPOST_COMMIT)"
rm -rf "$CHECKOUT"
mv "$STAGE/outpost" "$CHECKOUT"
mkdir -p "$CHECKOUT/offline"
mv "$STAGE/maps-assets" "$CHECKOUT/offline/maps-assets"
chown -R "$OUTPOST_USER:$OUTPOST_USER" "$CHECKOUT"
# a branch with an upstream, like get.sh's clone: update.sh fetches from
# OUTPOST_REPO (origin/main is the image's commit until the first fetch)
as_outpost git remote set-url origin "$OUTPOST_REPO"
as_outpost git checkout --quiet -B main "$OUTPOST_COMMIT"
as_outpost git update-ref refs/remotes/origin/main "$OUTPOST_COMMIT"
as_outpost git branch --quiet --set-upstream-to=origin/main main

step "Node, the modules' tools and the build (as $OUTPOST_USER)"
install -m 755 "$STAGE/prepare-outpost.sh" "$HOME_DIR/.prepare-outpost.sh"
as_outpost "$HOME_DIR/.prepare-outpost.sh"
rm -f "$HOME_DIR/.prepare-outpost.sh"
rm -rf "$HOME_DIR/.npm" "$HOME_DIR/.cache" "$CHECKOUT/.turbo" /root/.npm

# ------------------------------------------------------ first start, command --
step "The first start and the outpost command"
install -d -m 755 /usr/local/sbin /usr/local/bin /var/lib/outpost-image
install -m 755 "$STAGE/files/outpost-firstboot" /usr/local/sbin/outpost-firstboot
install -m 755 "$STAGE/files/outpost" /usr/local/bin/outpost
install -m 644 "$STAGE/files/outpost-firstboot.service" /etc/systemd/system/outpost-firstboot.service
# the settings people may edit on the card before the first start
install -m 644 "$STAGE/files/outpost.conf" "$BOOT_DIR/outpost.conf"
systemctl enable outpost-firstboot.service >/dev/null
# what the image is (outpost-firstboot, Diagnostics)
cat >/etc/outpost-image <<EOF
OUTPOST_VERSION=$OUTPOST_VERSION
OUTPOST_COMMIT=$OUTPOST_COMMIT
BUILT=$(date -u +%Y-%m-%dT%H:%M:%SZ)
EOF

# ------------------------------------------------------------------ tidying --
step "Tidying up"
apt-get clean
rm -rf /var/lib/apt/lists/*
