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
import { useT, type T } from "../../app/i18n";
import { Rich } from "../../app/Rich";
import { moduleMessages } from "../modules/messages";
import { connectMessages } from "./messages";

type CT = T<(typeof connectMessages)["en"]>;

const PRINTING = "connect-printing";

/**
 * Connect: get a phone onto Outpost. Two QR codes to show a newcomer (join
 * the Wi-Fi, open the address), the secure connection (HTTPS) and how to
 * trust it, and a poster to print and pin up.
 */
export function ConnectScreen() {
  const t = useT(connectMessages);
  const title = useT(moduleMessages)("label.connect");
  const info = useConnectInfo({ query: { refetchInterval: 60_000 } });
  const [printing, setPrinting] = useState(false);
  usePrinting(setPrinting);
  const data = info.data;
  const addresses = useAddresses(data, t("thisAddress"));
  const [chosen, setChosen] = useState<string | null>(null);
  const address = addresses.find((a) => a.url === chosen) ?? addresses[0] ?? null;

  return (
    <Screen module="connect" title={title}>
      <div className="connect vstack">
        <div className="connect-bar">
          <p className="body-sm fg2">{t("intro")}</p>
          <button type="button" className="btn" onClick={() => window.print()} disabled={!data}>
            <Icon name="download" />
            {t("print")}
          </button>
        </div>

        {info.error && (
          <Banner tone="crit" title={t("loadFailed")}>
            {info.error.message}
          </Banner>
        )}

        {data && (
          <>
            <div className="connect-steps">
              <WifiStep info={data} />
              <section className="card connect-step" aria-labelledby="connect-open">
                <h2 id="connect-open" className="connect-step-title">
                  <span className="connect-num">2</span> {t("open")}
                </h2>
                {address ? (
                  <>
                    <QrCode text={address.url} label={t("qrOpen", { url: address.url })} className="connect-qr" />
                    <p className="connect-value mono">{address.url}</p>
                    {addresses.length > 1 && (
                      <div className="connect-addrs" role="group" aria-label={t("addressInCode")}>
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
                      {address.hotspot ? t("forHotspot") : t("forNetwork")} {t("thenLogin")}
                    </p>
                  </>
                ) : (
                  <Banner tone="info" title={t("noAddress")}>
                    {t("noAddressBody")}
                  </Banner>
                )}
              </section>
            </div>
            <SecureSection info={data} t={t} />
            <InstallSection info={data} t={t} />
          </>
        )}
      </div>
      {printing && data && createPortal(<Poster info={data} address={address} t={t} />, document.body)}
    </Screen>
  );
}

/**
 * The addresses to choose from: the server's list, plus the one this browser
 * uses (a name like outpost.lan works for whoever is here too). It goes
 * first when it is in the list, else the hotspot's.
 */
function useAddresses(data: ConnectInfo | undefined, thisAddress: string): ConnectAddress[] {
  return useMemo(() => {
    if (!data) return [];
    const scheme = data.secure.enabled ? "https:" : "http:";
    const here = `${scheme}//${window.location.host}`;
    const list = [...data.addresses];
    const local = /^(localhost|127\.|\[::1\])/.test(window.location.hostname);
    const i = list.findIndex((a) => a.url === here);
    if (i > 0) list.unshift(...list.splice(i, 1));
    else if (i < 0 && !local) list.unshift({ url: here, label: thisAddress, hotspot: false });
    return list;
  }, [data, thisAddress]);
}

function WifiStep({ info }: { info: ConnectInfo }) {
  const t = useT(connectMessages);
  const [show, setShow] = useState(false);
  const [editing, setEditing] = useState(false);
  const w = info.wifi;
  return (
    <section className="card connect-step" aria-labelledby="connect-wifi">
      <h2 id="connect-wifi" className="connect-step-title">
        <span className="connect-num">1</span> {t("joinWifi")}
      </h2>
      {w ? (
        <>
          <QrCode text={wifiQrText(w)} label={t("qrWifi", { ssid: w.ssid })} className="connect-qr" />
          <dl className="kv connect-kv">
            <dt>{t("network")}</dt>
            <dd className="mono">{w.ssid}</dd>
            <dt>{t("password")}</dt>
            <dd className="mono connect-secret">
              {w.password ? (
                <>
                  <span>{show ? w.password : "•".repeat(Math.min(w.password.length, 12))}</span>
                  <button type="button" className="btn btn-sm" onClick={() => setShow(!show)} aria-pressed={show}>
                    {show ? t("hide") : t("show")}
                  </button>
                </>
              ) : (
                t("openNetwork")
              )}
            </dd>
          </dl>
          <p className="help">
            {w.source === "hotspot" ? t("piHotspot") : t("setByAdmin")} {t("cantScan")}
          </p>
        </>
      ) : (
        <Banner tone="info" title={t("wifiUnknown")}>
          {info.wifiNote}
        </Banner>
      )}
      {info.canEdit && (
        <div className="connect-actions">
          <button type="button" className="btn btn-sm" onClick={() => setEditing(true)}>
            <Icon name="edit" />
            {w?.source === "custom" ? t("changeWifi") : t("setWifi")}
          </button>
        </div>
      )}
      {editing && <WifiDialog wifi={w} onClose={() => setEditing(false)} />}
    </section>
  );
}

function WifiDialog({ wifi, onClose }: { wifi: ConnectWifi | null; onClose: () => void }) {
  const t = useT(connectMessages);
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
    onSuccess: () => done(t("wifiSaved")),
  });
  const reset = useMutation({ mutationFn: () => connectClearWifi(), onSuccess: () => done(t("backToHotspot")) });
  const badPassword = password.length > 0 && (password.length < 8 || password.length > 63);
  return (
    <Dialog
      title={t("wifiToJoin")}
      onClose={onClose}
      onSubmit={() => save.mutate()}
      actions={
        <>
          {custom && (
            <button type="button" className="btn" onClick={() => reset.mutate()} disabled={reset.isPending}>
              {t("useHotspot")}
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            {t("cancel")}
          </button>
          <button type="submit" className="btn btn-primary" disabled={save.isPending || !ssid.trim() || badPassword}>
            {t("save")}
          </button>
        </>
      }
    >
      <p className="body-sm fg2">{t("wifiHelp")}</p>
      <div className="field">
        <label className="label" htmlFor={`${id}-s`}>
          {t("networkName")}
        </label>
        <input id={`${id}-s`} className="input" autoFocus required maxLength={32} value={ssid} onChange={(e) => setSsid(e.target.value)} />
      </div>
      <div className="field">
        <label className="label" htmlFor={`${id}-p`}>
          {t("passwordHelp")}
        </label>
        <input id={`${id}-p`} className="input" autoComplete="off" maxLength={63} value={password} onChange={(e) => setPassword(e.target.value)} />
      </div>
      <label className="check">
        <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />
        <span>{t("hidden")}</span>
      </label>
      {(save.error ?? reset.error) && (
        <Banner tone="crit" title={t("notSaved")}>
          {(save.error ?? reset.error)!.message}
        </Banner>
      )}
    </Dialog>
  );
}

function SecureSection({ info, t }: { info: ConnectInfo; t: CT }) {
  const s = info.secure;
  const secure = window.location.protocol === "https:";
  return (
    <section className="card connect-secure" aria-labelledby="connect-secure">
      <h2 id="connect-secure" className="connect-step-title">
        <Icon name={s.enabled && secure ? "ok" : "caution"} /> {t("secure")}
      </h2>
      {!s.enabled ? (
        <Banner tone="info" title={t("httpsOff")}>
          {t("httpsOffBody")}
        </Banner>
      ) : secure ? (
        <Banner tone="ok" title={t("usesSecure")}>
          {t("usesSecureBody")}
        </Banner>
      ) : (
        <Banner tone="cau" title={t("usesPlain")}>
          {t("usesPlainBody")}{" "}
          <a href={`https://${window.location.host}${window.location.pathname}`}>{t("switchTo", { host: window.location.host })}</a>
        </Banner>
      )}
      {s.enabled && (
        <>
          <p className="body-sm fg2">
            <Rich text={t("certIntro")} />
          </p>
          <div className="connect-actions">
            <a className="btn btn-primary" href={s.caUrl ?? undefined} download="outpost-ca.crt">
              <Icon name="download" />
              {t("downloadCert")}
            </a>
            <Link to="/info/$" params={{ _splat: "modules/connect" }} className="btn">
              <Icon name="manual" />
              {t("howInstall")}
            </Link>
          </div>
          <How title={t("android")} steps={[t("certAndroid1"), t("certAndroid2"), t("certAndroid3")]} />
          <How title={t("iphone")} steps={[t("certIos1"), t("certIos2"), t("certIos3")]} />
          <How title={t("computer")} steps={[t("certWin"), t("certMac"), t("certFirefox")]} />
          <p className="help">
            {t("certScope")} <span className="mono connect-fp">{s.fingerprint}</span>.
          </p>
        </>
      )}
    </section>
  );
}

/** Install as an app: the browser's dialog where there is one, the steps otherwise (src/app/pwa.ts). */
/** One platform's steps, folded. */
function How({ title, steps }: { title: string; steps: string[] }) {
  return (
    <details className="connect-how">
      <summary className="label">
        <Icon name="chevron" className="connect-how-icon" />
        {title}
      </summary>
      <ol className="body-sm">
        {steps.map((s) => (
          <li key={s}>
            <Rich text={s} />
          </li>
        ))}
      </ol>
    </details>
  );
}

function InstallSection({ info, t }: { info: ConnectInfo; t: CT }) {
  const pwa = usePwa();
  const secure = window.location.protocol === "https:" || /^(localhost|127\.|\[::1\])/.test(window.location.hostname);
  const ready = secure && (pwa.worker || pwa.installed);
  return (
    <section className="card connect-secure" aria-labelledby="connect-app">
      <h2 id="connect-app" className="connect-step-title">
        <Icon name={ready ? "ok" : "caution"} /> {t("installApp")}
      </h2>
      <p className="body-sm fg2">{t("installIntro")}</p>
      {pwa.installed ? (
        <Banner tone="ok" title={t("runsAsApp")} />
      ) : !secure ? (
        <Banner tone="info" title={t("needsSecure")}>
          {info.secure.enabled ? t("needsSecureHttps") : t("needsSecureOff")}
        </Banner>
      ) : pwa.workerFailed ? (
        <Banner tone="cau" title={t("notTrusted")}>
          {t("notTrustedBody")}
        </Banner>
      ) : null}
      {secure && !pwa.installed && (
        <>
          {pwa.canInstall && (
            <div className="connect-actions">
              <button type="button" className="btn btn-primary" onClick={() => void promptInstall()}>
                <Icon name="download" />
                {t("install")}
              </button>
            </div>
          )}
          <How title={t("android")} steps={[t("appAndroid1"), t("appAndroid2")]} />
          <How title={t("iphone")} steps={[t("appIos1"), t("appIos2")]} />
          <How title={t("computer")} steps={[t("appComputer")]} />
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

function Poster({ info, address, t }: { info: ConnectInfo; address: ConnectAddress | null; t: CT }) {
  const w = info.wifi;
  return (
    <div className="connect-print t-light">
      <h1>{t("posterTitle")}</h1>
      <div className="connect-print-steps">
        {w && (
          <div>
            <h2>1 · {t("joinWifi")}</h2>
            <QrCode text={wifiQrText(w)} label={t("posterWifi", { ssid: w.ssid })} />
            <p>
              {t("network")} <b>{w.ssid}</b>
              <br />
              {t("password")} <b>{w.password ?? t("none")}</b>
            </p>
          </div>
        )}
        {address && (
          <div>
            <h2>
              {w ? "2" : "1"} · {t("open")}
            </h2>
            <QrCode text={address.url} label={t("posterOpen", { url: address.url })} />
            <p>
              <b>{address.url}</b>
            </p>
          </div>
        )}
      </div>
      <p className="connect-print-foot">{t("posterFoot")}</p>
    </div>
  );
}
