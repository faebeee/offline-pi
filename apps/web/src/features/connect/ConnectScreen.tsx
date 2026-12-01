import {
  connectClearWifi,
  connectSetWifi,
  getConnectInfoQueryKey,
  useConnectInfo,
  type ConnectAddress,
  type ConnectInfo,
  type ConnectWifi,
} from "@outpost/api-client";
import { toast } from "@outpost/ui/outpost.js";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useId, useMemo, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { Dialog } from "../../app/Dialog";
import { promptInstall, usePwa } from "../../app/pwa";
import { Screen } from "../../app/Screen";
import { Banner, Icon } from "../../ui/outpost";
import { QrCode, wifiQrText } from "./qr";
import "./connect.css";

const PRINTING = "connect-printing";

/**
 * Connect: get a phone onto outpost. Two QR codes to show a newcomer (join
 * the Wi-Fi, open the address), the secure connection (HTTPS) and how to
 * trust it, and a poster to print and pin up.
 */
export function ConnectScreen() {
  const info = useConnectInfo({ query: { refetchInterval: 60_000 } });
  const [printing, setPrinting] = useState(false);
  usePrinting(setPrinting);
  const data = info.data;
  const addresses = useAddresses(data);
  const [chosen, setChosen] = useState<string | null>(null);
  const address = addresses.find((a) => a.url === chosen) ?? addresses[0] ?? null;

  return (
    <Screen module="connect" title="Connect">
      <div className="connect vstack">
        <div className="connect-bar">
          <p className="body-sm fg2">
            Show this screen to someone who wants to use outpost: they point the phone's camera at code 1, then at
            code 2. Or print it and pin it up.
          </p>
          <button type="button" className="btn" onClick={() => window.print()} disabled={!data}>
            <Icon name="download" />
            Print poster
          </button>
        </div>

        {info.error && (
          <Banner tone="crit" title="Could not load the connection details">
            {info.error.message}
          </Banner>
        )}

        {data && (
          <>
            <div className="connect-steps">
              <WifiStep info={data} />
              <section className="card connect-step" aria-labelledby="connect-open">
                <h2 id="connect-open" className="connect-step-title">
                  <span className="connect-num">2</span> Open outpost
                </h2>
                {address ? (
                  <>
                    <QrCode text={address.url} label={`QR code: open ${address.url}`} className="connect-qr" />
                    <p className="connect-value mono">{address.url}</p>
                    {addresses.length > 1 && (
                      <div className="connect-addrs" role="group" aria-label="Address in the code">
                        {addresses.map((a) => (
                          <button
                            key={a.url}
                            type="button"
                            className={`btn btn-sm${a.url === address.url ? " btn-primary" : ""}`}
                            aria-pressed={a.url === address.url}
                            onClick={() => setChosen(a.url)}
                            title={a.url}
                          >
                            {a.label}
                          </button>
                        ))}
                      </div>
                    )}
                    <p className="help">
                      {address.hotspot
                        ? "For phones on the hotspot."
                        : "For phones on the same network as this device."}{" "}
                      Then log in with an account (an admin creates them under Users).
                    </p>
                  </>
                ) : (
                  <Banner tone="info" title="No network address">
                    This device has no local network address right now. Is the Wi-Fi or the cable connected?
                  </Banner>
                )}
              </section>
            </div>
            <SecureSection info={data} />
            <InstallSection info={data} />
          </>
        )}
      </div>
      {printing && data && createPortal(<Poster info={data} address={address} />, document.body)}
    </Screen>
  );
}

/**
 * The addresses to choose from: the server's list, plus the one this browser
 * uses (a name like outpost.lan works for whoever is here too). It goes
 * first when it is in the list, else the hotspot's.
 */
function useAddresses(data: ConnectInfo | undefined): ConnectAddress[] {
  return useMemo(() => {
    if (!data) return [];
    const scheme = data.secure.enabled ? "https:" : "http:";
    const here = `${scheme}//${window.location.host}`;
    const list = [...data.addresses];
    const local = /^(localhost|127\.|\[::1\])/.test(window.location.hostname);
    const i = list.findIndex((a) => a.url === here);
    if (i > 0) list.unshift(...list.splice(i, 1));
    else if (i < 0 && !local) list.unshift({ url: here, label: "This address", hotspot: false });
    return list;
  }, [data]);
}

