import { getDashboardGetQueryKey, useDashboardGet, type AttentionItem } from "@outpost/api-client";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { useT } from "../../app/i18n";
import { useSocketEvent } from "../../app/realtime";
import { useAlertText } from "./alertText";
import { homeMessages } from "./messages";

/**
 * Alerts on this device: a system notification when something on Home's
 * "needs a look" list appears or gets worse (an expired supply, a new need
 * on the board, a mission under way, under-voltage for admins). Shown by the
 * app while it is open, in a tab or installed, also in the background: an
 * offline outpost has no push service, so a closed app gets nothing. Per
 * device (localStorage), off until switched on (account button).
 */

const PREF = "outpost.alerts";
const STATE = "outpost.alerts.state";
/** How often the watcher asks while no live event came. */
const POLL_MS = 60_000;
/** An item that went away and came back within this time is not news again (a temperature around its limit). */
export const QUIET_MS = 30 * 60_000;

/** What was last notified per item: its tone, its count, and when it was last seen. */
export type AlertState = Record<string, { tone: string; value: number; seen: number }>;

const RANK: Record<string, number> = { info: 0, cau: 1, crit: 2 };
/** Kinds whose value is a count: more of it is news (one more expired item, a new need). */
const COUNTED = new Set(["supplies.expired", "supplies.expiring", "supplies.low", "board.needs"]);

/**
 * Which items to notify, and the new state. New: not in the state (or gone
 * for longer than QUIET_MS), a worse tone, or a higher count. The state
 * keeps what went away for QUIET_MS.
 */
export function nextAlerts(state: AlertState, items: AttentionItem[], now: number): { notify: AttentionItem[]; state: AlertState } {
  const next: AlertState = {};
  const notify: AttentionItem[] = [];
  for (const a of items) {
    const was = state[a.id];
    const fresh = !was || now - was.seen > QUIET_MS;
    const worse = !!was && (RANK[a.tone] ?? 0) > (RANK[was.tone] ?? 0);
    const more = !!was && COUNTED.has(a.kind) && a.value > was.value;
    if (fresh || worse || more) notify.push(a);
    // the worst tone while it stays (no news when it eases and worsens again); the count as it is now
    const keep = was && !fresh && (RANK[was.tone] ?? 0) > (RANK[a.tone] ?? 0);
    next[a.id] = { tone: keep ? was.tone : a.tone, value: a.value, seen: now };
  }
  for (const [id, was] of Object.entries(state)) {
    if (!next[id] && now - was.seen <= QUIET_MS) next[id] = was;
  }
  return { notify, state: next };
}

// ------------------------------------------------------- preference ----

const listeners = new Set<() => void>();
const read = () => typeof localStorage !== "undefined" && localStorage.getItem(PREF) === "on";

/** Whether this browser can show alerts at all: notifications need a secure connection (HTTPS). */
export function alertsSupported(): boolean {
  return typeof window !== "undefined" && window.isSecureContext && "Notification" in window;
}

/** Alerts switched on here, and the browser allows them. */
export function useAlertsOn(): boolean {
  const on = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    read,
    () => false,
  );
  return on && alertsSupported() && Notification.permission === "granted";
}

/** Switch alerts on (asks the browser's permission; must run from a tap) or off. false: the browser refused. */
export async function setAlerts(on: boolean): Promise<boolean> {
  if (on) {
    if (!alertsSupported()) return false;
    const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
    if (permission !== "granted") return false;
    localStorage.setItem(PREF, "on");
  } else {
    localStorage.removeItem(PREF);
    localStorage.removeItem(STATE);
  }
  for (const l of listeners) l();
  return true;
}

function loadState(): AlertState | null {
  try {
    const raw = localStorage.getItem(STATE);
    return raw ? (JSON.parse(raw) as AlertState) : null;
  } catch {
    return null;
  }
}

/** A same-origin path from core ("/supplies"), never another site. */
const safePath = (link: string | null | undefined) => (link && link.startsWith("/") && !link.startsWith("//") ? link : "/");

async function show(title: string, body: string, tag: string, link: string): Promise<void> {
  const options: NotificationOptions = { body, tag, icon: "/icon-192.png", badge: "/icon-192.png", data: { link } };
  // a phone only shows them through the service worker
  const reg = await navigator.serviceWorker?.getRegistration().catch(() => undefined);
  if (reg) await reg.showNotification(title, options);
  else {
    const n = new Notification(title, options);
    n.onclick = () => {
      window.focus();
      window.location.assign(link);
    };
  }
}

// ---------------------------------------------------------- watcher ----

/** In the frame (every screen): watches the digest while alerts are on. */
export function AlertWatcher() {
  const on = useAlertsOn();
  return on ? <Watcher /> : null;
}

function Watcher() {
  const t = useT(homeMessages);
  const text = useAlertText();
  const qc = useQueryClient();
  const dash = useDashboardGet({ query: { refetchInterval: POLL_MS, refetchIntervalInBackground: true } });
  const refresh = () => void qc.invalidateQueries({ queryKey: getDashboardGetQueryKey() });
  useSocketEvent("/board", "changed", refresh);
  useSocketEvent("/supplies", "changed", refresh);
  useSocketEvent("/missions", "changed", refresh);
  const textRef = useRef(text);
  textRef.current = text;

  const d = dash.data;
  useEffect(() => {
    if (!d) return;
    const now = Date.now();
    const before = loadState();
    const { notify, state } = nextAlerts(before ?? {}, d.attention, now);
    localStorage.setItem(STATE, JSON.stringify(state));
    // switched on just now: what is already on the list is not news
    if (!before) return;
    for (const a of notify) {
      const title = a.tone === "crit" ? t("alertCrit", { name: d.name }) : t("alertTitle", { name: d.name });
      void show(title, textRef.current(a), a.id, safePath(a.link)).catch(() => undefined);
    }
  }, [d, t]);
  return null;
}
