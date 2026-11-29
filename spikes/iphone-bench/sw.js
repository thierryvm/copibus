// Cache-first service worker so the bench opens offline (airplane mode test).
// It also receives Web Push messages for test 6 and logs when they arrive.
const CACHE = "bench-v7";
const FILES = ["./", "index.html", "app.js", "manifest.webmanifest", "icon-180.png"];
// Not prefixed with "bench-", so a new app version does not wipe the push log.
const PUSH_LOG = "pushlog-v1", PUSH_LOG_KEY = "push-log-v2.json", PUSH_LOG_MAX = 10;

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("bench-") && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((r) => r || fetch(e.request)));
});

// Push events can overlap: each read-modify-write waits for the previous one.
let logQueue = Promise.resolve();
function logPush(data) {
  const run = logQueue.then(() => writeLog(data));
  logQueue = run.catch(() => {});
  return run;
}
async function writeLog(data) {
  const c = await caches.open(PUSH_LOG);
  const old = await c.match(PUSH_LOG_KEY).then((r) => (r ? r.json() : null)).catch(() => null);
  const sentAt = Number.isFinite(data.sentAt) ? data.sentAt : null;
  const label = typeof data.label === "string" ? data.label.slice(0, 40) : "";
  const items = [...(Array.isArray(old?.items) ? old.items : []), { sentAt, receivedAt: Date.now(), label }].slice(-PUSH_LOG_MAX);
  const log = { count: ((old && old.count) || 0) + 1, items };
  await c.put(PUSH_LOG_KEY, new Response(JSON.stringify(log), { headers: { "Content-Type": "application/json" } }));
}

self.addEventListener("push", (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch { data = {}; }
  if (!data || typeof data !== "object") data = {};
  const title = typeof data.title === "string" ? data.title.slice(0, 60) : "Copibus banc";
  const body = typeof data.body === "string" ? data.body.slice(0, 200) : "Notification push de test.";
  // The receipt is written first, so "Dernière reçue" is up to date when the user
  // opens the app from the notification. iOS revokes the subscription if a push
  // shows no notification, so it is shown even when logging fails, and says so.
  e.waitUntil((async () => {
    let logged = true;
    try { await logPush(data); } catch { logged = false; }
    await self.registration.showNotification(title, { body: logged ? body : `${body} (réception non notée)`, tag: "bench-push" });
  })());
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((cs) => {
    // Only a window of the bench itself, never another page of the same origin.
    const c = cs.find((w) => w.url.startsWith(self.registration.scope) && "focus" in w);
    return c ? c.focus() : self.clients.openWindow("./");
  }));
});
