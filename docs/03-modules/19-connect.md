# Connect

Connect (`/connect`, in the bottom group of the nav) gets a phone onto
outpost: two QR codes to scan, the secure connection, installing Outpost
as an app, and a poster to print.
Every account can open it.

## Getting someone onto Outpost

Show the screen to the person with the phone:

1. **Join the Wi-Fi.** They point the phone's camera at code 1; the phone
   offers to join the network. A phone that can't scan: choose the network
   by hand and type the password shown under the code (**Show** reveals
   it).
2. **Open Outpost.** Then code 2: the phone opens the address in its
   browser. They log in with an account; an admin creates accounts under
   [Users](14-users.md).

**Print poster** prints both codes with the network name, the password and
the address on one A4 page, to pin up where people arrive.

Everyone logged in sees the Wi-Fi password: showing it to newcomers is
what the screen is for. Whoever is on the Wi-Fi knows it anyway.

### Which Wi-Fi

- **The Pi's hotspot**: filled in by itself when the Network module and its
  host helper are installed (`./manage.sh network install-guard`; on an
  installation from before Connect, run it once more so the helper reports
  the Wi-Fi). The helper reads the hotspot's name and password from
  NetworkManager and leaves them for the Network module
  (`hotspot-wifi.json` in its data folder, readable only by Outpost's user).
- **Another network** (a router, a hotspot without the helper): an admin
  presses **Set the Wi-Fi** and enters its name, password (8 to 63
  characters, empty for an open network) and whether it is hidden. Stored
  in `CORE_DATA_DIR/connect.json` (mode 600). **Use the hotspot's** goes
  back.

### Which address

Code 2 holds one of the addresses Outpost answers on: the hotspot's first
while it runs, then the hotspot's name (`<name>.local`, with
`host/hotspot-name`), then each network the Pi is on (Wi-Fi, cable, VPN).
The address this browser uses comes first when it is one of them. The
buttons under the code switch between them: pick the one the phone will be
on.

### The welcome page

With the captive portal on the hotspot (`host/hotspot-name`, see
[The captive portal](../02-installation/03-network-and-hotspot.md#the-captive-portal)),
a phone that joins the hotspot shows Outpost's welcome page by itself, at
`/welcome`. It needs no login: it names this outpost, gives the address to
type in the browser and, with **Continue**, lets the phone know it may stay
on the Wi-Fi. The QR codes here remain the quickest way for a phone with a
camera.

## The secure connection (HTTPS)

Outpost answers on `https://` as well as `http://`, on the same port
(`8080`). Use the `https://` address: passwords and data are encrypted on
the Wi-Fi, and browsers allow some things only on a secure connection, such
as your location on the map (the locate button in [Maps](02-maps.md)).

There is no certificate from the internet for a device without internet, so
Outpost makes its own: at the first start, core creates a small certificate
authority for this outpost and signs a certificate for the Pi's names and
addresses with it. A browser doesn't know that authority yet and warns on
the first visit. Two ways past it:

- **Continue anyway.** On Android: **Advanced**, then **Proceed**. On an
  iPhone: **Show details**, then **visit this website**. Works at once on
  every device; the browser may ask again later.
- **Install the certificate** once per device, and the warning is gone for
  good. **Download the certificate** on the Connect screen (or open
  `http://<pi>:8080/outpost-ca.crt`), then:
  - **Android**: Settings, search for *CA certificate* (often Security,
    More security settings, Encryption and credentials, Install a
    certificate), choose **CA certificate**, **Install anyway**, pick
    `outpost-ca.crt`.
  - **iPhone and iPad**: download it in Safari and allow the profile;
    Settings, General, **VPN and Device Management**, install the outpost
    profile; then Settings, General, About, **Certificate Trust Settings**,
    switch on full trust for Outpost.
  - **Windows**: open the file, **Install Certificate**, into **Trusted
    Root Certification Authorities**.
  - **Mac**: open the file in Keychain Access, double-click the outpost
    certificate, **Trust**: **Always Trust**.
  - **Firefox** keeps its own list: Settings, Privacy and Security, **View
    Certificates**, Authorities, **Import**.

  Compare the SHA-256 fingerprint the phone shows with the one on the
  Connect screen.

**Is installing it safe?** The authority is limited to local addresses
(name constraints, checked by the phone): private IP addresses (`10.x`,
`172.16-31.x`, `192.168.x`, `100.64-127.x`, `169.254.x`, `127.x`), names
ending in `.local`, `localhost`, and the names in `TLS_HOSTNAMES`. Even
someone who took the Pi over could not use it to impersonate any website.
Its private key stays on the Pi (`CORE_DATA_DIR/tls/ca.key`, mode 600).

The screen says whether this browser uses the secure connection, and links
to the `https://` address if not.

### Good to know

- The certificate covers `localhost`, `<hostname>.local`, the hotspot's
  name, `TLS_HOSTNAMES` and every private IPv4 address of the Pi. Core
  checks every 10 minutes and makes a new one when the Pi gets a new
  address (it keeps the old ones) or 30 days before it runs out (after 397
  days, the most Apple devices accept). Devices that installed the
  authority don't notice; devices that continued past the warning are
  asked again.
- A name your router hands out (such as `outpost.lan` or
  `outpost.fritz.box`) isn't covered by default: open Outpost by its IP
  address, or add the name to `TLS_HOSTNAMES` **before** the first start
  (the authority's limits are fixed when it is made; to change them,
  delete `CORE_DATA_DIR/tls/` and install the new certificate on every
  device).
- `TLS_REDIRECT=true` sends browsers that open an `http://` page to the
  same address over `https://`. Off by default, so nobody is locked out
  before they know about the certificate. The scripts on the Pi and other
  outposts (Sync) keep using `http://`.
- `TLS=false` turns HTTPS off.
- Logins over `https://` and over `http://` are separate: a browser
  logged in on one is asked to log in on the other.
- Back up `CORE_DATA_DIR/tls/` with the rest of `CORE_DATA_DIR`: with a
  new authority every device has to install the certificate again.

## Install as an app

On the secure connection, Outpost can go on the home screen like an app:
its own icon, full screen without the browser's bar. Connect shows
**Install Outpost** where the browser has its own dialog (Chrome, Edge,
Android), and the steps otherwise:

- **Android** (Chrome): the menu (**⋮**), **Add to Home screen** or
  **Install app**, then **Install**.
- **iPhone and iPad** (Safari): the share button, **Add to Home Screen**,
  then **Add**.
- **Computer** (Chrome, Edge): the install icon at the right end of the
  address bar.

What the app does without the Pi:

- It opens at once, even before the phone is back on the Wi-Fi: the app
  itself is kept on the phone (about 4 MB).
- **The board and the notes** this phone saw last stay readable, with a
  banner "No link to the Pi" saying when they were saved. Changes can't
  be saved until the link is back. The other screens need the Pi (maps,
  the library, files).
- **Logging out** removes the saved board and notes from the phone; so
  does a new version of Outpost.
- **A new version**: after an update of the Pi, the app shows "A new
  version of Outpost is ready"; **Reload** switches to it.

It needs a phone that trusts Outpost's certificate: browsers keep an app
for offline use only on a secure connection without a warning. A phone
that continued past the warning can put a link on its home screen, but
it doesn't work without the Pi; Connect says so. On `http://` there is
nothing to install.

## See also

- [Network and hotspot](../02-installation/03-network-and-hotspot.md): the
  hotspot itself.
- [Users and login](14-users.md): accounts for the people who join.
- [Settings reference](../05-reference/01-settings.md): `TLS`,
  `TLS_REDIRECT`, `TLS_HOSTNAMES`.
