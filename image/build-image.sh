#!/usr/bin/env bash
# image/build-image.sh - build the Outpost OS image: Raspberry Pi OS Lite
# (64-bit) with Outpost and everything it needs already on it, so a new
# device installs it at its first start without internet (image/README.md).
#
#   sudo image/build-image.sh [--ref REF] [--repo URL] [--out DIR]
#                             [--extra-mb MB] [--no-compress] [--keep-work]
#     --ref REF       the commit to put on the image (default: HEAD)
#     --repo URL      the clone's origin, where update.sh fetches releases
#                     (default: this checkout's origin if it is https,
#                     else the project's GitHub repository)
#     --out DIR       where the image goes (default: image/out)
#     --work DIR      where it is unpacked and built (default: image/.work;
#                     about 10 GB, on a local disk: it is a loop device)
#     --extra-mb MB   room added to the base image for the build (default 6144;
#                     the image is shrunk to what it needs afterwards)
#     --no-compress   leave the .img uncompressed (faster, for testing)
#     --keep-work     keep image/.work (the unpacked image) after a failure
#
# Linux only, as root (loop devices, mounts, chroot). On arm64 (a Pi, an
# arm64 CI runner) everything runs natively; elsewhere it needs QEMU's
# aarch64 emulation registered with binfmt (Debian/Ubuntu:
# apt-get install qemu-user-static binfmt-support), which is much slower.
# Needs the internet: the base image, the packages, Node and the tools, npm.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

# shellcheck source=lib/common.sh
source "$ROOT_DIR/lib/common.sh"

LOCK="$SCRIPT_DIR/image.lock"
CACHE_DIR="$SCRIPT_DIR/.cache"
WORK_DIR="$SCRIPT_DIR/.work"
OUT_DIR="$SCRIPT_DIR/out"
DEFAULT_REPO="https://github.com/faebeee/offline-pi.git"
# the account Outpost runs as on the image (image/files/outpost-firstboot)
OUTPOST_USER=outpost

