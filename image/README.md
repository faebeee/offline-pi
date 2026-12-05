# Outpost OS image

`image/` builds the **Outpost OS image**: Raspberry Pi OS Lite (64-bit) with
Outpost and everything its install needs already on it, so a new device
installs Outpost at its first start **without internet**. User guide:
[docs/02-installation/05-os-image.md](../docs/02-installation/05-os-image.md).
CI builds one for every release tag (`.github/workflows/os-image.yml`,
called by `images.yml` after the GitHub Release) and attaches it to the
release. It also builds one for **every push to `main`**: the run's
artifact `outpost-os-<commit>` (Actions > os-image > the run > Artifacts,
kept 3 days) holds the `.img.xz`, its SHA-256 and its signature, to try a
change on a Pi without a release. GitHub delivers an artifact as a
`.zip`: **unzip it first** and give Imager the `.img.xz` inside. Imager
opens a zip too, but would write the still-compressed `.img.xz` in it to
the card as it is (no partitions: "Operating system did not mount FAT32
partition"). Its clone is on `main` at that commit,
so `outpost update` on it moves to the newest release only once one is
newer.

```sh
sudo image/build-image.sh            # -> image/out/outpost-os-<version>-<commit>-arm64.img.xz
sudo image/build-image.sh --help     # --ref, --repo, --out, --work, --no-compress, ...
```

Linux, as root. On arm64 (a Pi, an arm64 runner, Podman on an Apple
silicon Mac: a `--privileged` Debian container with `-v /dev:/dev`) it runs
natively in about 15 minutes. Elsewhere it needs QEMU's aarch64 emulation
(`qemu-user-static`, `binfmt-support`) and takes much longer. Needs about
10 GB in `--work` (a loop device: a local disk, not a shared folder).

## Files

```
image.lock                 base image (URL, SHA-256), map fonts (commit, SHA-256), apt packages
build-image.sh             host side: download, unpack, grow, mount, chroot, check, shrink, xz
chroot-setup.sh            in the image (root, online): packages, the outpost account,
                           the checkout, the first start, the outpost command
prepare-outpost.sh         in the image (outpost): Node, every module's tools, the build
verify-offline.sh          in the image, network cut off (unshare --net): the first start
                           needs nothing from the internet
files/outpost-firstboot    -> /usr/local/sbin: the first start (root)
files/outpost-firstboot.service -> /etc/systemd/system, enabled
files/outpost              -> /usr/local/bin: Outpost's scripts as the outpost account
files/outpost.conf         -> the boot partition: settings for the first start
```

## How it works

**Build** (`build-image.sh`): the pinned base image is downloaded once
into `image/.cache/` and checked against its SHA-256 (as are the map
fonts). It is unpacked into `image/.work/`, its root partition grown by
`--extra-mb`, and both partitions mounted (`/boot/firmware` too). Then
`chroot-setup.sh` runs in it:

- `APT_PACKAGES` from `image.lock`: everything `install.sh`, the Network
  module (`iw`, `ieee-data`) and the host helpers (`nftables`, `avahi`)
  would otherwise install with apt at the first start.
- The account `outpost` (uid 2000+, no password, no login shell, group
  `video` for the firmware interface). Imager's login account keeps uid
  1000.
- `/home/outpost/outpost`: a clone of the commit with its history and
  tags, on `main` with `origin/main` as upstream and origin `--repo`,
  like `get.sh` makes it, so `update.sh` works later. The map fonts and
  sprites go to `offline/maps-assets/`, where `maps_configure` copies
  them from (as from an install package).
- `prepare-outpost.sh` as `outpost`: `.runtime/` with Node and **every**
  module's tools (`runtime_install_all_tools`: the modules are chosen on
  the device), then `npm ci` and the build (`runtime_build`, which writes
  `build.stamp`).
- The first start's script and service, the `outpost` command,
  `outpost.conf` on the boot partition, `/etc/outpost-image`.

