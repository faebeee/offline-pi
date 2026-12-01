import { encode } from "uqr";

/** Quiet zone around the code, in modules (the QR standard asks for 4). */
const QUIET = 4;

/**
 * A QR code as SVG: black modules on a white panel in both themes (many
 * phone cameras can't read light-on-dark codes). One path, crisp at any
 * size; LABEL is what it holds, for screen readers.
 */
export function QrCode({ text, label, className = "" }: { text: string; label: string; className?: string }) {
  const { data, size } = encode(text, { ecc: "M", border: 0 });
  const full = size + QUIET * 2;
  let d = "";
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) if (data[y]?.[x]) d += `M${x + QUIET} ${y + QUIET}h1v1h-1z`;
  }
  return (
    <svg className={`qr ${className}`} viewBox={`0 0 ${full} ${full}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect width={full} height={full} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}

/** Characters with a meaning in the Wi-Fi QR format get a backslash. */
const esc = (s: string) => s.replace(/([\\;,":])/g, "\\$1");

/**
 * The text of a Wi-Fi QR code (the format phone cameras understand):
 * WIFI:T:WPA;S:<name>;P:<password>;H:true;; (T:nopass for an open network).
 */
export function wifiQrText(w: { ssid: string; password: string | null; hidden: boolean }): string {
  const auth = w.password ? `T:WPA;S:${esc(w.ssid)};P:${esc(w.password)};` : `T:nopass;S:${esc(w.ssid)};`;
  return `WIFI:${auth}${w.hidden ? "H:true;" : ""};`;
}
