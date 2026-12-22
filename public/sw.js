// Lets the app open and show the last known boards without a connection. Edits made offline are sent by src/offline.ts.
const APP = "app", API = "api";
const find = (key) => caches.match(key, { ignoreVary: true }); // the server sends Vary: Origin, and scripts are asked for with an Origin
addEventListener("install", () => skipWaiting());
addEventListener("activate", (e) => e.waitUntil(clients.claim()));

const keep = async (name, key, res) => (await caches.open(name)).put(key, res);

// Newest when the network answers, the last copy when it doesn't (or takes over 5 seconds)
function networkFirst(e, name, key) {
  const saved = () => find(key);
  const live = fetch(e.request).then((res) => {
    if (res.ok) e.waitUntil(keep(name, key, res.clone()).catch(() => {}));
    if (res.status === 401 && key.endsWith("/api/me")) e.waitUntil(caches.delete(API)); // signed out: forget the account's data
    return res;
  });
  const slow = new Promise((r) => setTimeout(r, 5000)).then(saved).then((hit) => hit ?? live);
  return Promise.race([live.catch(async (x) => { const hit = await saved(); if (hit) return hit; throw x; }), slow]);
}

// Built files have a hash in their name and never change
const cacheFirst = async (e) => (await find(e.request)) ?? fetch(e.request).then((res) => {
  if (res.ok) e.waitUntil(keep(APP, e.request, res.clone()).catch(() => {}));
  return res;
});

addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  const url = new URL(e.request.url), own = url.origin === location.origin;
  if (own && e.request.mode === "navigate") e.respondWith(networkFirst(e, APP, "/"));
  else if (own && url.pathname.startsWith("/api/")) e.respondWith(networkFirst(e, API, url.href));
  else if ((own && url.pathname.startsWith("/assets/")) || url.hostname === "esm.sh") e.respondWith(cacheFirst(e)); // esm.sh: the editor's drawing fonts
  else if (own && /\.(svg|png|webmanifest)$/.test(url.pathname)) e.respondWith(networkFirst(e, APP, url.href));
});
