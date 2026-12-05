/* Outpost's service worker: the app shell offline, and the last-seen board
   and notes. Built by serviceWorker() in vite.config.ts, which puts VERSION and
   PRECACHE (every file of the build) in place of the line below. Plain
   JavaScript: it runs as is, nothing bundles it. */
/* global self, caches, fetch, Response, Headers, URL, AbortController, setTimeout, clearTimeout */
/* __OUTPOST_BUILD__ */

const SHELL = `outpost-shell-${VERSION}`;
/** API answers kept for offline use; emptied on login, logout and an update */
const DATA = "outpost-data";
/** how long an API call may take before the saved copy is shown */
const API_TIMEOUT_MS = 5000;
/** a header on saved API answers: when they were saved (ms) */
const SAVED = "x-outpost-saved";

/**
 * The API answers kept for offline use: what the frame needs (login state,
 * the module list) and the board and the notes. Nothing else: every other
 * screen needs the Pi anyway.
 */
const KEEP = [
  /^\/api\/auth\/state$/,
  /^\/api\/modules$/,
  // Home's digest (every account; an admin's also names the Pi's state, dropped on logout like the rest)
  /^\/api\/dashboard$/,
  /^\/api\/board\/(status|posts)$/,
  /^\/api\/notes$/,
  /^\/api\/notes\/[^/]+$/,
];

/** Never the web app (the same list as core's platform/web/web.ts), plus the certificate. */
const NOT_WEB = /^\/(api|svc|socket\.io|ui)(\/|$)|^\/outpost-ca\.crt$/;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL).then((cache) => cache.addAll(PRECACHE.map((url) => new Request(url, { cache: "reload" })))),
  );
  // no skipWaiting: an open page may still load chunks of its own version;
  // the page offers "Reload" and sends "skip-waiting" (src/app/pwa.ts)
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        // older shells; saved answers may not fit the new version's screens
        if (key.startsWith("outpost-") && key !== SHELL) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  const type = event.data && event.data.type;
  if (type === "skip-waiting") void self.skipWaiting();
  if (type === "clear-data") event.waitUntil(caches.delete(DATA));
});

// a tapped alert (features/home/alerts): to its screen, in an open window of the app if there is one
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const raw = event.notification.data && event.notification.data.link;
  const link = typeof raw === "string" && raw.startsWith("/") && !raw.startsWith("//") ? raw : "/";
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const win = wins.find((w) => new URL(w.url).origin === self.location.origin);
      if (win) {
        await win.focus();
        await win.navigate(link).catch(() => undefined);
      } else await self.clients.openWindow(link);
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const path = url.pathname.toLowerCase().replace(/\/{2,}/g, "/");

  if (req.method !== "GET") {
    // another account may log in next: nothing of this one stays behind
    if (path === "/api/auth/logout" || path === "/api/auth/login") event.waitUntil(caches.delete(DATA));
    return;
  }
  if (req.mode === "navigate" && !NOT_WEB.test(path) && !/\.[a-z0-9]+$/.test(path)) {
    event.respondWith(shell(req));
    return;
  }
  if (path.startsWith("/assets/") || PRECACHE.includes(url.pathname)) {
    event.respondWith(cacheFirst(req));
    return;
  }
  if (KEEP.some((re) => re.test(path)) && !url.search) {
    event.respondWith(networkFirst(event, req, path));
  }
  // everything else (the rest of the API, /svc, Socket.IO): straight to the Pi
});

/** A page load: the app from the cache, at once, whether the Pi answers or not. */
async function shell(req) {
  const cache = await caches.open(SHELL);
  return (await cache.match("/index.html")) || fetch(req);
}

/** Built files carry a hash in their name: a saved copy is always right. */
async function cacheFirst(req) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(req, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok && new URL(req.url).pathname.startsWith("/assets/")) await cache.put(req, res.clone());
  return res;
}

/**
 * The Pi's answer when it gives one in time (and a copy saved for later);
 * the saved copy when it doesn't, and the page is told (an "offline"
 * message with the copy's age).
 */
async function networkFirst(event, req, path) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), API_TIMEOUT_MS);
  let res;
  try {
    res = await fetch(req, { signal: ctrl.signal });
  } catch {
    res = null;
  } finally {
    clearTimeout(timer);
  }
  if (res) {
    event.waitUntil(keep(path, req, res.clone()));
    if (res.status < 500) void tell(event.clientId, { type: "live" });
    return res;
  }
  const hit = await (await caches.open(DATA)).match(req, { ignoreVary: true });
  if (!hit) return Response.error();
  void tell(event.clientId, { type: "offline", savedAt: Number(hit.headers.get(SAVED)) || null });
  return hit;
}

/** Saves an answer; logged out (or the session ended): forgets everything. */
async function keep(path, req, res) {
  if (res.status === 401 || (path === "/api/auth/state" && !(await res.clone().json().catch(() => ({}))).user)) {
    await caches.delete(DATA);
    return;
  }
  if (!res.ok) return;
  const headers = new Headers(res.headers);
  headers.set(SAVED, String(Date.now()));
  const copy = new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers });
  await (await caches.open(DATA)).put(req, copy);
}

async function tell(clientId, msg) {
  const list = clientId ? [await self.clients.get(clientId)] : await self.clients.matchAll({ type: "window" });
  for (const c of list) if (c) c.postMessage(msg);
}
