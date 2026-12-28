/* LeakSök offline (service worker).

   All data ligger redan i IndexedDB på enheten. Det här gör att även själva
   appen startar utan nät: i en källare, i en brunn eller i bilen utan
   täckning. Dessutom tar den emot exporter som delas till den installerade
   appen (Dela → LeakSök på Android).

   Regler:
   - Bara GET mot samma ursprung och mot de två CDN:er som levererar
     Excel-läsaren och kartan hanteras (cdn.sheetjs.com svarar med max-age=0,
     så utan detta kan Excel inte läsas utan nät). /api/* (AI, adresser,
     sessioner) och allt annat (kartplattor, ruttning, adressök) går förbi.
   - Nätet först, alltid: uppkopplad beter sig appen exakt som utan service
     worker. Cachen används bara när nätet inte svarar inom WAIT_MS eller inte
     svarar alls. Därför kan en fil som ändrats utan ny ?v= aldrig fastna.
   - Cachen hålls till två versioner av appen (den senaste och den före), så
     att en sida som laddas från cachen medan en ny version hämtas får sina
     egna filer.
   - Byt CACHE vid en ändring här som kräver att gammal cache kastas.
   Avinstallera: ersätt filen med en som anropar self.registration.unregister(). */

const CACHE = "leaksok-app-v1";
const SHARE_CACHE = "leaksok-share";
const WAIT_MS = 3500;
const META = "__leaksok-versions";
const CDN_HOSTS = ["cdn.jsdelivr.net", "cdn.sheetjs.com"];

// ---- rena hjälpfunktioner (testas i tests/offline.test.js) ----

// Filerna som sidan själv laddar: egna skript, stilmallar, manifest och
// ikoner, plus biblioteken från CDN_HOSTS. Används för att fylla cachen och
// för att rensa den.
function assetUrls(html, base) {
  const origin = new URL(base).origin;
  const api = new URL("api/", base).pathname;
  const out = new Set();
  const tags = String(html).match(/<(?:script|link)\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const attr = tag.match(/\s(?:src|href)\s*=\s*["']([^"']+)["']/i);
    if (!attr) continue;
    let url;
    try { url = new URL(attr[1], base); } catch { continue; }
    if (url.origin === origin ? url.pathname.startsWith(api) : !(url.protocol === "https:" && CDN_HOSTS.includes(url.hostname))) continue;
    url.hash = "";
    out.add(url.href);
  }
  return [...out];
}

// "page" = själva appen (index.html), "file" = övriga egna filer, "cdn" =
// Excel-läsaren och kartbiblioteket, "share" = en export som delas till
// appen, null = går förbi orört.
function kind(method, href, mode, scope) {
  const url = new URL(href);
  const root = new URL(scope);
  if (url.origin !== root.origin) return method === "GET" && url.protocol === "https:" && CDN_HOSTS.includes(url.hostname) ? "cdn" : null;
  if (!url.pathname.startsWith(root.pathname)) return null;
  const page = url.pathname === root.pathname || url.pathname === new URL("index.html", root).pathname;
  if (method === "POST" && page && url.searchParams.has("share-target")) return "share";
  if (method !== "GET") return null;
  if (url.pathname.startsWith(new URL("api/", root).pathname)) return null;
  if (url.pathname === new URL("sw.js", root).pathname) return null;
  if (page) return "page";
  return mode === "navigate" ? null : "file";
}

// Håll två versioner: den sidan nyss hämtade och den före. Allt med ?v= och
// alla CDN-filer som ingen av dem använder tas bort. Egna filer utan ?v=
// (ikoner, manifest) rörs inte.
function nextVersions(meta, wanted, cached) {
  const current = [...new Set(wanted)].sort();
  const before = meta && Array.isArray(meta.current) ? meta.current : [];
  const same = before.length === current.length && before.every((url, i) => url === current[i]);
  const next = same ? { current, previous: Array.isArray(meta.previous) ? meta.previous : [] } : { current, previous: before };
  const keep = new Set([...next.current, ...next.previous]);
  const remove = cached.filter((href) => {
    try {
      const url = new URL(href);
      return (url.searchParams.has("v") || CDN_HOSTS.includes(url.hostname)) && !keep.has(href);
    } catch { return false; }
  });
  return { meta: next, remove };
}

const EXPORT_TYPES = {
  "text/csv": ".csv", "application/csv": ".csv", "text/comma-separated-values": ".csv",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  "application/vnd.ms-excel": ".xls",
};

// En delad fil kan sakna ändelse (vissa e-postappar). Appen läser bara
// .xlsx/.xls/.csv, så ändelsen läggs till från filtypen när den går att se.
function sharedName(name, type) {
  const clean = String(name || "").split(/[\\/]/).pop().trim() || "delad-export";
  if (/\.(xlsx|xls|csv)$/i.test(clean)) return clean;
  const ext = EXPORT_TYPES[String(type || "").split(";")[0].trim().toLowerCase()];
  return ext ? clean + ext : clean;
}

if (typeof module === "object" && module.exports) module.exports = { assetUrls, kind, nextVersions, sharedName, CACHE, SHARE_CACHE, WAIT_MS, CDN_HOSTS };

// ---- service worker ----

