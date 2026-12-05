# Network and hotspot

Outpost is reached on one port of the Pi. Who can reach it depends on
two settings and on the network the Pi is connected to.

## Settings

`install.sh` asks for these in step 2 on the first run. Later runs show the
current values and ask whether you want to change them.

| Variable | Default | Description |
|---|---|---|
| `PORT` | `8080` | The one port Outpost uses on the Pi: web app, API and every module. |
| `BIND_ADDRESS` | `0.0.0.0` | `0.0.0.0`: every device on the network (LAN, Wi-Fi hotspot). `127.0.0.1`: only the Pi itself. |

You can also edit them in `.env` and run `./start.sh`.

`MODULES_BIND_ADDRESS` (default `127.0.0.1`) is the address the modules
listen on. Keep it: the modules are meant to be reached only through core.

## The address to open

At the end of every `./start.sh` you see:

```
  Local:   http://localhost:8080
  LAN:     http://192.168.1.20:8080
```

The LAN line shows the Pi's first IP address and is left out when
`BIND_ADDRESS` is `127.0.0.1`. Open it on any device on the same network.
The address can change when the Pi joins another network; `hostname -I` on
the Pi shows the current one.

## Access and accounts

Everyone who can reach the port sees the login screen, but only people with
an account get further. On the first visit you create the admin account;
create it right after installing, because whoever opens Outpost first can
claim it. Admins add the other accounts and are the only ones who can start
and stop modules, block devices and delete shared data. See
[Users and login](../03-modules/14-users.md).

`BIND_ADDRESS=127.0.0.1` goes further: nobody but the Pi itself can open
Outpost.

## Wi-Fi hotspot fallback

`host/hotspot-pi` is an optional utility that runs on the Pi itself, outside
the containers. At every boot it:

1. scans for your preferred Wi-Fi network,
2. connects to it as a normal client if it is in range,
3. otherwise opens its own Wi-Fi hotspot on the same interface.

