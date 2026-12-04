# host/hotspot-name

A name for the Pi on its own Wi-Fi hotspot: phones and laptops that joined
the hotspot open Outpost at **`http://outpost.local:8080`** instead of
`http://10.42.0.1:8080`. And, optionally, the **captive portal**: phones
that join show Outpost's welcome page by themselves, and the name works
without the port (`http://outpost.local`). Host-level (root, systemd), no
container.

`./install.sh` offers it together with the Network module's host helper;
it can also be installed on its own, e.g. next to
[`host/hotspot-pi`](../hotspot-pi).

## Install

```sh
sudo host/hotspot-name/install-hotspot-name.sh                  # name: outpost
sudo host/hotspot-name/install-hotspot-name.sh --name camp-2    # another name
sudo host/hotspot-name/install-hotspot-name.sh --portal popup   # the captive portal
```

Re-run it to change the name; without `--name` it keeps the current one.
`--connection PROFILE` names the hotspot's NetworkManager profile if it is
not `pi-hotspot` (the one `host/hotspot-pi` and the Network module use).
`--portal popup|quiet|off` sets the captive portal (default: the current
mode, else `off`; `./install.sh` and `./manage.sh network portal` pass
`popup`), `--port PORT` Outpost's `PORT` from `.env` (default 8080), where
ports 80 and 443 go. It installs `avahi-daemon` and `avahi-utils`, and
`nftables` for the portal, if they are missing.

## How it works

Devices look up `.local` names in two different ways, so the name is
published both ways while the hotspot runs:

| Way | Who asks this way | How |
|---|---|---|
| mDNS (multicast) | iPhone, iPad, Mac, Windows 10+, Android 12+, Linux | `outpost-hotspot-name.service` runs `avahi-publish -a -R outpost.local <hotspot address>` |
| DNS | devices that send `.local` to their DNS server (older Android, some others) | NetworkManager's dnsmasq (the hotspot's DHCP and DNS server) reads `/etc/NetworkManager/dnsmasq-shared.d/outpost-hotspot-name.conf`, which points it at `/var/lib/outpost-hotspot-name/hosts` (`outpost.local` and `outpost`) |

The NetworkManager dispatcher hook
`/etc/NetworkManager/dispatcher.d/90-outpost-hotspot-name` runs
`/usr/local/bin/outpost-hotspot-name.sh` whenever a connection goes up or
down. For the hotspot profile it writes the hotspot's address to the hosts
file (dnsmasq watches the folder, no restart needed) and starts the mDNS
service on "up", and stops it on "down". So the name follows the hotspot:
`./manage.sh network hotspot on|off`, `host/hotspot-pi` at boot, or a
manual `nmcli connection up pi-hotspot`.

Files:

| File | What |
|---|---|
| `/etc/outpost-hotspot-name.env` | `NAME=`, `CONNECTION=`, `PORTAL=` and `PORT=` (written by the installer) |
| `/usr/local/bin/outpost-hotspot-name.sh` | the logic |
| `/etc/NetworkManager/dispatcher.d/90-outpost-hotspot-name` | calls it on up/down |
| `/etc/systemd/system/outpost-hotspot-name.service` | the mDNS announcement (not enabled, started by the hook) |
| `/etc/NetworkManager/dnsmasq-shared.d/outpost-hotspot-name.conf` | `hostsdir=` for the hotspot's dnsmasq |
| `/var/lib/outpost-hotspot-name/hosts` | `<address> <name>.local <name>` |
| `/run/outpost-hotspot-name.env` | the name and address for the service |
| `/usr/local/share/outpost-hotspot-name/portal-hosts` | the check names the portal points at the Pi |
| nftables table `ip outpost_portal` | ports 80 and 443 to `PORT`, while the hotspot runs with the portal on |

## The captive portal

With `PORTAL=popup` or `quiet` the hotspot answers the phones' online
check itself:

| Part | How |
|---|---|
| DNS | the same hosts file points the check names (`portal-hosts`: `captive.apple.com`, `connectivitycheck.gstatic.com`, `www.msftconnecttest.com`, ...) at the hotspot's address |
| Ports | the nftables table `ip outpost_portal`, made on "up" and deleted on "down": `iifname <hotspot> ip daddr <hotspot address> tcp dport { 80, 443 } redirect to :PORT`. Only traffic to the Pi itself; core serves HTTP and HTTPS on `PORT` |
| Answers | core (`apps/core/src/domains/connect/application/captive-portal.ts`, which keeps the same list of names, checked by a test): "online" while the Pi has internet, in `quiet` mode or for a phone that pressed **Continue** on the welcome page; otherwise (`popup`) a redirect to `http://<hotspot address>/welcome` |

Core reads the mode from `/etc/outpost-hotspot-name.env` (through
`HOST_ROOT`), so switching it needs no restart of Outpost; the hosts file
is re-read by dnsmasq at once. Check it from the Pi:
`sudo nft list table ip outpost_portal`,
`curl -i -H 'Host: captive.apple.com' http://10.42.0.1/hotspot-detect.html`.

Limits: websites typed by hand are not redirected (only the check names
point at the Pi), HTTPS checks (Android's second one) can't be answered
offline, and the portal window on a phone has its own cookies (logging in
there is lost when it closes).

## Notes

- Without the portal the **port** stays in the address (`:8080`, `PORT`
  in `.env`): a name can't carry a port. With it, ports 80 and 443 lead to
  Outpost. Re-run `./install.sh` after changing `PORT`: it updates the
  helper.
- If the Pi's host name already is `outpost`, avahi announces
  `outpost.local` itself; the service then stays off and only the DNS
  entry is added.
- avahi announces the name on every interface. While the hotspot runs and
  the Pi is also on a LAN (Ethernet), devices on the LAN get the hotspot
  address for `outpost.local`, which they can't reach; they keep using
  the Pi's LAN address or `<hostname>.local`.
- Installed while the hotspot runs: mDNS works at once, the DNS answer
  from the hotspot's next start on.
- Check it from the Pi: `avahi-resolve -n outpost.local`,
  `systemctl status outpost-hotspot-name.service`,
  `journalctl -t outpost-hotspot-name`.

## Uninstall

```sh
sudo host/hotspot-name/uninstall-hotspot-name.sh
```

Removes everything listed above, the nftables table included. The hotspot,
`nftables`, `avahi-daemon` and `avahi-utils` stay.