if (typeof ServiceWorkerGlobalScope !== "undefined" && self instanceof ServiceWorkerGlobalScope) {
  const scope = () => self.registration.scope;
  const pageKey = () => new URL("./", scope()).href;
  const metaKey = () => new URL(META, scope()).href;

  // Bara hela, läsbara svar sparas: aldrig fel, aldrig ogenomskinliga svar.
  const storable = (response) => response.ok && (response.type === "basic" || response.type === "cors");

  // Skript- och stilmallstaggar hämtar CDN-filer utan CORS, och ett sådant
  // svar går inte att granska. Hämta med CORS (båda CDN:erna tillåter det) så
  // att bara riktiga svar sparas; går det inte, hämta som sidan bad om.
  const fetchCdn = (request) => fetch(request.url, { mode: "cors", credentials: "omit" }).catch(() => fetch(request));

  // En sparad sida får inte bära med sig "redirected": en sådan får inte
  // svara på en navigering.
  const plain = async (response) => new Response(await response.blob(), {
    status: response.status, statusText: response.statusText, headers: response.headers,
  });

  async function syncAssets(cache, html, settle = 0) {
    const wanted = assetUrls(html, scope());
    // Sidan som just laddas hämtar sina filer själv (och de sparas då);
    // vänta lite så att samma fil inte laddas ner två gånger.
    if (settle) await new Promise((resolve) => setTimeout(resolve, settle));
    await Promise.all(wanted.map(async (href) => {
      if (await cache.match(href)) return;
      try {
        const response = await (new URL(href).origin === self.location.origin ? fetch(href) : fetch(href, { mode: "cors", credentials: "omit" }));
        if (storable(response)) await cache.put(href, response);
      } catch { /* utan nät: nästa gång */ }
    }));
    const metaResponse = await cache.match(metaKey());
    let meta = null;
    try { meta = metaResponse ? await metaResponse.json() : null; } catch { meta = null; }
    const keys = (await cache.keys()).map((request) => request.url);
    const plan = nextVersions(meta, wanted, keys);
    await Promise.all(plan.remove.map((href) => cache.delete(href)));
    await cache.put(metaKey(), new Response(JSON.stringify(plan.meta), { headers: { "Content-Type": "application/json" } }));
  }

  const offlinePage = () => new Response(`<!doctype html><html lang="sv"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>LeakSök</title>
<body style="font:16px system-ui,sans-serif;background:#0B1A2E;color:#fff;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;text-align:center">
<div><h1 style="font-size:22px">LeakSök behöver nät en första gång</h1><p>Öppna appen en gång med nät. Sedan startar den även utan täckning.</p><p><button onclick="location.reload()" style="font:inherit;font-weight:800;background:#FFB000;color:#0B1A2E;border:0;border-radius:10px;padding:10px 18px">Försök igen</button></p></div></body></html>`,
  { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } });

  function respond(event, type) {
    const request = event.request;
    const key = type === "page" ? pageKey() : type === "cdn" ? request.url : request;
    const opened = caches.open(CACHE);
    let settle;
    event.waitUntil(new Promise((resolve) => { settle = resolve; }));
    const network = (type === "cdn" ? fetchCdn(request) : fetch(request)).then((response) => {
      if (storable(response)) {
        const copy = response.clone();
        const html = type === "page" ? response.clone() : null;
        settle((async () => {
          const cache = await opened;
          await cache.put(key, type === "page" ? await plain(copy) : copy);
          if (html && /text\/html/i.test(html.headers.get("Content-Type") || "")) await syncAssets(cache, await html.text(), 4000);
        })().catch(() => {}));
      } else settle();
      return response;
    }, (error) => { settle(); throw error; });
    network.catch(() => {});
    const cached = opened.then((cache) => cache.match(key)).catch(() => undefined);
    const wait = new Promise((resolve) => setTimeout(resolve, WAIT_MS, "wait"));
    return (async () => {
      try {
        const first = await Promise.race([network, wait]);
        if (first !== "wait") return first;
        return (await cached) || await network;
      } catch (error) {
        const hit = await cached;
        if (hit) return hit;
        if (type === "page" && request.mode === "navigate") return offlinePage();
        throw error;
      }
    })();
  }

  // Dela → LeakSök: filerna sparas en kort stund i en egen cache och sidan
  // öppnas med ?shared=1. Appen importerar dem när arbetsytan är upplåst.
  async function receiveShare(event) {
    try {
      const form = await event.request.formData();
      const files = form.getAll("exports").filter((file) => file && typeof file === "object" && "arrayBuffer" in file);
      const cache = await caches.open(SHARE_CACHE);
      for (const request of await cache.keys()) await cache.delete(request);
      const stamp = Date.now();
      await Promise.all(files.map((file, i) => cache.put(new URL(`__shared/${stamp}-${i}`, scope()).href, new Response(file, {
        headers: {
          "Content-Type": file.type || "application/octet-stream",
          "X-Name": encodeURIComponent(sharedName(file.name, file.type)),
          "X-Last-Modified": String(file.lastModified || stamp),
        },
      }))));
      return Response.redirect(new URL(`./?shared=${files.length}`, scope()).href, 303);
    } catch {
      return Response.redirect(new URL("./?shared=fel", scope()).href, 303);
    }
  }

  self.addEventListener("install", (event) => {
    event.waitUntil((async () => {
      try {
        const cache = await caches.open(CACHE);
        const response = await fetch(pageKey(), { cache: "no-cache" });
        if (response.ok) {
          const html = await response.clone().text();
          await cache.put(pageKey(), await plain(response));
          await syncAssets(cache, html);
        }
      } catch { /* utan nät fungerar den ändå som vanligt */ }
      await self.skipWaiting();
    })());
  });

  self.addEventListener("activate", (event) => {
    event.waitUntil((async () => {
      for (const name of await caches.keys()) if (name.startsWith("leaksok-app-") && name !== CACHE) await caches.delete(name);
    })());
  });

  self.addEventListener("fetch", (event) => {
    let type = null;
    try { type = kind(event.request.method, event.request.url, event.request.mode, scope()); } catch { type = null; }
    if (!type || event.request.headers.has("range")) return;
    event.respondWith(type === "share" ? receiveShare(event) : respond(event, type));
  });
}