Then `verify-offline.sh` runs in the image **without a network**
(`unshare --net`): every package is installed, and the install's own
functions (`runtime_install_node`, `runtime_install_all_tools`,
`runtime_build`) run with `OUTPOST_OFFLINE_INSTALL=true`, which makes
any download fail (`runtime_offline` in `lib/runtime.sh`). It also checks
that the image has no `.env` and no data folder. A build that would
need the internet on the device fails here.

Finally: `/etc/fake-hwclock.data` set to the build time (a Pi without a
clock starts from it), freed blocks trimmed, the root file system shrunk
to its contents plus 512 MB (Raspberry Pi OS grows it to the card at the
first start), `xz`.

**First start** (`outpost-firstboot`, `outpost-firstboot.service`, until
`/var/lib/outpost-image/firstboot.done` exists; log in
`/var/log/outpost-firstboot.log` and on the console):

1. `outpost.conf` from the boot partition, read with an allow-list of
   keys and every value checked (never sourced).
2. The Wi-Fi country (`raspi-config nonint`), `rfkill unblock wifi`.
3. Lingering for `outpost` and its systemd user manager.
4. `.env` from `.env.example` with `OUTPOST_RUNTIME=processes`, `MODULES`,
   `PORT`, `OUTPOST_DATA_DIR`, `NETWORK_IFACE`.
5. `./install.sh --yes --processes` as `outpost`, with
   `OUTPOST_OFFLINE_INSTALL=true` (no download, see above) and
   `OUTPOST_HOST_HELPERS=external` (the Network hooks don't ask for sudo:
   the account has none). Everything it would fetch is there, so it only
   writes `.env`, makes the data folders, copies the map fonts, writes and
   enables `outpost.service` and starts core. Core creates this device's
   accounts file, setup code, certificate authority and instance id.
6. As root, from the checkout's `host/`: the hotspot fallback (its
   `/etc/hotspot-fallback.env` from `outpost.conf`, a random password
   otherwise; with no `WIFI_SSID` it keeps Imager's Wi-Fi), the hotspot
   name and captive portal, the Network guard. `hotspot-fallback.service`
   is started at once.
7. The passwords are removed from `outpost.conf`; `outpost-setup.txt` (boot
   partition) and `/etc/issue.d/outpost.issue` (before the console login)
   say where to open Outpost, the hotspot's password if it was made up, and
   the setup code.

A failed first start writes the end of its log to `outpost-setup.txt` and
runs again at the next boot (every step can be repeated).

**Afterwards**: `outpost <command>` (`files/outpost`, via sudo) runs
`manage.sh`, `install.sh`, `update.sh`, `start.sh`, `stop.sh` and
`uninstall.sh` as `outpost` with its user manager, and then, after
`install` and `update`, reinstalls the host helpers as root
(`outpost-firstboot --host-helpers`, keeping their settings). The few
`manage.sh network` commands that need root go straight to the helpers.

## Updating what the image is built from

- **Base image**: the newest folder under
  `https://downloads.raspberrypi.com/raspios_lite_arm64/images/`, its
  `.img.xz` URL and the SHA-256 from the `.sha256` next to it, into
  `image.lock`.
- **Map fonts**: a commit of `protomaps/basemaps-assets` and the SHA-256
  of `https://github.com/protomaps/basemaps-assets/archive/<commit>.tar.gz`.
- **Node, pmtiles, kiwix-tools**: `tools.lock`, as for process mode.
- **A new apt package** the install or a host helper needs: add it to
  `APT_PACKAGES`; `verify-offline.sh` checks every one of them.

## Testing

The offline check runs in every build. To try a built image without a Pi,
boot its root file system in a container with no network: on a Linux
machine (or an arm64 Linux VM) with `systemd-container`:

```sh
sudo losetup --find --show --partscan image/out/outpost-os-*.img   # --no-compress build
sudo mount /dev/loopXp2 /mnt/outpost && sudo mount /dev/loopXp1 /mnt/outpost/boot/firmware
sudo systemd-nspawn --boot --private-network -D /mnt/outpost
# in it: journalctl -fu outpost-firstboot, then cat /boot/firmware/outpost-setup.txt
```

The Wi-Fi parts (hotspot, country) do nothing there; everything else is
the first start as on a Pi.
