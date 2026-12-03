// Translations of the web app: English (the source), German, French and
// Italian. No library: each feature keeps its strings next to its code in a
// `messages.ts` (`defineMessages`), every language with exactly the keys of
// English (the type checker refuses a missing or extra one), and reads them
// with `useT(messages)`. The language is a per-device choice (Account dialog,
// login screen), stored in localStorage; without one the browser's language
// is used. What core sends (error messages, the docs) stays English.
import { useSyncExternalStore } from "react";

export const LOCALES = [
  { id: "en", label: "English" },
  { id: "de", label: "Deutsch" },
  { id: "fr", label: "Français" },
  { id: "it", label: "Italiano" },
] as const;

export type Locale = (typeof LOCALES)[number]["id"];

/**
 * A message: text with `{name}` placeholders, or plural forms picked by the
 * `count` variable (`Intl.PluralRules`; `zero` wins for 0 when given).
 */
export type Plural = { zero?: string; one: string; other: string };
export type Msg = string | Plural;
export type Vars = Record<string, string | number>;

/** The other languages: the same keys as English, a plural where English has one. */
export type Translation<E extends Record<string, Msg>> = { [K in keyof E]: E[K] extends string ? string : Plural };

export type Messages<E extends Record<string, Msg>> = { en: E } & { [L in Exclude<Locale, "en">]: Translation<E> };

/** A feature's strings in every language; the keys come from English. */
export function defineMessages<const E extends Record<string, Msg>>(m: Messages<E>): Messages<E> {
  return m;
}

export type T<E extends Record<string, Msg>> = (key: keyof E & string, vars?: Vars) => string;

// ------------------------------------------------------------------ state --

const KEY = "outpost:lang";
const isLocale = (v: unknown): v is Locale => LOCALES.some((l) => l.id === v);

function stored(): Locale | null {
  try {
    const v = localStorage.getItem(KEY);
    return isLocale(v) ? v : null;
  } catch {
    return null;
  }
}

/** The browser's first language Outpost has, else English. */
export function browserLocale(): Locale {
  const langs = typeof navigator === "undefined" ? [] : (navigator.languages ?? [navigator.language]);
  for (const l of langs) {
    const base = l?.slice(0, 2).toLowerCase();
    if (isLocale(base)) return base;
  }
  return "en";
}

let current: Locale = stored() ?? browserLocale();
const listeners = new Set<() => void>();

function applyDocument() {
  if (typeof document !== "undefined") document.documentElement.lang = current;
}
applyDocument();

/** The language in use. Outside React (helpers called while rendering) too. */
export function getLocale(): Locale {
  return current;
}

/** Whether the language was chosen on this device (not the browser's). */
export function isLocaleChosen(): boolean {
  return stored() !== null;
}

/** Switch the language on this device; every screen follows at once. */
export function setLocale(locale: Locale | null) {
  try {
    if (locale) localStorage.setItem(KEY, locale);
    else localStorage.removeItem(KEY);
  } catch {
    // storage blocked: the choice lasts until reload
  }
  current = locale ?? browserLocale();
  applyDocument();
  for (const l of listeners) l();
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** The language in use, re-rendering when it changes. */
export function useLocale(): Locale {
  return useSyncExternalStore(subscribe, getLocale, getLocale);
}

// ------------------------------------------------------------- translate --

const plurals = new Map<Locale, Intl.PluralRules>();
function plural(locale: Locale, n: number): "one" | "other" {
  let rules = plurals.get(locale);
  if (!rules) plurals.set(locale, (rules = new Intl.PluralRules(locale)));
  return rules.select(n) === "one" ? "one" : "other";
}

function format(locale: Locale, msg: Msg, vars?: Vars): string {
  let text: string;
  if (typeof msg === "string") text = msg;
  else {
    const n = Number(vars?.count ?? 0);
    text = n === 0 && msg.zero !== undefined ? msg.zero : msg[plural(locale, n)];
  }
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (all, name: string) => {
    const v = vars[name];
    if (v === undefined) return all;
    return typeof v === "number" ? formatNumber(v, locale) : v;
  });
}

/** Translate with the current language, without subscribing (helpers). */
export function translate<E extends Record<string, Msg>>(messages: Messages<E>, locale: Locale = current): T<E> {
  const table = messages[locale] as Record<string, Msg>;
  const en = messages.en as Record<string, Msg>;
  return (key, vars) => format(locale, table[key] ?? en[key] ?? key, vars);
}

/** A feature's `t()`, re-rendering the component when the language changes. */
export function useT<E extends Record<string, Msg>>(messages: Messages<E>): T<E> {
  return translate(messages, useLocale());
}

// ---------------------------------------------------------------- format --

/** A number in the current language's format (1'234.5, 1.234,5, ...). */
export function formatNumber(n: number, locale: Locale = current, opts?: Intl.NumberFormatOptions): string {
  return n.toLocaleString(locale, opts);
}

/** A date (and time) in the current language. */
export function formatDate(d: Date | number | string, opts: Intl.DateTimeFormatOptions, locale: Locale = current): string {
  return new Date(d).toLocaleString(locale, opts);
}

/** A list: "a, b and c" / "a, b und c" / ... */
export function formatList(items: string[], locale: Locale = current): string {
  return new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(items);
}

/** "3 minutes ago", "in 2 days", ... */
export function formatRelative(value: number, unit: Intl.RelativeTimeFormatUnit, locale: Locale = current): string {
  return new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(value, unit);
}