function WifiStep({ info }: { info: ConnectInfo }) {
  const [show, setShow] = useState(false);
  const [editing, setEditing] = useState(false);
  const w = info.wifi;
  return (
    <section className="card connect-step" aria-labelledby="connect-wifi">
      <h2 id="connect-wifi" className="connect-step-title">
        <span className="connect-num">1</span> Join the Wi-Fi
      </h2>
      {w ? (
        <>
          <QrCode text={wifiQrText(w)} label={`QR code: join the Wi-Fi ${w.ssid}`} className="connect-qr" />
          <dl className="kv connect-kv">
            <dt>Network</dt>
            <dd className="mono">{w.ssid}</dd>
            <dt>Password</dt>
            <dd className="mono connect-secret">
              {w.password ? (
                <>
                  <span>{show ? w.password : "•".repeat(Math.min(w.password.length, 12))}</span>
                  <button type="button" className="btn btn-sm" onClick={() => setShow(!show)} aria-pressed={show}>
                    {show ? "Hide" : "Show"}
                  </button>
                </>
              ) : (
                "none (open network)"
              )}
            </dd>
          </dl>
          <p className="help">
            {w.source === "hotspot" ? "The Pi's own hotspot." : "Set by an admin."} A phone that can't scan: choose the
            network by hand and type the password.
          </p>
        </>
      ) : (
        <Banner tone="info" title="Wi-Fi not known">
          {info.wifiNote}
        </Banner>
      )}
      {info.canEdit && (
        <div className="connect-actions">
          <button type="button" className="btn btn-sm" onClick={() => setEditing(true)}>
            <Icon name="edit" />
            {w?.source === "custom" ? "Change the Wi-Fi" : "Set the Wi-Fi"}
          </button>
        </div>
      )}
      {editing && <WifiDialog wifi={w} onClose={() => setEditing(false)} />}
    </section>
  );
}

