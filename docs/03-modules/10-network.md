# Network

Network shows who is on the Pi's Wi-Fi hotspot and lets you block a
device. Open it with Network in the module nav (`/network`). Switching the
hotspot itself is not in the web app: that is done on the Pi (see
[Switching the hotspot on and off](#switching-the-hotspot-on-and-off)).

The hotspot is the Wi-Fi network the Pi opens when its preferred Wi-Fi is
not in range (see
[Network and hotspot](../02-installation/03-network-and-hotspot.md#wi-fi-hotspot-fallback)). Everyone who joins it can
use Outpost, so this screen tells you who that is.

## The screen

The context line shows the hotspot's name and channel, how many devices
are connected and how many are blocked, for example
`OUTPOST · CH 6 · 3 CONNECTED · 1 BLOCKED`.

The devices are listed in three groups:

- **Connected**: on the hotspot right now, strongest signal first.
- **Blocked**: blocked devices that are not connected.
- **Seen before**: devices that were on the hotspot in the last 30 days.

Each row shows the device's name (the name an admin gave it, else the
hostname it sent, else its vendor, else its MAC address), the MAC address, the IP address and the signal or
when it was last seen. The device you are using is marked YOU.

Tap a row to inspect the device:

| Field | Meaning |
|---|---|
| Name | The name an admin gave it (see below). |
| MAC address | The hardware address the device uses on this network. |
| Vendor | The manufacturer, looked up offline in the IEEE registry. |
| IP address | The address the Pi gave it. |
| Hostname | The name the device sent, e.g. `Annas-iPhone`. |
| Signal | In dBm: about -55 or more is strong, -70 good, below -80 very weak. |
| Connected for, Last activity | Since when it is on the hotspot, when it last sent something. |
| Traffic, Link speed | Data sent and received since it joined, its Wi-Fi speed. |
| First seen, Last seen | When it joined the hotspot the first and the last time. |

### Private (randomized) addresses

Most phones and many laptops join each Wi-Fi network with a private,
randomized MAC address. Such an address belongs to no manufacturer, so the
vendor shows as **Private address (randomized)**. The address stays the
same for this hotspot, so you can still recognise and block the device,
unless its owner resets the private address.

## Naming a device

`Annas-iPhone` is easy, `Private address (randomized)` is not: an admin can
give any device a name, such as `Anna's phone` or `Kitchen tablet`. Open
the device, type the name (up to 40 characters) and press SAVE NAME. The
list shows it instead of the hostname or vendor, for everyone; an empty
name and SAVE (REMOVE NAME) takes it away again. FORGET removes the name
too.

Names are kept by core by MAC address (`CORE_DATA_DIR/device-names.json`),
also while the device is away. A phone that resets its private address
gets a new MAC and appears without its name.

## Blocking a device

Open the device, optionally write a note (why it is blocked) and press
BLOCK. Blocking, unblocking and forgetting devices are for admins only
(see [Users and login](14-users.md#admins-and-users)).
Blocking your own device (marked YOU) asks first, because it cuts you off.

A blocked device is disconnected and gets no traffic through the Pi: no
IP address, no outpost and no internet. It may still rejoin the Wi-Fi by
itself, but nothing gets through. UNBLOCK lets it back in. FORGET removes a
device that is gone from the list.

The badge shows whether a block is in force:

- **BLOCKED**: the Pi's firewall drops the device's traffic.
- **BLOCK PENDING**: the block is on the list, but the firewall has not
  applied it. That happens when the blocking helper is not installed.

Blocking needs a small helper on the Pi that changes the firewall (the
module itself runs without root rights). `./install.sh` offers to install
it. If the screen says `Blocking is not enforced`, install it on the Pi:

```bash
./manage.sh network install-guard
```

## Switching the hotspot on and off

The screen shows whether the hotspot runs, but it can't switch it: on
purpose, nobody can turn the hotspot off from a browser and cut everyone
off. It is switched on the Pi:

- `./install.sh` asks `Network: Wi-Fi hotspot`: **Leave it as it is** (the
  default, also with `--yes` and during `./update.sh`), **On** or **Off**.
  For **On** it then asks `the hotspot's Wi-Fi interface`, listing each
  Wi-Fi interface of the Pi with its state (`hotspot`, `connected to
  <network>`, `not connected`); with only one, that one is used. The hotspot
  starts on it (moving there if it runs on another interface), it becomes
  the hotspot's interface at boot (`WIFI_IFACE` in
  `/etc/hotspot-fallback.env`) and the one this screen watches
  (`NETWORK_IFACE`). With **Leave it as it is** and the hotspot off, the
  question only sets the interface this screen watches. The choice is
  applied at the very end of the install, after Outpost is up, since
  switching drops every device on the hotspot, maybe also the SSH session
  you are installing over.
- `./manage.sh network hotspot on` or `off`, any time; `on wlan1` starts it
  on that Wi-Fi interface.

- **Off**: every device on the hotspot loses its connection. The Pi joins
  its preferred Wi-Fi if it is in range. You need another way to reach the
  Pi (a cable or the preferred Wi-Fi) to turn it back on.
- **On**: the Pi opens the hotspot, even if its preferred Wi-Fi is in
  range. If the Pi was connected to a Wi-Fi network, it leaves it.

Switching takes a few seconds and lasts until the next boot: at boot the
hotspot fallback decides again (see
[Network and hotspot](../02-installation/03-network-and-hotspot.md#wi-fi-hotspot-fallback)).
It needs the same helper as blocking, and the hotspot from that page. If
the helper is missing (or from an older version), install it:

```bash
./manage.sh network install-guard
```

If switching fails, see `journalctl -u outpost-network-hotspot.service` on
the Pi. Without `host/hotspot-pi` there is no hotspot to switch on.

## Banners

- `No hotspot found`: the Pi has no Wi-Fi interface in access-point mode
  (or none named `NETWORK_IFACE`). On a Mac there is never a hotspot.
- `Hotspot is off`: the Pi is connected to another Wi-Fi as a client, so
  nobody can join it. Devices seen before are still listed.
- `Blocking is not enforced`: the blocking helper is not installed.
- `Blocking helper failed`: its last run failed; the message and
  `journalctl -u outpost-network-guard.service` say why.

## Commands

```bash
./manage.sh network status
./manage.sh network clients
./manage.sh network block aa:bb:cc:dd:ee:ff "unknown laptop"
./manage.sh network unblock aa:bb:cc:dd:ee:ff
./manage.sh network hotspot off
./manage.sh network hotspot on wlan1     # on that Wi-Fi interface
./manage.sh network hotspot-name          # open Outpost at outpost.local on the hotspot (sudo)
./manage.sh network portal [popup|quiet|off]  # the captive portal on the hotspot (sudo)
```

Every command but `install-guard`, `hotspot-name` and `portal` asks
Outpost itself, so it has to run (`./start.sh`).

`hotspot-name` sets up the name devices on the hotspot open Outpost by;
see [A name for the hotspot](../02-installation/03-network-and-hotspot.md#a-name-for-the-hotspot).
`portal` switches what phones see when they join; see
[The captive portal](../02-installation/03-network-and-hotspot.md#the-captive-portal).

The settings are listed in [Settings](../05-reference/01-settings.md).