Phones and laptops can then join the hotspot and open Outpost at the
Pi's address on that network. The hotspot uses NetworkManager's "shared"
mode, which gives clients an address by DHCP; the Pi itself is usually
`10.42.0.1` there (NetworkManager's default), so the web app is at
`http://10.42.0.1:8080`.

It needs Raspberry Pi OS Bookworm or newer (NetworkManager and `nmcli`).

### Install

```sh
cd host/hotspot-pi
sudo ./install-hotspot-fallback.sh
sudo nano /etc/hotspot-fallback.env
```

The installer copies the script to `/usr/local/bin/hotspot-fallback.sh`,
creates `/etc/hotspot-fallback.env` from the template (only if it does not
exist yet, readable by root only) with a random hotspot password, which it
prints, and enables `hotspot-fallback.service`. Fill in the other settings
before you reboot:

```ini
WIFI_IFACE=wlan0
PREFERRED_SSID="YourHomeWifi"
PREFERRED_PASSWORD="homepassword"
HOTSPOT_SSID="Outpost"
HOTSPOT_PASSWORD="(random, set by the installer)"
```

| Setting | Description |
|---|---|
| `WIFI_IFACE` | The Wi-Fi interface used at boot (see `nmcli device status`). |
| `PREFERRED_SSID` / `PREFERRED_PASSWORD` | The network to join when it is in range. Leave both empty for none: a Wi-Fi connection NetworkManager has of its own (e.g. set in Raspberry Pi Imager) is then kept, and the hotspot opens only without one. |
| `HOTSPOT_SSID` / `HOTSPOT_PASSWORD` | The hotspot to open otherwise (WPA2: 8 to 63 characters). The installer sets a random one; the hotspot refuses to start with an empty password or the old example value `hotspotpassword`. The name defaults to `Outpost`. |

Test it without rebooting and watch what it does:

```sh
sudo systemctl start hotspot-fallback.service
journalctl -u hotspot-fallback.service -f
```

### Choose the interface

If the Pi has more than one Wi-Fi adapter (for example the built-in one
and a USB stick), start the script by hand in a terminal:

```sh
sudo hotspot-fallback.sh
```

It lists the Wi-Fi interfaces with their state, asks on which one to work
(the default is `WIFI_IFACE`) and, if you pick another one, whether to
save it in `/etc/hotspot-fallback.env` for the next boots.
`sudo hotspot-fallback.sh --iface wlan1` uses an interface without asking.
At boot (no terminal) the script always uses `WIFI_IFACE`.
`sudo hotspot-fallback.sh --hotspot` skips the preferred Wi-Fi and opens
the hotspot right away.

The script creates two NetworkManager connection profiles,
`preferred-wifi` and `pi-hotspot`. It runs once per boot: if your Wi-Fi
comes into range later, the Pi stays on the hotspot until the next boot or
until you start the service again. The
`./install.sh` (with the Network module) asks whether the hotspot should be
on or off, and on which Wi-Fi interface, and `./manage.sh network hotspot on|off` switches it any time; see
[Switching the hotspot on and off](../03-modules/10-network.md#switching-the-hotspot-on-and-off).
The web app shows whether it runs but can't switch it.

If you connect to the Pi over SSH through Wi-Fi, keep in mind that the
connection drops when the Pi switches to the hotspot.

### Uninstall

```sh
cd host/hotspot-pi
sudo ./uninstall-hotspot-fallback.sh           # keeps /etc/hotspot-fallback.env
sudo ./uninstall-hotspot-fallback.sh --purge   # also deletes it (it holds your Wi-Fi passwords)
```

It stops and disables the service, removes the script and the unit file,
and deletes the two connection profiles.

## A name for the hotspot

Instead of typing `http://10.42.0.1:8080`, devices on the hotspot can open
Outpost at:

```
http://outpost.local:8080
```

`./install.sh` offers this with the Network module (it asks for your sudo
password); `./start.sh` then also prints a `Hotspot:` line with the
address. To set it up yourself, or to pick another name:

```sh
sudo host/hotspot-name/install-hotspot-name.sh                 # outpost.local
sudo host/hotspot-name/install-hotspot-name.sh --name camp-2   # camp-2.local
./manage.sh network hotspot-name camp-2                        # the same
```

While the hotspot runs, the Pi announces the name in the two ways devices
look up `.local` names: over mDNS (Avahi; iPhone, iPad, Mac, Windows 10
and newer, Android 12 and newer, Linux) and through the hotspot's own DNS
server (for devices that ask their DNS server instead). It follows the
hotspot: switched on at boot, by `./manage.sh network hotspot on`, or by
hand. Keep the port (`:8080`, or your `PORT`) in the address, unless the
captive portal is on (below).

Good to know:

- Set up while the hotspot runs, the name works over mDNS at once and
  through DNS from the hotspot's next start.
- If the Pi's host name already is `outpost`, nothing has to be announced
  over mDNS; only the DNS entry is added.
- If a device can't find the name, the address still works:
  `http://10.42.0.1:8080`.
- While the hotspot runs and the Pi is also on a LAN (Ethernet), devices on
  the LAN should keep using the `LAN:` address.

With the captive portal (next section, on by default), the port can go:
`http://outpost.local`.

## The captive portal

When a phone joins the hotspot, it checks whether it is online, as it
does on any Wi-Fi. With the captive portal it gets Outpost's **welcome
page** as the answer and shows it by itself, like the sign-in page of a
hotel Wi-Fi. The page says where the phone is and gives the address to
type in the browser (`http://outpost.local`). **Continue** tells the phone
it may stay on this Wi-Fi, and the window offers to close.

It comes with the hotspot name above (the same helper, `install.sh` sets
it up as `popup`). Three modes:

| Mode | What phones do |
|---|---|
| `popup` (default) | Show the welcome page as soon as they join, while the Pi has no internet. With internet they are told they are online, like on any Wi-Fi. |
| `quiet` | Are always told they are online: no page, and they stay connected. People type the address. |
| `off` | Nothing changes: phones see "no internet" and people type the address with the port. |

```sh
./manage.sh network portal                 # show the mode
./manage.sh network portal quiet           # switch (sudo)
sudo host/hotspot-name/install-hotspot-name.sh --portal off   # the same
```

While the hotspot runs, its DNS server answers the names phones use for
this check (Android, iPhone, Windows, Firefox, Linux) with the Pi's
address, and ports 80 and 443 of that address go to Outpost's port. So
`http://outpost.local`, `http://10.42.0.1` and (with HTTPS)
`https://outpost.local` work without `:8080`. Nothing else is redirected:
with internet on the Pi, phones on the hotspot browse as before.

Good to know:

- The window a phone opens for the welcome page is a small browser of its
  own: logging in there is lost when it closes. That is why the page sends
  people to their real browser.
- Websites typed by hand (`google.com`) don't lead to Outpost: only the
  phones' own check does. HTTPS sites can't be redirected without a
  certificate warning, so Outpost doesn't try.
- Android phones may still say "no internet" or "limited connection"
  after **Continue**: their second check goes to Google over HTTPS, which
  can't be answered offline. They stay on the Wi-Fi; if one asks, choose
  to stay connected.
- On an iPhone, closing the page with **Cancel** instead of **Continue**
  asks what to do: choose **Use Without Internet**, not **Use Other
  Network**.

Remove the name and the portal with
`sudo host/hotspot-name/uninstall-hotspot-name.sh`
(`./uninstall.sh` reminds you). Details: `host/hotspot-name/README.md` in
the repository.

## Who is on the hotspot

The [Network](../03-modules/10-network.md) module lists the devices on the
hotspot (MAC address, vendor, IP, signal) and blocks devices you don't
want on it. Blocking and switching the hotspot (from `./install.sh` or
`./manage.sh`) use a small host helper in `host/network-guard`,
which `./install.sh` offers to install with the module.

## See also

- [Hardware](../01-overview/02-hardware.md#wi-fi-and-hotspot)
- [Troubleshooting](../04-operations/05-troubleshooting.md)
- [Settings](../05-reference/01-settings.md)
