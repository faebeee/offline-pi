import { useConnectInfo } from "@outpost/api-client";
import { Dialog } from "../../app/Dialog";
import { QrCode } from "./qr";
import "./connect.css";
import { useT } from "../../app/i18n";
import { frameMessages } from "../../app/messages";

const LOOPBACK = /^(localhost|127\.|\[::1\])/;

/**
 * The address another phone reaches Outpost on: this browser's own, or,
 * when this browser is on the Pi itself (localhost), the first local
 * network address (the hotspot's first; domain connect).
 */
export function useShareOrigin(): string {
  const local = LOOPBACK.test(window.location.hostname);
  const info = useConnectInfo({ query: { enabled: local, staleTime: 60_000 } });
  if (!local) return window.location.origin;
  return info.data?.addresses[0]?.url ?? window.location.origin;
}

/** A QR code to scan with a phone, with what it holds written below. */
export function QrDialog({
  title,
  text,
  label,
  children,
  onClose,
}: {
  title: string;
  /** what the code holds */
  text: string;
  /** what it is, for screen readers */
  label: string;
  /** a line on what scanning does */
  children?: React.ReactNode;
  onClose: () => void;
}) {
  const t = useT(frameMessages);
  return (
    <Dialog
      title={title}
      onClose={onClose}
      actions={
        <button type="button" className="btn" onClick={onClose}>
          {t("close")}
        </button>
      }
    >
      <QrCode text={text} label={label} className="qr-dialog-code" />
      <p className="mono qr-dialog-text">{text}</p>
      {children && <p className="help">{children}</p>}
    </Dialog>
  );
}
