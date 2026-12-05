# Outpost OS image

The quickest way to a running Outpost on a Raspberry Pi: write the
**Outpost OS image** to a microSD card and start the Pi. The image is
Raspberry Pi OS Lite (64-bit) with Outpost and everything it needs already
on it. The first start installs Outpost **without internet**: nothing is
downloaded, ever, until you choose to update.

Use it for a Pi that will never see the internet, to set up many Pis the
same way, or just to skip the install steps.

## What you need

- A Raspberry Pi that runs 64-bit Raspberry Pi OS, see
  [Hardware](../01-overview/02-hardware.md).
- A microSD card of 8 GB or more (16 GB or more if maps and books stay
  on the card).
- A computer with [Raspberry Pi Imager](https://www.raspberrypi.com/software/)
  to write the card. This is the only step that needs internet, and it can
  happen anywhere.

## Get the image

Every release has the image attached on its GitHub page, as
`outpost-os-<version>-<commit>-arm64.img.xz`, with its SHA-256 checksum
and a signature:

```sh
sha256sum -c outpost-os-*.img.xz.sha256
# optional: the signature (cosign), made by this project's release workflow
cosign verify-blob --bundle outpost-os-*.img.xz.sigstore.json \
  --certificate-identity-regexp '^https://github.com/faebeee/offline-pi/\.github/workflows/os-image\.yml@refs/tags/v' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  outpost-os-*.img.xz
```

## Write the card

1. In Raspberry Pi Imager choose your Pi, then **Use custom** under
   Operating System and pick the `.img.xz` file, then the card. Not a
   `.zip`: a test build from GitHub Actions comes zipped, so unzip it
   first. Imager would write the compressed file inside a zip to the card
   as it is, and then reports "Operating system did not mount FAT32
   partition".
2. Imager asks whether to apply OS customisation. Use it to set your own
   login (user name and password, or an SSH key), the Wi-Fi country, the
   time zone and, if you have one, your home Wi-Fi. All of this is
   optional: Outpost runs without a login of yours. You need one to manage
   the Pi from a keyboard or over SSH.
3. Write the card.

### Settings for the first start (optional)

After writing, the card shows up on your computer as a drive called
**bootfs**. It holds `outpost.conf`, the settings for the first start.
Remove the `#` in front of a line to use it. Everything has a default, so
you can skip this.

| Setting | Default | What it does |
|---|---|---|
| `MODULES` | `maps,knowledge,network` | The modules to install. |
| `DATA_DIR` | the card | Where the data goes (e.g. a USB SSD mounted at boot). |
| `PORT` | `8080` | The web app's port. |
| `WIFI_COUNTRY` | Imager's | The Wi-Fi country (two letters). The Pi's Wi-Fi stays off without one. |
| `HOTSPOT` | `on` | The Pi opens its own Wi-Fi when it has no other. |
| `HOTSPOT_SSID` / `HOTSPOT_PASSWORD` | `Outpost` / random | The hotspot's name and password. |
| `HOTSPOT_NAME` | `outpost` | Devices on the hotspot open `http://<name>.local`. |
| `PORTAL` | `popup` | Phones joining the hotspot show Outpost by themselves (`popup`), stay quiet (`quiet`) or nothing (`off`). |
| `WIFI_SSID` / `WIFI_PASSWORD` | none | A Wi-Fi the Pi joins when it is in range, instead of the hotspot. |

The passwords are removed from `outpost.conf` once the first start has
used them.

## The first start

Put the card in the Pi and switch it on. The first start takes a few
minutes. A screen connected to the Pi shows the progress. Outpost then:

1. installs itself (the same steps as `./install.sh`, without questions:
   [Install](01-install.md)),
2. sets up the hotspot and its name (unless `HOTSPOT=off`), and the
   Network module's helper,
3. starts, and from then on starts by itself at every boot.

The Pi joins a Wi-Fi it knows (from Imager or `WIFI_SSID`) when it is in
range. Otherwise it opens the hotspot.

Then it writes **how to open Outpost** to `outpost-setup.txt` on the boot
partition, and shows the same before the login prompt on a screen:

- the hotspot's name and password (when it made a random one),
- the addresses, e.g. `http://outpost.local` on the hotspot,
- the **setup code** for creating the admin account.

Without a screen, set `HOTSPOT_PASSWORD` in `outpost.conf` before the
first start, so you know it. Then join the hotspot and open
`http://outpost.local`. Outpost shows a field for the setup code, which
you read with `outpost users setup-code` over SSH. Or switch the Pi off
once it is up (about ten minutes), put the card into your computer and
open `outpost-setup.txt`.

Open Outpost from a phone or laptop and create the admin account with the
setup code, as described in [Install](01-install.md#first-start).

If the first start fails, `outpost-setup.txt` says so, with the end of the
log (`/var/log/outpost-firstboot.log` on the Pi). It is tried again at the
next start.

## On the Pi

Outpost runs as its own account, `outpost`, without a login. It is in
`/home/outpost/outpost` and its data in `/home/outpost/outpost/data`
(or `DATA_DIR`). It runs [without containers](01-install.md#without-containers).

Log in with the account you set in Imager and use the `outpost` command
(it asks for `sudo`). It runs Outpost's scripts as the `outpost` account:

```sh
outpost status                  # ./manage.sh status
outpost logs
outpost users setup-code        # the setup code again, while no account exists
outpost users reset-password NAME
outpost install                 # ./install.sh: add or remove modules, move the data
outpost update                  # ./update.sh: the newest release (needs internet)
outpost start | stop            # all of Outpost
outpost setup                   # how to open Outpost (outpost-setup.txt)
outpost help
```

Everything else from [Everyday commands](../04-operations/01-everyday-commands.md)
works the same way: `outpost <command>` instead of `./manage.sh <command>`.

## What is on the image

- Raspberry Pi OS Lite (64-bit), with the packages the install and the
  host helpers would otherwise download (git, iw, nftables, avahi, ...).
- Outpost at the release's commit, as a Git clone (so `outpost update`
  works later), already built, with its own Node.js and the modules' tools
  (pmtiles, kiwix-serve).
- The map fonts and sprites, so maps show their labels without internet.

Not on the image: map regions and books (download them on a Pi with
internet, or copy them from another outpost with
[Sync](../03-modules/15-sync.md)), and anything that is per device. Every
device creates its own accounts, certificate authority and identity at
its first start, so two Pis written from the same image are two different
outposts.

Building the image yourself: `image/README.md` in the project.
