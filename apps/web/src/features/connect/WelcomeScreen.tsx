import { connectPortalAccept, getConnectPortalInfoQueryKey, useConnectPortalInfo } from "@outpost/api-client";
import { toast } from "@outpost/ui/outpost.js";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { AuthFrame } from "../../app/auth";
import { useT } from "../../app/i18n";
import { Rich } from "../../app/Rich";
import { Banner, Icon } from "../../ui/outpost";
import { welcomeMessages } from "./welcome-messages";
import "./welcome.css";

/**
 * The captive portal's page (/welcome, outside the login): a phone that
 * just joined the hotspot shows it by itself (host/hotspot-name, core's
 * CaptivePortalService). That window is a small browser of its own, with
 * its own cookies, that closes once done: so the page sends people to their
 * real browser with the address to type, and "Continue" tells core this
 * phone went through, so its next check counts as online and the window
 * offers to close.
 */
export function WelcomeScreen() {
  const t = useT(welcomeMessages);
  const qc = useQueryClient();
  const info = useConnectPortalInfo({ query: { retry: 1, refetchOnWindowFocus: false } });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const address = info.data?.address ?? window.location.origin;

  const accept = async () => {
    setBusy(true);
    setFailed(null);
    try {
      qc.setQueryData(getConnectPortalInfoQueryKey(), await connectPortalAccept());
    } catch (err) {
      setFailed(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      toast(t("copied"));
    } catch {
      // no clipboard (plain HTTP): the address is selectable
    }
  };

  if (info.isPending) return null;
  if (info.error || !info.data) {
    return (
      <AuthFrame title={t("title")}>
        <Banner
          tone="crit"
          title={t("loadFailed")}
          action={
            <button type="button" className="btn btn-crit" onClick={() => void info.refetch()}>
              <Icon name="refresh" />
              {t("retry")}
            </button>
          }
        />
      </AuthFrame>
    );
  }

  const d = info.data;
  return (
    <AuthFrame title={t("title")}>
      <div className="auth-form welcome">
        <h2 className="h2">{t("connected", { name: d.name })}</h2>
        <p className="body-sm fg2">{d.online ? t("online") : t("offline")}</p>
        <div className="welcome-open">
          <span className="label">{t("openTitle")}</span>
          <p className="body-sm fg2">{t("openBody")}</p>
          <div className="welcome-address">
            <span className="mono welcome-url">{address}</span>
            {window.isSecureContext && navigator.clipboard && (
              <button type="button" className="btn btn-sm" onClick={() => void copy()}>
                {t("copy")}
              </button>
            )}
          </div>
        </div>
        {failed && <Banner tone="crit" title={t("loadFailed")}>{failed}</Banner>}
        {d.accepted ? (
          <Banner tone="ok" title={t("doneTitle")}>
            <Rich text={t("doneBody")} />
          </Banner>
        ) : (
          d.mode === "popup" && (
            <button type="button" className="btn btn-primary btn-block" disabled={busy} onClick={() => void accept()}>
              {t("continue")}
            </button>
          )
        )}
        <a className="btn btn-block" href="/">
          {t("here")}
        </a>
      </div>
    </AuthFrame>
  );
}
