/* Installera och offline.

   - Registrerar sw.js så att appen startar utan nät (data finns redan i
     IndexedDB).
   - Visar Offline i sidhuvudet när nätet försvinner och säger vad som
     fortfarande fungerar.
   - Erbjuder Installera appen (Android/dator) eller visar hur man lägger den
     på hemskärmen (iPhone).
   - Tar emot exporter som delas till appen (Dela → LeakSök) eller öppnas med
     den (Öppna med → LeakSök på datorn) och importerar dem när arbetsytan är
     upplåst.
   - Säger till när en ny version finns, i stället för att ladda om mitt i
     arbetet.
   Rör aldrig analys, historik eller beslut: importen går genom samma
   LeakApp.handleFiles som Importera-knappen. */
(function (root) {
  const doc = root.document;
  const own = doc.currentScript?.src || "";
  const VERSION = (own.match(/[?&]v=([^&#]+)/) || [])[1] || "";
  const HINT_KEY = "leaksok-install-hint";
  const CHECK_EVERY = 20 * 60 * 1000;
  const SHARE_CACHE = "leaksok-share";

  const standalone = () => root.matchMedia?.("(display-mode: standalone)").matches || root.navigator.standalone === true;
  const ios = /iP(hone|ad|od)/.test(root.navigator.userAgent) || (root.navigator.platform === "MacIntel" && root.navigator.maxTouchPoints > 1);
  const phone = root.matchMedia?.("(max-width: 760px)");
  const secure = root.location.protocol === "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(root.location.hostname);

  // ---------------- notis ----------------
  // Egen ruta i stället för appens toast: en notis om ny version ska inte
  // skrivas över av "3 mätare → Bevaka" och tvärtom.
  let notice = null, noticeTimer = 0;
  function show(html, ms = 0) {
    if (!notice) {
      notice = doc.createElement("div");
      notice.id = "appNotice";
      notice.className = "app-notice";
      notice.setAttribute("role", "status");
      notice.setAttribute("aria-live", "polite");
      notice.addEventListener("click", onNotice);
      doc.body.append(notice);
    }
    notice.innerHTML = html;
    notice.hidden = false;
    // Ovanpå en öppen modal dialog syns bara det som ligger i den.
    const top = topDialog();
    if (top && notice.parentElement !== top) top.append(notice);
    else if (!top && notice.parentElement !== doc.body) doc.body.append(notice);
    clearTimeout(noticeTimer);
    if (ms) noticeTimer = setTimeout(hide, ms);
  }
  function hide() { if (notice) notice.hidden = true; clearTimeout(noticeTimer); }
  function topDialog(except = null) {
    const modal = (d) => { try { return d.matches(":modal"); } catch { return true; } };
    return [...doc.querySelectorAll("dialog[open]")].filter((d) => d !== except && modal(d)).at(-1) || null;
  }
  // Stängs dialogen som notisen ligger i flyttas den ut, annars försvinner den med dialogen.
  doc.addEventListener("close", (event) => {
    if (!notice || !(event.target instanceof HTMLDialogElement) || !event.target.contains(notice)) return;
    (topDialog(event.target) || doc.body).append(notice);
  }, true);

  function busy() {
    const app = root.LeakApp;
    if (app?.state?.importing || app?.folderImport?.isBusy?.()) return "Vänta tills importen är klar.";
    if (root.LeakAI?.busy?.()) return "Vänta tills AI-granskningen är klar.";
    return "";
  }

  function onNotice(event) {
    const act = event.target.closest("[data-notice]")?.dataset.notice;
    if (!act) return;
    if (act === "reload") {
      const wait = busy();
      if (wait) { show(`<span>${wait} Sedan kan du uppdatera.</span><button type="button" data-notice="reload">Uppdatera</button>`); return; }
      root.location.reload();
    }
    if (act === "install") install();
    if (act === "later") { hide(); try { localStorage.setItem(HINT_KEY, String(Date.now())); } catch { /* valfritt */ } }
    if (act === "close") hide();
  }

  // ---------------- offline ----------------
  // navigator.onLine räcker inte: i en källare med en streck täckning, eller
  // på ett wifi utan internet, säger webbläsaren "uppkopplad" medan inget
  // svarar. Därför frågar appen själv: en HEAD mot manifestet, som går förbi
  // sw.js (den hanterar bara GET) och aldrig tas från någon cache.
  let chip = null, reachable = true, shown = null, retry = 0;
  const offline = () => root.navigator.onLine === false || !reachable;
  async function probe() {
    if (root.navigator.onLine === false) { reachable = false; return; }
    try {
      const signal = typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(6000) : undefined;
      await root.fetch(new URL("./manifest.webmanifest", root.location.href).href, { method: "HEAD", cache: "no-store", credentials: "same-origin", signal });
      reachable = true; // vilket svar som helst betyder att servern nåddes
    } catch { reachable = false; }
  }
  function renderNet(announce) {
    const now = offline();
    doc.body.classList.toggle("is-offline", now);
    if (!chip) {
      const brand = doc.querySelector(".brand h1");
      if (brand) {
        chip = doc.createElement("span");
        chip.id = "netChip";
        chip.className = "net-chip";
        chip.textContent = "Offline";
        chip.title = "Ingen uppkoppling. Allt som är importerat finns kvar på enheten.";
        brand.after(chip);
      }
    }
    if (chip) chip.hidden = !now;
    // Utan nät: fråga igen var 15:e sekund, så att skylten försvinner av sig
    // själv när täckningen kommer tillbaka (då kommer inte alltid "online").
    clearInterval(retry);
    if (now) retry = setInterval(recheck, 15000);
    const changed = shown !== null && shown !== now;
    const first = shown === null;
    shown = now;
    if (!announce || (!changed && !(first && now))) return;
    if (now) whenUnlocked(() => { if (offline()) show("<span>Offline. Allt du importerat, beslut och arbetslistan finns kvar på enheten. Kartbilder, adressök, rutt och AI väntar på nät.</span>", 8000); });
    else { show("<span>Ansluten igen.</span>", 3000); check(true); }
  }
  async function recheck() { await probe(); renderNet(true); }
  root.addEventListener("online", recheck);
  root.addEventListener("offline", () => { reachable = false; renderNet(true); });

  // ---------------- installera ----------------
  let deferred = null;
  function canInstall() { return !standalone() && (Boolean(deferred) || ios); }
  function renderInstall() { doc.body.classList.toggle("can-install", canInstall()); }

  root.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferred = event;
    renderInstall();
    hint();
  });
  root.addEventListener("appinstalled", () => {
    deferred = null;
    renderInstall();
    show("<span>LeakSök är installerad. Öppna den från hemskärmen eller startmenyn.</span>", 6000);
  });

  async function install() {
    hide();
    if (deferred) {
      const prompt = deferred;
      deferred = null;
      renderInstall();
      try {
        await prompt.prompt();
        await prompt.userChoice;
      } catch { /* användaren stängde */ }
      return;
    }
    if (ios) show('<span>Tryck på <b>Dela</b> <span aria-hidden="true">⎋</span> i Safari och välj <b>Lägg till på hemskärmen</b>. Då startar LeakSök som en egen app, även utan täckning.</span><button type="button" data-notice="close">OK</button>');
  }

  // En gång per enhet, på telefon, när arbetsytan är upplåst.
  function hint() {
    if (!canInstall() || !phone?.matches) return;
    try { if (localStorage.getItem(HINT_KEY)) return; localStorage.setItem(HINT_KEY, "shown"); } catch { return; }
    whenUnlocked(() => show('<span>Lägg LeakSök på hemskärmen: startar direkt och fungerar utan täckning.</span><button type="button" data-notice="install">Installera</button><button type="button" class="link" data-notice="later">Inte nu</button>'));
  }

  doc.addEventListener("click", (event) => {
    if (event.target instanceof Element && event.target.closest('[data-info="install"]')) install();
  });

  // ---------------- arbetsytan ----------------
  function unlocked() {
    const dialog = doc.getElementById("profileDialog");
    return Boolean(root.LeakApp?.state?.profileId) && !(dialog && dialog.open);
  }
  function whenUnlocked(fn) {
    if (unlocked()) { fn(); return; }
    const dialog = doc.getElementById("profileDialog");
    const done = () => { if (!unlocked()) return false; observer?.disconnect(); clearInterval(timer); fn(); return true; };
    const observer = dialog && typeof MutationObserver === "function" ? new MutationObserver(done) : null;
    observer?.observe(dialog, { attributes: true, attributeFilter: ["open"] });
    // profileId sätts strax efter att dialogen stängts.
    const timer = setInterval(done, 500);
  }

  async function importFiles(files, how) {
    const list = files.filter(Boolean);
    if (!list.length) return;
    whenUnlocked(async () => {
      const app = root.LeakApp;
      if (!app?.handleFiles) return;
      // En import som redan pågår (mappimport) får gå klart först.
      for (let i = 0; i < 120 && (app.state.importing || app.folderImport?.isBusy?.()); i++) await new Promise((r) => setTimeout(r, 500));
      const result = await app.handleFiles(list);
      if (result?.accepted?.length) show(`<span>${result.accepted.length === 1 ? "1 export" : `${result.accepted.length} exporter`} ${how}.</span>`, 5000);
    });
  }

  // Dela → LeakSök (Android): sw.js har sparat filerna och öppnat ?shared=n.
  async function takeShared() {
    const params = new URLSearchParams(root.location.search);
    if (!params.has("shared")) return;
    const failed = params.get("shared") === "fel";
    params.delete("shared");
    const clean = root.location.pathname + (params.toString() ? `?${params}` : "") + root.location.hash;
    try { root.history.replaceState(null, "", clean); } catch { /* valfritt */ }
    if (failed) { whenUnlocked(() => show("<span>Den delade filen kunde inte tas emot. Spara den och använd Importera.</span>", 8000)); return; }
    if (!root.caches) return;
    try {
      const cache = await root.caches.open(SHARE_CACHE);
      const files = [];
      for (const request of await cache.keys()) {
        const response = await cache.match(request);
        if (!response) continue;
        const name = decodeURIComponent(response.headers.get("X-Name") || "delad-export");
        const lastModified = Number(response.headers.get("X-Last-Modified")) || Date.now();
        files.push(new File([await response.blob()], name, { type: response.headers.get("Content-Type") || "", lastModified }));
        await cache.delete(request);
      }
      if (!files.length) return;
      await importFiles(files, "togs emot via Dela");
    } catch {
      whenUnlocked(() => show("<span>Den delade filen kunde inte läsas. Spara den och använd Importera.</span>", 8000));
    }
  }

  // Öppna med → LeakSök (installerad app på datorn, se file_handlers i manifestet).
  if ("launchQueue" in root && typeof root.launchQueue?.setConsumer === "function") {
    root.launchQueue.setConsumer(async (params) => {
      if (!params?.files?.length) return;
      try {
        const files = await Promise.all(params.files.map((handle) => handle.getFile()));
        await importFiles(files, "öppnades i LeakSök");
      } catch {
        whenUnlocked(() => show("<span>Filen kunde inte öppnas. Använd Importera.</span>", 8000));
      }
    });
  }

  // ---------------- ny version ----------------
  // Varje fil i index.html bär samma ?v=. Skiljer sig den publicerade sidans
  // ?v= från den här sidans finns en ny version. Hämtningen går genom sw.js
  // som då också sparar den nya versionens filer för offline.
  let lastCheck = 0, announced = "";
  async function check(force = false) {
    if (!VERSION || doc.hidden || offline()) return;
    if (!force && Date.now() - lastCheck < CHECK_EVERY) return;
    lastCheck = Date.now();
    try {
      const response = await root.fetch(new URL("./", root.location.href).href, { cache: "no-store", credentials: "same-origin" });
      if (!response.ok) return;
      const html = await response.text();
      const live = (html.match(/src\/offline\.js\?v=([^"'&#\s>]+)/) || [])[1];
      if (!live || live === VERSION || live === announced) return;
      announced = live;
      show('<span>En ny version av LeakSök finns. Din data finns kvar.</span><button type="button" data-notice="reload">Uppdatera</button><button type="button" class="link" data-notice="close">Senare</button>');
    } catch { /* nästa gång */ }
  }
  doc.addEventListener("visibilitychange", () => { if (doc.hidden) return; check(); if (shown) recheck(); });
  setInterval(() => check(), 5 * 60 * 1000);

  // ---------------- start ----------------
  function start() {
    renderNet(false);
    shown = null; // första svaret räknas som start: offline sägs till efter upplåsning
    recheck();
    renderInstall();
    takeShared();
    if (ios && !standalone()) hint();
    lastCheck = Date.now(); // sidan är nyss hämtad
  }
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", start); else start();

  if (secure && "serviceWorker" in root.navigator) {
    const register = () => root.navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(() => { /* appen fungerar som vanligt */ });
    if (doc.readyState === "complete") register(); else root.addEventListener("load", register);
  }

  root.LeakOffline = { install, check, recheck, canInstall, offline, version: VERSION };
})(window);
