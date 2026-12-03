// Localized versions of @outpost/ui's text helpers (ago, bytes): the same
// look (mono, upper case for ages), in the language in use.
import { defineMessages, formatNumber, getLocale, translate } from "./i18n";

const messages = defineMessages({
  en: {
    never: "NEVER",
    justNow: "JUST NOW",
    min: "{n} MIN AGO",
    h: "{n} H AGO",
    d: "{n} D AGO",
    units: "B KB MB GB TB",
  },
  de: {
    never: "NIE",
    justNow: "GERADE EBEN",
    min: "VOR {n} MIN",
    h: "VOR {n} H",
    d: "VOR {n} T",
    units: "B KB MB GB TB",
  },
  fr: {
    never: "JAMAIS",
    justNow: "À L'INSTANT",
    min: "IL Y A {n} MIN",
    h: "IL Y A {n} H",
    d: "IL Y A {n} J",
    units: "o Ko Mo Go To",
  },
  it: {
    never: "MAI",
    justNow: "ORA",
    min: "{n} MIN FA",
    h: "{n} H FA",
    d: "{n} G FA",
    units: "B KB MB GB TB",
  },
});

/** Data age from unix seconds: "JUST NOW", "3 MIN AGO", "2 H AGO", "4 D AGO", "NEVER". */
export function ago(seconds: number | null | undefined, now = Date.now() / 1000): string {
  const t = translate(messages);
  if (!seconds) return t("never");
  const d = now - seconds;
  if (d < 60) return t("justNow");
  if (d < 3600) return t("min", { n: Math.floor(d / 60) });
  if (d < 86400) return t("h", { n: Math.floor(d / 3600) });
  return t("d", { n: Math.floor(d / 86400) });
}

/** The byte units of the language in use: B KB MB GB TB (o Ko Mo Go To in French). */
export function byteUnits(): string[] {
  return translate(messages)("units").split(" ");
}

/** A number with a fixed count of decimals in the language's format. */
export function fixed(n: number, digits: number): string {
  return formatNumber(n, getLocale(), { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false });
}

/** "1.4 GB" (outpost.js `bytes`), "—" without a value. */
export function bytes(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return "—";
  const units = byteUnits();
  if (n < 1024) return `${n} ${units[0]}`;
  let v = n / 1024;
  let i = 1;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${fixed(v, v >= 100 || i === 1 ? 0 : 1)} ${units[i]}`;
}
