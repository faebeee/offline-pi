import { useSyncExternalStore } from "react";

/**
 * outpost as an installed app (manifest, icons, service worker sw/sw.js).
 * The worker keeps the app shell and the last-seen board and notes; it
 * only runs on a secure connection (https:// with the outpost certificate,
 * or localhost), so on plain http:// none of this happens.
 */

/** Chrome's install prompt (not in the DOM types). */
type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

export type PwaState = {
  /** a worker controls this page (the app works without the Pi) */
  worker: boolean;
  /**
   * the worker could not be set up: on https:// mostly a certificate this
   * device doesn't trust yet (browsers refuse workers past the warning)
   */
  workerFailed: boolean;
  /** the Pi didn't answer: the board and notes come from this device */
  offline: boolean;
  /** when the oldest copy shown was saved (ms), while offline */
  savedAt: number | null;
  /** a new version is installed and waits for a reload */
  updateReady: boolean;
  /** the browser offers its own install dialog (Chrome, Edge, Android) */
  canInstall: boolean;
  /** running as the installed app */
  installed: boolean;
};

let state: PwaState = {
  worker: false,
  workerFailed: false,
  offline: false,
  savedAt: null,
  updateReady: false,
  canInstall: false,
  installed: false,
};
const listeners = new Set<() => void>();
let installPrompt: InstallPrompt | null = null;
let waiting: ServiceWorker | null = null;

function set(patch: Partial<PwaState>) {
  const next = { ...state, ...patch };
  if (Object.keys(next).every((k) => next[k as keyof PwaState] === state[k as keyof PwaState])) return;
  state = next;
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function usePwa(): PwaState {
  return useSyncExternalStore(subscribe, () => state);
}

const standalone = () =>
  window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** Registers the worker and listens to it; once, from main.tsx. */
export function startPwa() {
  set({ installed: standalone() });
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    installPrompt = e as InstallPrompt;
    set({ canInstall: true });
  });
  window.addEventListener("appinstalled", () => {
    installPrompt = null;
    set({ canInstall: false, installed: standalone() });
  });
  followTheme();

  // the worker: built files only (vite dev serves none), secure contexts only
  if (!import.meta.env.PROD || !("serviceWorker" in navigator) || !window.isSecureContext) return;
  const sw = navigator.serviceWorker;
  set({ worker: !!sw.controller });

  sw.addEventListener("message", (e: MessageEvent<{ type?: string; savedAt?: number | null }>) => {
    if (e.data?.type === "live") set({ offline: false, savedAt: null });
    if (e.data?.type === "offline") {
      const at = e.data.savedAt ?? null;
      set({ offline: true, savedAt: state.offline && state.savedAt !== null && at !== null ? Math.min(state.savedAt, at) : at });
    }
  });

  let reloading = false;
  sw.addEventListener("controllerchange", () => {
    set({ worker: true });
    // only when the user asked for the new version (applyUpdate)
    if (waiting && !reloading) {
      reloading = true;
      window.location.reload();
    }
  });

  void sw
    .register("/sw.js", { scope: "/", updateViaCache: "none" })
    .then((reg) => {
      const watch = (w: ServiceWorker | null) => {
        if (!w) return;
        const check = () => {
          // installed while an older worker controls the page: an update
          if (w.state === "installed" && sw.controller) {
            waiting = w;
            set({ updateReady: true });
          }
        };
        check();
        w.addEventListener("statechange", check);
      };
      watch(reg.waiting);
      reg.addEventListener("updatefound", () => watch(reg.installing));
      // a phone back on the hotspot: look for a new version
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") void reg.update().catch(() => undefined);
      });
    })
    .catch(() => set({ workerFailed: true }));
}

/** Moves to the new version: the waiting worker takes over, the page reloads. */
export function applyUpdate() {
  if (waiting) waiting.postMessage({ type: "skip-waiting" });
  else window.location.reload();
}

/** Opens the browser's install dialog (where it has one). */
export async function promptInstall(): Promise<boolean> {
  const p = installPrompt;
  if (!p) return false;
  installPrompt = null;
  set({ canInstall: false });
  await p.prompt();
  return (await p.userChoice).outcome === "accepted";
}

/** Forgets the saved board and notes of this device (logout). */
export async function clearOfflineData() {
  navigator.serviceWorker?.controller?.postMessage({ type: "clear-data" });
  try {
    if ("caches" in window) await caches.delete("outpost-data");
  } catch {
    // no Cache API (plain http://): nothing was saved
  }
}

/** The browser's bar and the app's title bar in the theme's ground colour. */
function followTheme() {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) return;
  const apply = () => {
    const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
    if (bg) meta.content = bg;
  };
  apply();
  new MutationObserver(apply).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
}
