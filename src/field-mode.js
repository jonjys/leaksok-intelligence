/* Fältläge för telefon: startskärmen "Idag" och en bottenmeny.
   Läser appens färdiga analys (LeakApp.state) och, när AI är aktiverat,
   dagens AI-plan (LeakAI.status). Ingen egen bedömning, inga beslut ändras och
   inga mätardata lämnar enheten härifrån. */
(function (root) {
  const phone = root.matchMedia("(max-width: 760px)");
  const MAX_CARDS = 8;
  const POOLED_MIN_STRENGTH = 5; // svagare gemensamma ökningar visas i listan, inte som kort
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (v, d = 0) => (Number.isFinite(v) ? v.toLocaleString("sv-SE", { maximumFractionDigits: d }) : "–");
  const short = (m) => String(m.address || m.id).replace(/\s+\d{3}\s?\d{2}$/, "");
  const clip = (text, max) => { const t = String(text || "").replace(/\s+/g, " ").trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };
  const dayFmt = new Intl.DateTimeFormat("sv-SE", { day: "numeric", month: "short" });
  const stampFmt = new Intl.DateTimeFormat("sv-SE", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  let tab = "today";
  let built = false;

  const app = () => root.LeakApp;
  const $ = (id) => document.getElementById(id);

  function build() {
    if (built) return;
    built = true;
    const today = document.createElement("section");
    today.id = "today";
    today.className = "today";
    today.setAttribute("aria-label", "Idag");
    // Under import- och lagringsstatus, så att en import på telefonen alltid
    // svarar med vad som lästes, vad som sparades och vad som gick fel.
    const anchor = $("importLine");
    if (anchor) anchor.after(today); else $("dropzone").prepend(today);

    const nav = document.createElement("nav");
    nav.id = "fieldNav";
    nav.className = "field-nav";
    nav.setAttribute("aria-label", "Fältläge");
    nav.innerHTML = [["today", "●", "Idag"], ["map", "▦", "Karta"], ["list", "☰", "Lista"], ["more", "⋯", "Mer"]]
      .map(([key, icon, label]) => `<button type="button" data-tab="${key}" aria-pressed="false"><span aria-hidden="true">${icon}</span>${label}</button>`).join("");
    document.body.append(nav);

    const more = document.createElement("div");
    more.id = "fieldMore";
    more.className = "field-more";
    more.hidden = true;
    more.innerHTML = `<div class="field-more-sheet" role="menu" aria-label="Mer">
      <button type="button" data-more="import">＋ Importera exporter</button>
      <button type="button" data-more="worklist">Arbetslista <b id="fieldWorklistCount">0</b></button>
      <button type="button" data-more="worklist-map">Arbetslistan på karta</button>
      <button type="button" data-more="daily">AI · Dagens granskning</button>
      <button type="button" data-more="week">Veckorapport</button>
      <button type="button" data-more="kamstrup">LeakSök × Kamstrup</button>
      <button type="button" data-more="demo">${root.LEAKSOK_DEMO ? "Avsluta visningsläge" : "Visningsläge (exempeldata)"}</button>
      <button type="button" data-more="install" class="install-item">Installera appen</button>
      <button type="button" data-more="rules">Om analysen</button>
      <button type="button" data-more="backup">Säkerhetskopiera</button>
      <button type="button" data-more="restore">Återställ säkerhetskopia</button>
      <button type="button" data-more="lock">Lås</button>
      <button type="button" data-more="close" class="field-more-close">Stäng</button>
    </div>`;
    document.body.append(more);

    nav.addEventListener("click", (event) => {
      const button = event.target.closest("[data-tab]");
      if (button) setTab(button.dataset.tab);
    });
    more.addEventListener("click", onMore);
    today.addEventListener("click", onToday);
  }

  function setTab(next) {
    // Direkt efter ett byte till telefonbredd kan fliken väljas innan
    // fältläget hunnit byggas; på datorn finns inga flikar att byta.
    if (!built) { if (!phone.matches) return; build(); }
    const a = app();
    if (next === "more") { $("fieldMore").hidden = false; return; }
    $("fieldMore").hidden = true;
    tab = next;
    if (a && (next === "map" || next === "list") && a.state.view !== next) {
      const view = document.querySelector(`.view-toggle button[data-view="${next}"]`);
      if (view) view.click();
    }
    render();
    root.scrollTo({ top: 0 });
  }

  // Appen har själv bytt vy (Visa på karta, Visa mätare, ett listval med vy):
  // fliken följer med, annars ligger Idag kvar ovanpå en dold karta.
  function show(view) {
    if (!built || !phone.matches || !["map", "list"].includes(view)) return;
    if ($("fieldMore")) $("fieldMore").hidden = true;
    if (tab === view) return;
    tab = view;
    render();
    root.scrollTo({ top: 0 });
  }

  function onMore(event) {
    const act = event.target.closest("[data-more]")?.dataset.more;
    if (!act) { if (event.target === $("fieldMore")) $("fieldMore").hidden = true; return; }
    $("fieldMore").hidden = true;
    const click = (selector) => document.querySelector(selector)?.click();
    if (act === "import") click("#pickFiles");
    if (act === "worklist") click("#openWorklist");
    if (act === "worklist-map") { app()?.setList("worklist", null, "map"); setTab("map"); }
    if (act === "daily") root.LeakAI?.openDaily();
    if (["week", "kamstrup", "demo", "install", "rules", "backup", "restore", "lock"].includes(act)) click(`#infoMenu [data-info="${act}"]`);
  }

  function onToday(event) {
    const a = app(); if (!a) return;
    const button = event.target.closest("[data-f]");
    if (!button) return;
    const id = button.closest("[data-meter]")?.dataset.meter;
    const m = id && a.state.byId.get(id);
    const act = button.dataset.f;
    if (act === "nav" && m) root.open(root.LeakMap.navigationUrl(m), "_blank", "noopener,noreferrer");
    if (act === "add" && m) { a.addToWorklist([m.id]); render(); }
    if (act === "chart" && m) a.openChart(m.id);
    if (act === "map" && m) { a.setFocus(m.id, { scroll: false }); setTab("map"); }
    if (act === "list") { a.setList(button.dataset.target, null, "list"); setTab("list"); }
    if (act === "area") setTab("map"); // själva markeringen görs av appens [data-area-signal]
    if (act === "import") document.querySelector("#pickFiles")?.click();
    if (act === "ai-open") root.LeakAI?.openDaily();
    if (act === "ai-run") root.LeakAI?.runNow?.();
    if (act === "ai-auto") root.LeakAI?.enableAuto?.();
    if (act === "ai-add") {
      const ids = root.LeakAI?.status?.()?.actionable || [];
      if (ids.length) a.addToWorklist(ids);
      render();
    }
  }

  // Minigraf: senaste 60 dagarna, grå före start, färgad efter.
  function spark(m, onset, color) {
    const latest = app().state.latestExport;
    const points = (m.series || []).filter((p) => latest && (latest - p.date) / 86400000 <= 60);
    if (points.length < 3) return "";
    const values = points.map((p) => p.value), lo = Math.min(...values), hi = Math.max(...values), span = hi - lo || 1;
    const t0 = +points[0].date, t1 = +points[points.length - 1].date, w = 320, h = 44;
    const xy = (p) => [((+p.date - t0) / (t1 - t0 || 1)) * (w - 8) + 4, h - 5 - ((p.value - lo) / span) * (h - 12)];
    const before = points.filter((p) => !onset || p.date < onset), after = points.filter((p) => onset && p.date >= onset);
    if (before.length && after.length) after.unshift(before[before.length - 1]);
    const line = (list, stroke, width) => list.length > 1 ? `<polyline fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round" points="${list.map((p) => xy(p).map((n) => n.toFixed(1)).join(",")).join(" ")}"/>` : "";
    const [lx, ly] = xy(points[points.length - 1]);
    return `<svg class="today-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">${line(before, "#C9C1B4", 3)}${line(after, color, 4)}<circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="5" fill="${color}"/></svg>`;
  }

  // Smart koll (src/insights.js): viktigaste fyndet per mätare.
  const SMART_ORDER = ["leak", "not_leak", "change", "kamstrup", "scale"];
  const SMART_KICKER = { leak: "Läckmönster", not_leak: "Troligen inte läcka?", change: "Sedan igår", kamstrup: "Kamstrup", scale: "Skala" };
  const topSmart = (m) => (m.insights || []).filter((i) => !["new_signal", "we_first"].includes(i.code))
    .sort((a, b) => SMART_ORDER.indexOf(a.group) - SMART_ORDER.indexOf(b.group))[0] || null;

  // Sedan igår: fyra stora siffror överst. Varje siffra öppnar sin lista.
  // Siffrorna är listornas egna antal, så ett tryck visar exakt lika många.
  function digestHtml(s, a) {
    if (!s.insights) return "";
    const count = (key) => s.meters.filter((m) => a.inList(m, key)).length;
    const since = window.LeakRhythm ? LeakRhythm.since(s.exportDays || []) : "igår";
    const tile = (target, label, cls) => `<button type="button" class="dg ${cls}" data-f="list" data-target="${target}"><b>${num(count(target))}</b><span>${label}</span></button>`;
    return `<div class="today-digest" role="group" aria-label="Sedan ${since}"><p>Sedan ${since}</p><div>
      ${tile("today", "Nya", "dg-new")}${tile("growing", "Växer", "dg-grow")}${tile("quieted", "Föll tillbaka", "dg-quiet")}${tile("stopped", "Slutat skicka", "dg-stop")}
    </div></div>`;
  }

  // Smart koll: grupper med de tre viktigaste mätarna och en knapp till listan.
  const SMART_GROUPS = [
    ["slow", "Smygande & återkommande", "Växer långsamt, kommer och går, eller igen efter lagning.", "s-leak", (m) => (m.insights || []).find((i) => ["creeping", "recurring", "releak"].includes(i.code))],
    ["not_leak", "Troligen inte läcka?", "Åk ut och Misstänk med en annan trolig förklaring. Kontrollera den först.", "s-not_leak", (m) => (m.insights || []).find((i) => i.group === "not_leak")],
    ["kamstrup", "Kamstrup säger annat", "Kamstrup flaggar men nivån står still, eller nytt från Kamstrup sedan igår.", "s-kamstrup", (m) => (m.insights || []).find((i) => ["kamstrup_only", "acoustic_only", "new_kamstrup", "new_acoustic"].includes(i.code))],
  ];
  function smartHtml(s, a) {
    const cards = SMART_GROUPS.map(([target, title, hint, cls, pick]) => {
      const all = s.meters.filter((m) => a.inList(m, target)).sort((x, y) => y.priority - x.priority);
      if (!all.length) return "";
      const rows = all.slice(0, 3).map((m) => { const i = pick(m); return `<button type="button" class="smart-row" data-meter="${esc(m.id)}" data-f="map"><b>${esc(short(m))}</b><small>${esc(i ? `${i.tag} · ${clip(i.text, 90)}` : clip(m.summary, 90))}</small></button>`; }).join("");
      return `<article class="smart-card ${cls}" data-smart="${target}"><header><b>${num(all.length)}</b><div><h3>${esc(title)}</h3><p>${esc(hint)}</p></div></header>
        <div class="smart-rows">${rows}</div>
        ${all.length > 3 ? `<button type="button" class="smart-more" data-f="list" data-target="${target}">Visa alla ${num(all.length)}</button>` : ""}</article>`;
    }).join("");
    return cards ? `<p class="today-sec">Smart koll</p>${cards}` : "";
  }

  function meterCard(m, kind, ai = null) {
    const a = app();
    const onset = a.onsetOf(m);
    const from = m.finding?.ref?.level, value = m.latest?.value;
    const pct = Number.isFinite(m.finding?.pct) ? m.finding.pct * 100 : null; // motorn ger andel, inte procent
    const inList = a.state.tripList.some((e) => e.id === m.id);
    const tags = [];
    if (ai) tags.push(`<span class="tag t-ai">AI #${ai.rank}</span>`);
    tags.push(kind === "dispatch" ? `<span class="tag t-red">Åk ut</span>`
      : kind === "fresh" ? `<span class="tag t-amber">Nytt${onset ? ` · ${esc(dayFmt.format(onset))}` : ""}</span>`
      : `<span class="tag t-ink">${esc(root.LeakMeterView?.statuses?.[m.category]?.label || "Granskas")}</span>`);
    if (m.codes?.leak) tags.push(`<span class="tag t-ink">LEAK-kod</span>`);
    if (m.pooledSignal) tags.push(`<span class="tag t-blue">${esc(POOLED_LABEL[m.pooledSignal.type] || "Område")}</span>`);
    const smart = topSmart(m);
    if (smart) tags.push(`<span class="tag t-smart s-${esc(smart.group)}">${esc(smart.tag)}</span>`);
    const why = ai?.nextCheck
      ? `<p class="why ai-why"><b>${ai.traceable ? "Börja här" : "Verifiera först"}:</b> ${esc(clip(ai.nextCheck, 160))}</p>${ai.traceable ? "" : `<p class="why ai-note">AI angav inga spårbara belägg. Jämför med kurvan innan du agerar.</p>`}`
      : `<p class="why">${esc(clip(m.summary, 150))}</p>`;
    const color = kind === "dispatch" ? "#E8351F" : kind === "fresh" ? "#C47F00" : "#2F6BFF";
    return `<article class="today-card ${kind}${ai ? " has-ai" : ""}" data-meter="${esc(m.id)}">
      <div class="today-tags">${tags.join("")}</div>
      <h3>${esc(short(m))}</h3>
      <div class="today-value"><div class="big">${num(value, 1)}${Number.isFinite(from) ? ` <span>från ${num(from, 1)}</span>` : ""}</div>${Number.isFinite(pct) ? `<div class="pct">${pct >= 0 ? "+" : "−"}${num(Math.abs(pct))} %</div>` : ""}</div>
      ${spark(m, onset, color)}
      ${why}
      ${smart ? `<p class="smart-line s-${esc(smart.group)}"><b>${esc(SMART_KICKER[smart.group] || "Smart koll")}</b> ${esc(clip(smart.text, 170))}</p>` : ""}
      <div class="today-actions"><button type="button" data-f="nav" class="dark">Kör hit</button><button type="button" data-f="add"${inList ? " disabled" : ""}>${inList ? "I listan" : "+ Lista"}</button><button type="button" data-f="chart">Graf</button><button type="button" data-f="map">Karta</button></div>
      ${a.visitHtml ? a.visitHtml(m, { compact: true }) : ""}
    </article>`;
  }

  function areaCard(signal) {
    return `<article class="today-card area">
      <div class="today-tags"><span class="tag t-white">${signal.street?.priority ? "Gatukoll" : "Område"} · ${signal.buildingCount} adresser</span></div>
      <h3>${esc(signal.anchorAddress)}</h3>
      <p class="why">${esc(signal.summary)}</p>
      ${signal.action ? `<p class="why strong">${esc(signal.action)}</p>` : ""}
      <div class="today-actions"><button type="button" data-f="area" data-street-map="${esc(signal.id)}" class="light">Visa på karta</button></div>
    </article>`;
  }

  // Gemensam ökning från den samlade områdesanalysen: typ, styrka, start och var
  // man börjar lyssna. Huvudledning? betyder att höjningen avtar utåt från en punkt.
  const POOLED_LABEL = { main_line: "Huvudledning?", shared_source: "Gemensam källa?", area_change: "Driftändring", single_source: "Enskild källa · SV?" };
  function pooledCard(f) {
    return `<article class="today-card area pooled" data-pooled-card="${esc(f.id)}">
      <div class="today-tags"><span class="tag t-white">${esc(POOLED_LABEL[f.type] || "Område")}</span><span class="tag t-ink">${num(f.risingBuildings)} adresser · ${f.pattern === "growing" ? "växer" : "steg"}</span></div>
      <h3>${esc(short({ address: f.peak.address }))}</h3>
      <p class="why">${esc(clip(f.summary, 260))}</p>
      <p class="why strong">${esc(clip(f.action, 180))}</p>
      <div class="today-actions"><button type="button" data-f="area" data-pooled="${esc(f.id)}" class="light">Visa på karta</button></div>
    </article>`;
  }

  // AI-panelen: vad Claude har räknat fram för den här exporten, eller vad som
  // behövs för att det ska ske automatiskt. Döljs helt när servern saknar AI.
  function aiPanel(s) {
    const ai = root.LeakAI?.status?.();
    const ranks = new Map((ai?.ranking || []).map((r) => [r.id, r]));
    if (!ai || ai.configured !== true) return { html: "", ranks: new Map(), ai };
    const button = (act, label, cls = "") => `<button type="button" data-f="${act}"${cls ? ` class="${cls}"` : ""}>${esc(label)}</button>`;
    const head = (kicker, title, body, actions = "", extra = "") => `<section class="today-ai" aria-label="AI-granskning" data-ai="${esc(ai.phase)}">
        <p class="kicker">${esc(kicker)}</p><h3>${esc(title)}</h3>${body ? `<p>${esc(body)}</p>` : ""}${extra}
        ${actions ? `<div class="today-ai-actions">${actions}</div>` : ""}
      </section>`;
    let html = "";
    // En sparad plan behöver ingen AI-session: den visas även när sessionen har
    // gått ut eller du har loggat ut. Aktivering erbjuds bara där en ny
    // granskning behövs.
    if (ai.phase === "running") {
      html = head("AI · räknar", "Claude granskar dagens signaler…", `${num(ai.examined)} mätare genomgångna lokalt. Ordningen dyker upp här när den är klar.`);
    } else if (ai.phase === "ranked") {
      const r = ai.report;
      const strip = `<div class="today-ai-strip"><span><b>${num(r.examined)}</b> genomgångna</span><span><b>${num(r.selected)}</b> hos Claude</span><span><b>${num(ai.traceable)}</b> med belägg</span></div>`;
      const made = Date.parse(r.createdAt || "");
      const when = Number.isFinite(made) ? ` från ${stampFmt.format(new Date(made))}` : "";
      const note = ai.changed ? `<p class="today-ai-note">Gjord före dina senaste beslut eller nya kartpositioner. Dina beslut gäller; ordningen är Claudes${esc(when)}.</p>` : "";
      html = head(`AI-ordning · export ${r.exportDate}`, ranks.size ? `${num(Math.min(ranks.size, MAX_CARDS))} i AI-ordning nedan` : "Ingen av AI-fallen är kvar i listorna",
        clip(ai.summary, 220),
        `${ai.actionable.length ? button("ai-add", `Lägg ${ai.actionable.length} första i listan`, "dark") : ""}${button("ai-open", "Hela planen")}`, strip + note);
    } else if (ai.phase === "clear") {
      html = head(`AI · export ${ai.report.exportDate}`, "Inget behövde AI i dag", "Regelmotorn hittade inga aktuella kontrollförslag, så inget AI-anrop gjordes.");
    } else if (ai.phase === "stale" && !ai.report) {
      // Planen rensades med de importerade filerna; dagens plan är ändå använd.
      html = head("AI · i dag", "Dagens AI-plan är redan gjord", "Den rensades med de importerade filerna. Ordningen nedan är regelmotorns. En plan per dag; nästa skapas efter morgondagens import.");
    } else if (ai.phase === "stale") {
      html = head("AI · tidigare export", "Dagens AI-plan gjordes på en tidigare export", "Ordningen nedan är regelmotorns. Planen finns kvar att läsa. En plan per dag; nästa skapas efter morgondagens import.",
        button("ai-open", "Visa sparad plan"));
    } else if (ai.phase === "failed") {
      html = head("AI · avbröts", "Granskningen slutfördes inte", clip(ai.message || "Försök igen när du har täckning.", 160),
        !ai.authenticated ? button("ai-open", "Aktivera AI igen") : ai.exportIsToday ? button("ai-run", "Försök igen", "dark") : "");
    } else if (!ai.authenticated) {
      html = head("AI · Claude", "Låt AI räkna fram dagens ordning", "Efter varje ny export går regelmotorn igenom alla mätare här på telefonen och Claude rangordnar de mest relevanta med spårbara belägg. Adresser och serienummer skickas inte.",
        button("ai-open", "Aktivera AI", "dark"));
    } else if (ai.auto && ai.exportIsToday) {
      html = head("AI · automatisk", "Claude startar strax", "Den automatiska granskningen körs när appen är öppen efter dagens import.", button("ai-run", "Kör nu", "dark"));
    } else if (ai.auto) {
      // Ingen knapp här: dagens enda plan sparas till dagens export.
      html = head("AI · automatisk", "Väntar på dagens export", "Granskningen startar automatiskt när dagens export är importerad.");
    } else {
      html = head("AI · Claude", "Låt AI räkna fram dagens ordning", ai.exportIsToday
        ? "AI är aktiverat men startar bara när du ber om det. Slå på automatiskt så granskas varje ny dags export direkt efter import."
        : "AI är aktiverat men startar bara när du ber om det. Slå på automatiskt så granskas dagens export direkt när den är importerad.",
        `${button("ai-auto", "Automatiskt varje dag", "dark")}${ai.exportIsToday ? button("ai-run", "Granska nu") : ""}`);
    }
    return { html, ranks, ai };
  }

  function renderToday() {
    const a = app(), s = a?.state, el = $("today");
    if (!s || !el) return;
    if (!s.files.length) {
      el.innerHTML = `<div class="today-head"><p class="kicker">LäckSök</p><h2>Importera dagens export</h2><p>Välj en eller flera Excel-filer från Leak Detector.</p></div>
        <div class="today-empty"><button type="button" data-f="import" class="dark">＋ Importera</button></div>`;
      return;
    }
    const usable = (m) => a.inArea(m) && !s.labels[m.id]?.hidden && !["ignored", "repaired", "confirmed"].includes(m.category);
    const dispatch = s.meters.filter((m) => m.category === "dispatch" && usable(m)).sort((x, y) => y.priority - x.priority);
    const fresh = s.meters.filter((m) => m.category === "suspect_auto" && a.isFresh(m) && usable(m)).sort((x, y) => y.priority - x.priority);
    const freshCount = s.meters.filter((m) => a.inList(m, "fresh")).length; // samma som listan Nytt 14 dagar
    const pooledGroups = (s.pooledSignals?.findings || []).filter(a.inSignalScope).filter((f) => ["main_line", "shared_source"].includes(f.type) && f.strength >= POOLED_MIN_STRENGTH);
    const streets = (s.areaSignals || []).filter(g => g.street?.priority && a.inSignalScope(g)).slice(0, 3);
    const streetIds = new Set(streets.flatMap(g => g.ids));
    const areas = pooledGroups.length || streets.length ? [] : (s.areaSignals || []).filter((g) => !g.broad && a.inSignalScope(g));
    const { html: aiHtml, ranks } = aiPanel(s);

    // AI-ordningen först när en aktuell plan finns, sedan regelmotorns kort.
    const kindOf = (m) => m.category === "dispatch" ? "dispatch" : a.isFresh(m) ? "fresh" : "ai";
    const ranked = [...ranks.values()].map((r) => ({ m: s.byId.get(r.id), r })).filter(({ m }) => m && usable(m));
    const seen = new Set(ranked.map(({ m }) => m.id));
    const cards = [
      ...streets.map(g => ({ id: `area:${g.id}`, html: areaCard(g), from: "area" })),
      ...ranked.map(({ m, r }) => ({ id: m.id, html: meterCard(m, kindOf(m), r), from: m.category === "dispatch" ? "dispatch" : "fresh" })),
      ...dispatch.filter((m) => !seen.has(m.id)).map((m) => ({ id: m.id, html: meterCard(m, "dispatch"), from: "dispatch" })),
      ...pooledGroups.filter(f => !f.ids.some(id => streetIds.has(id))).slice(0, 3).map((f) => ({ id: `pooled:${f.id}`, html: pooledCard(f), from: "area" })),
      ...areas.slice(0, 3).map((g) => ({ id: `area:${g.id}`, html: areaCard(g), from: "area" })),
      ...fresh.filter((m) => !seen.has(m.id)).map((m) => ({ id: m.id, html: meterCard(m, "fresh"), from: "fresh" })),
    ];
    const shown = cards.slice(0, MAX_CARDS);
    const shownIds = new Set(shown.map((c) => c.id));
    const dispatchLeft = dispatch.filter((m) => !shownIds.has(m.id)).length;
    const freshLeft = s.meters.filter((m) => a.inList(m, "fresh") && !shownIds.has(m.id)).length;
    const newToday = s.meters.filter((m) => m.isNewToday && usable(m)).length;
    const stamp = s.latestExport ? stampFmt.format(s.latestExport) : "";
    const ageHours = s.latestExport ? (Date.now() - s.latestExport) / 3600000 : 0;
    const warn = s.storageError ? `<div class="today-warn"><b>Historiken kunde inte sparas på telefonen.</b> Den finns kvar tills du stänger appen. Spara en säkerhetskopia under Mer.</div>`
      : ageHours > 30 ? `<div class="today-warn"><b>Exporten är från ${esc(stamp)}.</b> Importera dagens fil för att se nya signaler.</div>` : "";
    const meterCards = shown.filter((c) => c.from !== "area").length;
    // Störst pågående: starka ökningar som började för mer än 14 dagar sedan.
    // De försvinner annars ur Nytt men kan vara samma läckor som Kamstrup listar.
    const ongoing = s.meters.filter((m) => m.category === "suspect_auto" && usable(m) && !a.isFresh(m) && !shownIds.has(m.id) && m.upFinding)
      .sort((x, y) => y.priority - x.priority).slice(0, 5);
    const sinceOf = (m) => { const f = m.upFinding; const at = f?.onset?.at || f?.ref?.to || f?.now?.from; return at instanceof Date ? `sedan ${dayFmt.format(at)}` : ""; };
    const ongoingHtml = ongoing.length ? `<p class="today-sec">Störst pågående</p><div class="today-rows">${ongoing.map((m) => `<button type="button" class="today-row" data-meter="${esc(m.id)}" data-f="map"><b>${esc(short(m))}</b><span>${num(m.finding?.ref?.level, 0)} → ${num(m.latest?.value, 0)}</span><small>${esc(sinceOf(m))}</small></button>`).join("")}</div>` : "";
    // Nya LEAK-koder: flöde efter mätaren, alltså kundsidan. En rad, ingen läcksökning.
    const newLeak = s.meters.filter((m) => m.codes?.leakNew && m.category === "customer_side" && usable(m)).length;
    const alwaysFlow = s.meters.filter((m) => m.category === "always_flow" && a.inArea(m)).length;
    const leakHtml = newLeak || alwaysFlow ? `<div class="today-leak"><button type="button" data-f="list" data-target="customer_side"><b>${num(newLeak)}</b> nya LEAK-koder · efter mätaren, kundkontakt</button>${alwaysFlow ? `<span>${num(alwaysFlow)} mätare med ständigt flöde (höghus m.m.) visas inte</span>` : ""}</div>` : "";
    el.innerHTML = `<div class="today-head">
        <p class="kicker">Export ${esc(stamp)}</p>
        <h2>${meterCards ? `${meterCards} att lyssna på idag` : streets.length ? "Kontrollera gemensamma ökningar" : "Inget nytt att lyssna på"}</h2>
        <p>${num(s.meters.length)} mätare kollade · ${num(newToday)} nya signaler i dag</p>
        ${digestHtml(s, a)}
      </div>
      ${warn}
      <div class="today-blocks">
        <button type="button" class="blk red" data-f="list" data-target="dispatch"><b>${num(dispatch.length)}</b>Åk ut</button>
        <button type="button" class="blk amber" data-f="list" data-target="fresh"><b>${num(freshCount)}</b>Nytt 14 d</button>
        <button type="button" class="blk ink" data-f="list" data-target="worklist"><b>${num(s.tripList.filter((e) => s.byId.has(e.id)).length)}</b>I listan</button>
      </div>
      <button type="button" data-round class="field-round">Dagens runda <span>Visa stopp →</span></button>
      ${aiHtml}
      ${shown.length ? `<p class="today-sec">Signaler att granska</p>${shown.map((c) => c.html).join("")}` : `<p class="today-sec">Inga Åk ut eller nya ökningar de senaste 14 dagarna.</p>`}
      ${smartHtml(s, a)}
      ${ongoingHtml}
      ${leakHtml}
      ${dispatchLeft ? `<button type="button" class="today-more" data-f="list" data-target="dispatch">Visa alla ${num(dispatch.length)} i Åk ut</button>` : ""}
      ${freshLeft ? `<button type="button" class="today-more" data-f="list" data-target="fresh">Visa alla ${num(freshCount)} i Nytt 14 dagar</button>` : ""}`;
  }

  function render() {
    if (!built && phone.matches) build();
    if (!built) return;
    const on = phone.matches;
    document.body.classList.toggle("field-mode", on);
    document.body.dataset.tab = on ? tab : "";
    document.querySelectorAll("#fieldNav [data-tab]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tab === tab)));
    const count = $("fieldWorklistCount"), s = app()?.state;
    if (count && s) count.textContent = String(s.tripList.filter((e) => s.byId.has(e.id)).length);
    if (on && tab === "today") renderToday();
  }

  phone.addEventListener?.("change", render);
  // Listval i appens meny när Idag visas växlar till Lista.
  document.addEventListener("click", (event) => {
    if (!document.body.classList.contains("field-mode")) return;
    if (event.target.closest("#rail [data-list]") && tab === "today") { tab = "list"; render(); }
  });
  root.LeakField = { render, setTab, show, get tab() { return tab; } };
  render();
}(window));