function WifiDialog({ wifi, onClose }: { wifi: ConnectWifi | null; onClose: () => void }) {
  const qc = useQueryClient();
  const custom = wifi?.source === "custom";
  const [ssid, setSsid] = useState(wifi?.ssid ?? "");
  const [password, setPassword] = useState(wifi?.password ?? "");
  const [hidden, setHidden] = useState(wifi?.hidden ?? false);
  const id = useId();
  const done = (message: string) => {
    void qc.invalidateQueries({ queryKey: getConnectInfoQueryKey() });
    toast(message);
    onClose();
  };
  const save = useMutation({
    mutationFn: () => connectSetWifi({ ssid: ssid.trim(), password: password || null, hidden }),
    onSuccess: () => done("Wi-Fi saved."),
  });
  const reset = useMutation({ mutationFn: () => connectClearWifi(), onSuccess: () => done("Back to the hotspot's Wi-Fi.") });
  const badPassword = password.length > 0 && (password.length < 8 || password.length > 63);
  return (
    <Dialog
      title="Wi-Fi to join"
      onClose={onClose}
      onSubmit={() => save.mutate()}
      actions={
        <>
          {custom && (
            <button type="button" className="btn" onClick={() => reset.mutate()} disabled={reset.isPending}>
              Use the hotspot's
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={save.isPending || !ssid.trim() || badPassword}>
            Save
          </button>
        </>
      }
    >
      <p className="body-sm fg2">
        The network people should join to reach outpost, for code 1. Leave it to the hotspot's when the Pi runs one and
        its host helper is installed: then it is filled in by itself.
      </p>
      <div className="field">
        <label className="label" htmlFor={`${id}-s`}>
          Network name
        </label>
        <input id={`${id}-s`} className="input" autoFocus required maxLength={32} value={ssid} onChange={(e) => setSsid(e.target.value)} />
      </div>
      <div className="field">
        <label className="label" htmlFor={`${id}-p`}>
          Password (8 to 63 characters; empty for an open network)
        </label>
        <input id={`${id}-p`} className="input" autoComplete="off" maxLength={63} value={password} onChange={(e) => setPassword(e.target.value)} />
      </div>
      <label className="check">
        <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />
        <span>Hidden network (doesn't announce its name)</span>
      </label>
      {(save.error ?? reset.error) && (
        <Banner tone="crit" title="Not saved">
          {(save.error ?? reset.error)!.message}
        </Banner>
      )}
    </Dialog>
  );
}

function SecureSection({ info }: { info: ConnectInfo }) {
  const s = info.secure;
  const secure = window.location.protocol === "https:";
  return (
    <section className="card connect-secure" aria-labelledby="connect-secure">
      <h2 id="connect-secure" className="connect-step-title">
        <Icon name={s.enabled && secure ? "ok" : "caution"} /> Secure connection
      </h2>
      {!s.enabled ? (
        <Banner tone="info" title="HTTPS is off">
          This outpost runs without HTTPS (TLS=false in .env). Passwords travel unencrypted, and phones can't show their
          location on the map.
        </Banner>
      ) : secure ? (
        <Banner tone="ok" title="This browser uses the secure connection">
          Logins and data are encrypted between this device and the Pi.
        </Banner>
      ) : (
        <Banner tone="cau" title="This browser uses plain HTTP">
          Passwords travel unencrypted, and the map can't show your location.{" "}
          <a href={`https://${window.location.host}${window.location.pathname}`}>Switch to https://{window.location.host}</a>
        </Banner>
      )}
      {s.enabled && (
        <>
          <p className="body-sm fg2">
            The secure address works on every phone at once, but the browser warns the first time: outpost makes its own
            certificate, which no phone knows yet. Either continue past the warning (on Android: <b>Advanced</b>, then{" "}
            <b>Proceed</b>; on an iPhone: <b>Show details</b>, then <b>visit this website</b>), or install this outpost's
            certificate once and the warning is gone for good.
          </p>
          <div className="connect-actions">
            <a className="btn btn-primary" href={s.caUrl ?? undefined} download="outpost-ca.crt">
              <Icon name="download" />
              Download the certificate
            </a>
            <Link to="/info/$" params={{ _splat: "modules/connect" }} className="btn">
              <Icon name="manual" />
              How to install it
            </Link>
          </div>
          <details className="connect-how">
            <summary className="label">
              <Icon name="chevron" className="connect-how-icon" />
              Android
            </summary>
            <ol className="body-sm">
              <li>Download the certificate on the phone (the button above).</li>
              <li>
                Open Settings and search for <b>CA certificate</b> (often under Security, More security settings,
                Encryption and credentials, Install a certificate).
              </li>
              <li>
                Choose <b>CA certificate</b>, confirm with <b>Install anyway</b> and pick <span className="mono">outpost-ca.crt</span>.
              </li>
            </ol>
          </details>
          <details className="connect-how">
            <summary className="label">
              <Icon name="chevron" className="connect-how-icon" />
              iPhone and iPad
            </summary>
            <ol className="body-sm">
              <li>Open this page in Safari and download the certificate; allow the profile download.</li>
              <li>
                Settings, General, <b>VPN and Device Management</b>: open the outpost profile and install it.
              </li>
              <li>
                Settings, General, About, <b>Certificate Trust Settings</b>: switch on full trust for outpost.
              </li>
            </ol>
          </details>
          <details className="connect-how">
            <summary className="label">
              <Icon name="chevron" className="connect-how-icon" />
              Computer
            </summary>
            <ol className="body-sm">
              <li>
                Windows: open the file, <b>Install Certificate</b>, place it in <b>Trusted Root Certification Authorities</b>.
              </li>
              <li>
                Mac: open the file in Keychain Access, double-click the outpost certificate, set <b>Trust</b> to{" "}
                <b>Always Trust</b>.
              </li>
              <li>
                Firefox has its own list: Settings, Privacy and Security, <b>View Certificates</b>, Authorities, Import.
              </li>
            </ol>
          </details>
          <p className="help">
            The certificate only works for local addresses (the hotspot, your network, names ending in .local): installing it
            can't affect any website. Check on the phone that its SHA-256 fingerprint is{" "}
            <span className="mono connect-fp">{s.fingerprint}</span>.
          </p>
        </>
      )}
    </section>
  );
}

/** Install as an app: the browser's dialog where there is one, the steps otherwise (src/app/pwa.ts). */
function InstallSection({ info }: { info: ConnectInfo }) {
  const pwa = usePwa();
  const secure = window.location.protocol === "https:" || /^(localhost|127\.|\[::1\])/.test(window.location.hostname);
  const ready = secure && (pwa.worker || pwa.installed);
  return (
    <section className="card connect-secure" aria-labelledby="connect-app">
      <h2 id="connect-app" className="connect-step-title">
        <Icon name={ready ? "ok" : "caution"} /> Install as an app
      </h2>
      <p className="body-sm fg2">
        On the home screen, outpost opens full screen and at once, even before the phone is back on the Wi-Fi, and the
        board and the notes this device saw last stay readable without the Pi.
      </p>
      {pwa.installed ? (
        <Banner tone="ok" title="outpost runs as an app on this device" />
      ) : !secure ? (
        <Banner tone="info" title="Needs the secure connection">
          {info.secure.enabled
            ? "Open outpost on its https:// address (see Secure connection) and install it from there."
            : "This outpost runs without HTTPS (TLS=false), so it can't be installed as an app."}
        </Banner>
      ) : pwa.workerFailed ? (
        <Banner tone="cau" title="This device doesn't trust the certificate yet">
          Browsers only keep the app for offline use when the certificate is installed (see Secure connection). Without it,
          an icon on the home screen is just a link.
        </Banner>
      ) : null}
      {secure && !pwa.installed && (
        <>
          {pwa.canInstall && (
            <div className="connect-actions">
              <button type="button" className="btn btn-primary" onClick={() => void promptInstall()}>
                <Icon name="download" />
                Install outpost
              </button>
            </div>
          )}
          <details className="connect-how">
            <summary className="label">
              <Icon name="chevron" className="connect-how-icon" />
              Android
            </summary>
            <ol className="body-sm">
              <li>In Chrome, open the menu (<b>⋮</b>).</li>
              <li>
                Choose <b>Add to Home screen</b> (or <b>Install app</b>), then <b>Install</b>.
              </li>
            </ol>
          </details>
          <details className="connect-how">
            <summary className="label">
              <Icon name="chevron" className="connect-how-icon" />
              iPhone and iPad
            </summary>
            <ol className="body-sm">
              <li>In Safari, tap the share button.</li>
              <li>
                Choose <b>Add to Home Screen</b>, then <b>Add</b>.
              </li>
            </ol>
          </details>
          <details className="connect-how">
            <summary className="label">
              <Icon name="chevron" className="connect-how-icon" />
              Computer
            </summary>
            <ol className="body-sm">
              <li>
                Chrome or Edge: the install icon at the right end of the address bar, or the menu, <b>Install outpost</b>.
              </li>
            </ol>
          </details>
        </>
      )}
    </section>
  );
}

/** While the browser prints: the poster in the page, everything else hidden (@media print in connect.css). */
function usePrinting(set: (on: boolean) => void) {
  useEffect(() => {
    const before = () => {
      flushSync(() => set(true));
      document.body.classList.add(PRINTING);
    };
    const after = () => {
      document.body.classList.remove(PRINTING);
      set(false);
    };
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
      document.body.classList.remove(PRINTING);
    };
  }, [set]);
}

function Poster({ info, address }: { info: ConnectInfo; address: ConnectAddress | null }) {
  const w = info.wifi;
  return (
    <div className="connect-print t-light">
      <h1>Use outpost</h1>
      <div className="connect-print-steps">
        {w && (
          <div>
            <h2>1 · Join the Wi-Fi</h2>
            <QrCode text={wifiQrText(w)} label={`Join the Wi-Fi ${w.ssid}`} />
            <p>
              Network <b>{w.ssid}</b>
              <br />
              Password <b>{w.password ?? "none"}</b>
            </p>
          </div>
        )}
        {address && (
          <div>
            <h2>{w ? "2" : "1"} · Open outpost</h2>
            <QrCode text={address.url} label={`Open ${address.url}`} />
            <p>
              <b>{address.url}</b>
            </p>
          </div>
        )}
      </div>
      <p className="connect-print-foot">
        Point the phone's camera at each code. A warning about the connection on the first visit: continue anyway
        (Advanced, then Proceed), or install the certificate as shown on the Connect screen. An admin creates your
        account.
      </p>
    </div>
  );
}