REF=HEAD
REPO=""
EXTRA_MB=6144
COMPRESS=true
KEEP_WORK=false
usage() { sed -n '2,24p' "$0" | sed 's/^# \{0,1\}//'; }
while [[ $# -gt 0 ]]; do
  case "$1" in
    --ref) [[ $# -ge 2 ]] || { usage >&2; exit 1; }; REF="$2"; shift 2 ;;
    --repo) [[ $# -ge 2 ]] || { usage >&2; exit 1; }; REPO="$2"; shift 2 ;;
    --out) [[ $# -ge 2 ]] || { usage >&2; exit 1; }; OUT_DIR="$2"; shift 2 ;;
    --work) [[ $# -ge 2 ]] || { usage >&2; exit 1; }; WORK_DIR="$2"; shift 2 ;;
    --extra-mb) [[ $# -ge 2 && "$2" =~ ^[0-9]+$ ]] || { usage >&2; exit 1; }; EXTRA_MB="$2"; shift 2 ;;
    --no-compress) COMPRESS=false; shift ;;
    --keep-work) KEEP_WORK=true; shift ;;
    -h|--help) usage; exit 0 ;;
    *) log_error "Unknown option: $1 (see image/build-image.sh --help)"; exit 1 ;;
  esac
done

# lock_value KEY - a value of image.lock (read, never sourced).
lock_value() {
  local v
  v="$(sed -n "s/^${1}=//p" "$LOCK" | head -n 1)"
  if [[ -z "$v" ]]; then
    log_error "image.lock has no $1."
    exit 1
  fi
  printf '%s\n' "$v"
}

sha256_file() { sha256sum "$1" | awk '{print $1}'; }

# src_git ARGS... - git on this checkout; run as root (sudo) on a checkout
# another account owns, so it is named safe for this call.
src_git() { git -c safe.directory="$ROOT_DIR" -C "$ROOT_DIR" "$@"; }

# ------------------------------------------------------------------ checks --

if [[ "$(uname -s)" != Linux ]]; then
  log_error "The image is built on Linux (loop devices and a chroot); on a Mac use a Linux VM."
  exit 1
fi
if [[ $EUID -ne 0 ]]; then
  log_error "Run it as root: sudo image/build-image.sh"
  exit 1
fi
missing=()
for tool in curl xz sha256sum losetup sfdisk partx e2fsck resize2fs dumpe2fs mount umount chroot unshare git truncate tar fstrim udevadm; do
  has_cmd "$tool" || missing+=("$tool")
done
if [[ ${#missing[@]} -gt 0 ]]; then
  log_error "Missing tools: ${missing[*]} (Debian/Ubuntu: apt-get install curl xz-utils fdisk e2fsprogs util-linux git udev)."
  exit 1
fi
case "$(uname -m)" in
  aarch64|arm64) ;;
  *)
    if [[ ! -e /proc/sys/fs/binfmt_misc/qemu-aarch64 ]]; then
      log_error "This is $(uname -m): building an arm64 image here needs QEMU's aarch64 emulation (apt-get install qemu-user-static binfmt-support)."
      exit 1
    fi
    log_warn "Building through QEMU emulation: expect an hour or more (an arm64 machine takes minutes)."
    ;;
esac

COMMIT="$(src_git rev-parse --verify "$REF^{commit}")"
if [[ -n "$(src_git status --porcelain --untracked-files=no)" ]]; then
  log_warn "This checkout has uncommitted changes: the image gets commit ${COMMIT:0:7} without them (image/ itself is used as it is now)."
fi
if [[ -z "$REPO" ]]; then
  REPO="$(src_git remote get-url origin 2>/dev/null || true)"
  [[ "$REPO" == https://* ]] || REPO="$DEFAULT_REPO"
fi
VERSION="$(src_git show "$COMMIT:package.json" | sed -n 's/^  "version": "\([^"]*\)".*/\1/p' | head -n 1)"
NAME="outpost-os-${VERSION:-dev}-${COMMIT:0:7}-arm64"
log_info "Building $NAME (commit ${COMMIT:0:7}, updates from $REPO)"

# ------------------------------------------------------------- downloads --

# fetch_cached URL SHA256 FILE - URL into the cache, checked; kept for the next build.
fetch_cached() {
  local url="$1" want="$2" file="$3"
  if [[ -f "$file" && "$(sha256_file "$file")" == "$want" ]]; then
    log_ok "$(basename "$file") (cached)"
    return 0
  fi
  log_info "Downloading $url"
  rm -f "$file.part"
  curl -fL --retry 3 --connect-timeout 20 -o "$file.part" "$url"
  if [[ "$(sha256_file "$file.part")" != "$want" ]]; then
    rm -f "$file.part"
    log_error "Checksum mismatch for $url: not used."
    exit 1
  fi
  mv "$file.part" "$file"
  log_ok "$(basename "$file") (checksum verified)"
}

mkdir -p "$CACHE_DIR" "$OUT_DIR"
BASE_URL="$(lock_value BASE_IMAGE_URL)"
BASE_XZ="$CACHE_DIR/$(basename "$BASE_URL")"
fetch_cached "$BASE_URL" "$(lock_value BASE_IMAGE_SHA256)" "$BASE_XZ"
ASSETS_COMMIT="$(lock_value BASEMAPS_ASSETS_COMMIT)"
ASSETS_TGZ="$CACHE_DIR/basemaps-assets-$ASSETS_COMMIT.tar.gz"
fetch_cached "https://github.com/protomaps/basemaps-assets/archive/$ASSETS_COMMIT.tar.gz" \
  "$(lock_value BASEMAPS_ASSETS_SHA256)" "$ASSETS_TGZ"

# ------------------------------------------------------------ work image --

IMG="$WORK_DIR/$NAME.img"
ROOTFS="$WORK_DIR/rootfs"
LOOP=""
RESOLV_SAVED=false

# kill_chroot_procs - anything still running inside the image (a build
# daemon, gpg-agent) holds its mounts.
kill_chroot_procs() {
  local p root
  [[ -d "$ROOTFS" ]] || return 0
  root="$(cd "$ROOTFS" && pwd -P)"
  for p in /proc/[0-9]*; do
    [[ "$(readlink "$p/root" 2>/dev/null)" == "$root" ]] && kill -KILL "${p#/proc/}" 2>/dev/null || true
  done
  return 0
}

unmount_all() {
  kill_chroot_procs
  if [[ -d "$ROOTFS" ]] && findmnt -R "$ROOTFS" >/dev/null 2>&1; then
    umount -R "$ROOTFS" 2>/dev/null || { sleep 2; umount -R -l "$ROOTFS"; }
  fi
}

cleanup() {
  local rc=$?
  set +e
  if [[ "$RESOLV_SAVED" == true && -d "$ROOTFS/etc" ]]; then
    restore_resolv
  fi
  unmount_all
  [[ -n "$LOOP" ]] && losetup -d "$LOOP" 2>/dev/null
  if [[ $rc -ne 0 ]]; then
    log_error "The image was not built (see above)."
    if [[ "$KEEP_WORK" != true ]]; then rm -rf "$WORK_DIR"; fi
  fi
  exit "$rc"
}
trap cleanup EXIT

# attach - IMG on a loop device with its partitions (LOOP, ${LOOP}p1/p2).
attach() {
  LOOP="$(losetup --find --show --partscan "$IMG")"
  udevadm settle || true
  local i
  for i in $(seq 1 20); do
    [[ -b "${LOOP}p2" ]] && return 0
    sleep 0.5
  done
  log_error "No partitions on $LOOP."
  exit 1
}
detach() {
  losetup -d "$LOOP"
  LOOP=""
}

rm -rf "$WORK_DIR"
mkdir -p "$ROOTFS"
log_info "Unpacking the base image"
xz -dc "$BASE_XZ" >"$IMG"
# room for the build: the root partition (2) grows to the end of the file
truncate -s "+${EXTRA_MB}M" "$IMG"
printf ',+\n' | sfdisk --quiet --no-reread --no-tell-kernel -N 2 "$IMG"
attach
e2fsck -fy "${LOOP}p2" >/dev/null || [[ $? -le 1 ]]
resize2fs "${LOOP}p2" >/dev/null

mount "${LOOP}p2" "$ROOTFS"
BOOT_MNT="$ROOTFS/boot/firmware"
[[ -d "$BOOT_MNT" ]] || BOOT_MNT="$ROOTFS/boot"
mount "${LOOP}p1" "$BOOT_MNT"
mount -t proc proc "$ROOTFS/proc"
mount -t sysfs sys "$ROOTFS/sys"
mount --bind /dev "$ROOTFS/dev"
mount --bind /dev/pts "$ROOTFS/dev/pts"

# name resolution for apt and npm inside the chroot, put back at the end
restore_resolv() {
  rm -f "$ROOTFS/etc/resolv.conf"
  if [[ -e "$ROOTFS/etc/resolv.conf.outpost-build" || -L "$ROOTFS/etc/resolv.conf.outpost-build" ]]; then
    mv "$ROOTFS/etc/resolv.conf.outpost-build" "$ROOTFS/etc/resolv.conf"
  fi
  RESOLV_SAVED=false
}
if [[ -e "$ROOTFS/etc/resolv.conf" || -L "$ROOTFS/etc/resolv.conf" ]]; then
  mv "$ROOTFS/etc/resolv.conf" "$ROOTFS/etc/resolv.conf.outpost-build"
fi
RESOLV_SAVED=true
cat /etc/resolv.conf >"$ROOTFS/etc/resolv.conf"

# ------------------------------------------------------------- the payload --

STAGE="$ROOTFS/tmp/outpost-image"
mkdir -p "$STAGE"
cp "$SCRIPT_DIR/chroot-setup.sh" "$SCRIPT_DIR/prepare-outpost.sh" "$SCRIPT_DIR/verify-offline.sh" "$LOCK" "$STAGE/"
cp -R "$SCRIPT_DIR/files" "$STAGE/files"
# the checkout: the whole history and the tags, so update.sh works later
git -c safe.directory="$ROOT_DIR" clone --quiet --no-local --no-checkout "$ROOT_DIR" "$STAGE/outpost"
# the map fonts and sprites as an install package brings them
# (offline/maps-assets, copied into the maps folder by maps_configure)
mkdir -p "$STAGE/assets"
tar -xzf "$ASSETS_TGZ" -C "$STAGE/assets" --strip-components=1 \
  --wildcards '*/fonts/*' '*/sprites/v4/*'
mkdir -p "$STAGE/maps-assets"
mv "$STAGE/assets/fonts" "$STAGE/maps-assets/fonts"
mv "$STAGE/assets/sprites/v4" "$STAGE/maps-assets/sprites"
rm -rf "$STAGE/assets"
chmod -R a+rX "$STAGE"

# in_chroot CMD... - run CMD in the image with a clean environment.
in_chroot() {
  chroot "$ROOTFS" /usr/bin/env -i HOME=/root LANG=C.UTF-8 LC_ALL=C.UTF-8 \
    PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    DEBIAN_FRONTEND=noninteractive \
    OUTPOST_USER="$OUTPOST_USER" OUTPOST_COMMIT="$COMMIT" OUTPOST_REPO="$REPO" \
    OUTPOST_VERSION="${VERSION:-dev}" "$@"
}

log_info "Setting up the image (packages, the outpost account, Node, the tools, the build)"
in_chroot /bin/bash /tmp/outpost-image/chroot-setup.sh
kill_chroot_procs

log_info "Checking that the first start needs no internet (network cut off)"
unshare --net chroot "$ROOTFS" /usr/bin/env -i HOME=/root LANG=C.UTF-8 LC_ALL=C.UTF-8 \
  PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
  OUTPOST_USER="$OUTPOST_USER" /bin/bash /tmp/outpost-image/verify-offline.sh
kill_chroot_procs

# ------------------------------------------------------------- finishing --

rm -rf "$STAGE"
restore_resolv
# the clock of a Pi without RTC starts from here (fake-hwclock): not before
# this build, so certificates core makes at the first start are valid
date -u '+%Y-%m-%d %H:%M:%S' >"$ROOTFS/etc/fake-hwclock.data"
# freed blocks become holes in the image file (compresses to nothing)
fstrim "$ROOTFS" >/dev/null 2>&1 || true
unmount_all

# shrink the root file system to what it holds plus some room; Raspberry
# Pi OS grows it to the whole card at the first start
log_info "Shrinking the image"
e2fsck -fy "${LOOP}p2" >/dev/null || [[ $? -le 1 ]]
resize2fs -M "${LOOP}p2" >/dev/null 2>&1
block_size="$(dumpe2fs -h "${LOOP}p2" 2>/dev/null | awk -F: '/^Block size/ {gsub(/ /, "", $2); print $2}')"
block_count="$(dumpe2fs -h "${LOOP}p2" 2>/dev/null | awk -F: '/^Block count/ {gsub(/ /, "", $2); print $2}')"
fs_bytes=$(( block_size * block_count + 512 * 1024 * 1024 ))
fs_bytes=$(( (fs_bytes + 4194303) / 4194304 * 4194304 ))
resize2fs "${LOOP}p2" "$(( fs_bytes / 1024 ))K" >/dev/null
detach
start="$(partx -g -o START -n 2 "$IMG" | tr -d ' ')"
printf '%s,%s\n' "$start" "$(( fs_bytes / 512 ))" | sfdisk --quiet --no-reread --no-tell-kernel -N 2 "$IMG"
truncate -s "$(( (start + fs_bytes / 512) * 512 ))" "$IMG"

if [[ "$COMPRESS" == true ]]; then
  log_info "Compressing (xz)"
  xz -T0 -6 -f "$IMG"
  mv -f "$IMG.xz" "$OUT_DIR/$NAME.img.xz"
  (cd "$OUT_DIR" && sha256sum "$NAME.img.xz" >"$NAME.img.xz.sha256")
  log_ok "$OUT_DIR/$NAME.img.xz ($(du -h "$OUT_DIR/$NAME.img.xz" | awk '{print $1}'))"
else
  mv -f "$IMG" "$OUT_DIR/$NAME.img"
  log_ok "$OUT_DIR/$NAME.img"
fi
rm -rf "$WORK_DIR"
printf '%s\n' "$NAME" >"$OUT_DIR/latest-name"
