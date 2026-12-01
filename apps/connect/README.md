# connect

The Connect screen: QR codes that get a phone onto the Wi-Fi and outpost, a
printable poster, the secure connection (HTTPS) and installing outpost as an
app (the service worker itself is the web app's: `apps/web/README.md`). User guide:
[docs/03-modules/19-connect.md](../../docs/03-modules/19-connect.md).

A screen core serves itself: this folder holds only its manifest
(`"service": "core"`, `"nav": "system"`). There is no container.

## How it works

```
browser ──> core /api/connect ──> ConnectService (apps/core/src/domains/connect)
                                   ├─ the Wi-Fi: CORE_DATA_DIR/connect.json (set by an admin)
                                   │   or the network module's /api/hotspot/wifi
                                   │   (hotspot-wifi.json, written by host/network-guard)
                                   ├─ the addresses: the host's interfaces (host networking)
                                   └─ TlsService (platform/tls): the certificate authority
```

- `GET /api/connect` (every account): the Wi-Fi with its password, the
  addresses, HTTPS state, the authority's fingerprint. `PUT` and `DELETE
  /api/connect/wifi` (admins): set or clear the Wi-Fi to show.
- QR codes are drawn in the browser (`uqr`, bundled), black on white.
- HTTPS itself is part of core's kernel, `apps/core/src/platform/tls/`:
  `TlsService` keeps the authority (ECDSA P-256, 10 years, name
  constraints: private IPv4 ranges, `.local`, `localhost`,
  `TLS_HOSTNAMES`) and the server certificate (397 days, renewed when an
  address is new or 30 days before the end) in `CORE_DATA_DIR/tls/`;
  `polyglotServer` serves HTTP and HTTPS on one port (the first byte tells
  them apart); `GET /outpost-ca.crt` hands out the authority (public).

Settings: `TLS`, `TLS_REDIRECT`, `TLS_HOSTNAMES` (see the settings
reference).
