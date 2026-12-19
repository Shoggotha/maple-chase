// Keeps a copy of everything the map has loaded, so it still opens where there is no signal. Always asks the network first;
// the copy is used only when the network fails or takes more than 6 seconds.
const CACHE = "maple-chase-1";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil((async () => { for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k); await self.clients.claim(); })()));
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url); if (e.request.method !== "GET" || (u.origin !== location.origin && !/(^|\.)(googleapis|gstatic)\.com$/.test(u.hostname))) return;
  e.respondWith((async () => {
    const store = await caches.open(CACHE), net = fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); e.waitUntil(store.put(e.request, c).catch(() => {})); } return r; });
    net.catch(() => {});
    try { return await Promise.race([net, new Promise((_, no) => setTimeout(() => no(new Error("slow")), 6000))]); }
    catch (err) { return (await store.match(e.request)) || (e.request.mode === "navigate" && await store.match(e.request, { ignoreSearch: true })) || net; }
  })());
});
