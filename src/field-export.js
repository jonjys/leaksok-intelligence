/* Field work list workbook built from the same analysis objects the app shows.
   Sheet "Arbetslista" is for printing and ticking off; "Analysunderlag" holds
   every comparison with its period and reference value. */
(function (root, factory) {
  const api = factory(root.LeakEngine || (typeof require === "function" ? require("./engine.js") : null));
  if (typeof module === "object" && module.exports) module.exports = api;
  root.LeakFieldExport = api;
}(typeof globalThis !== "undefined" ? globalThis : this, function (Engine) {
  const FINDING = {
    new_signal: "Ny signal (en avläsning)", level_shift: "Ny nivå", trend: "Gradvis ökning",
    transient: "Tillfällig topp med återgång", stable: "Oförändrad nivå", single: "En avläsning", none: "Inga avläsningar",
  };
  const STATUS_COLOR = {
    dispatch: "red", confirmed: "red", suspect_auto: "amber", watch: "blue", customer_side: "cyan", always_flow: "gray",
    stable_high: "purple", sparse_history: "amber", repaired: "green", stale_contact: "gray", learning: "gray", noise: "gray", seasonal: "gray", normal: "gray", ignored: "gray",
  };

  function statusText(m) {
    const manual = m.label?.type && !["reset_baseline"].includes(m.label.type);
    const base = Engine.CATEGORY[m.category]?.label || m.category;
    if (m.category === "dispatch" && m.label?.type === "manual_dispatch") return "Åk ut (manuell)";
    if (m.category === "watch") return "Bevaka (manuell)";
    if (manual && ["confirmed", "repaired", "customer_side"].includes(m.category) && m.label.type !== "customer_contact") return `${base} (manuell)`;
    return base;
  }

  function periodText(ref) {
    if (!ref?.from) return "";
    return `${Engine.fmtPeriod(ref.from, ref.to, null)} ${ref.from.getFullYear()}, ${ref.n} avläsning${ref.n === 1 ? "" : "ar"}`;
  }

  function findingText(m) {
    const f = m.finding;
    let text = f.type === "stable" && m.sampling?.referenceReliable === false ? "Glest underlag – utvecklingen mellan punkterna är okänd" : FINDING[f.type] || f.type;
    if (f.direction === "down" && f.type !== "trend") text = f.type === "new_signal" ? "Lägre värde (en avläsning)" : "Lägre nivå";
    if (f.withinPattern) text += " – i nivå med mätarens återkommande toppar";
    return text;
  }

  function comparison(m) {
    const f = m.finding;
    if (!f?.ref) return {};
    return {
      refLevel: f.ref.level,
      refPeriod: periodText(f.ref),
      definition: m.baseline?.definition || "",
      nowLevel: f.now?.level ?? null,
      delta: f.delta ?? null,
      pct: f.pct ?? null,
    };
  }

  function rowFor(m, labels) {
    const label = labels[m.id] || {};
    const cmp = comparison(m);
    const per = m.finding.persistence;
    return {
      id: m.id,
      address: m.address,
      serial: String(m.serial || m.id),
      area: m.area,
      status: statusText(m),
      category: m.category,
      priority: m.priority,
      confidence: m.confidence,
      latestDate: m.latest?.date || null,
      latestValue: m.latest?.value ?? null,
      prevDate: m.previous?.date || null,
      prevValue: m.previous?.value ?? null,
      prevDelta: m.changePrev?.delta ?? null,
      prevPct: m.changePrev?.pct ?? null,
      summary: m.areaSignal ? `${m.summary} Områdessignal: ${m.areaSignal.count} mätare på ${m.areaSignal.buildingCount} adresser ökar tillsammans.${m.areaSignal.stats ? ` Medianökning ${Engine.fmtSigned(m.areaSignal.stats.medianDelta)} i nivå, ${m.areaSignal.stats.medianPct == null ? "ingen procent från noll" : Engine.fmtPct(m.areaSignal.stats.medianPct)} mot egen referens; ${m.areaSignal.stats.simultaneousDays} gemensamma förhöjda dagar.` : ""}` : m.summary,
      action: m.areaSignal ? `${m.action} ${m.areaSignal.action}` : m.action,
      comment: label.comment || "",
      done: label.fieldDone ? "Klar" : "Ej utförd",
      finding: findingText(m),
      onset: m.finding.onset?.at || null,
      levelReadings: per?.n ?? null,
      levelDays: per ? per.days + 1 : null,
      ...cmp,
      readings: m.history.readings,
      historyFrom: m.history.firstDate,
      historyTo: m.history.lastDate,
      lastExport: m.excel.exportDate,
      ageDays: m.latest?.ageDays ?? null,
      E: m.excel.E, F: m.excel.F, G: m.excel.G, P: m.excel.P,
      interestRank: m.excel.interestRank,
      minimumFlow: m.excel.minimumFlow,
      minimumFlowAt: m.excel.minimumFlowAt,
      infoCode: m.codes.infoCode,
      repairs: (m.repairs?.events || []).map((e) => `${e.dropDay}: ${e.plateau} → ${e.after} efter ${e.plateauDays} dagar förhöjd (${e.confidence} säkerhet${e.likelySystem ? ", troligen driftändring" : ""})`).join("\n"),
      newGroup: m.newGroup ? `${m.newGroup.source === "manual" ? "Markerade" : "Automatiskt funna"} nya mätare på gatan: median ${m.newGroup.median} över ${m.newGroup.n} mätare, den här ${m.newGroup.level} (${m.newGroup.delta >= 0 ? "+" : ""}${m.newGroup.delta})${m.newGroup.outlier ? " – tydligt över gatans median" : ""}` : "",
      events: [m.codes.activeEvents, m.codes.closedEvents && `stängd: ${m.codes.closedEvents}`, m.codes.follow && "Följs i Kamstrup"].filter(Boolean).join(" · "),
      quality: m.dataQuality.join("\n"),
      observations: m.observations.join("\n"),
      explanations: m.explanations.join("\n"),
      missing: m.missing.join("\n"),
      priorityParts: m.priorityParts.map((p) => `${p.name} ${p.points > 0 ? "+" : ""}${p.points}`).join("\n"),
      decision: m.label ? `${Engine.LABELS[m.label.type] || m.label.type}${m.label.at ? ` (${String(m.label.at).slice(0, 10)})` : ""}` : "",
    };
  }

  const statusStyle = (row) => `status_${STATUS_COLOR[row.category] || "gray"}`;

  const colName = (index) => { let name = "", n = index + 1; while (n > 0) { const r = (n - 1) % 26; name = String.fromCharCode(65 + r) + name; n = Math.floor((n - 1) / 26); } return name; };

  /* ---- Lägesbladet "Läget just nu" -------------------------------------------
     Ett blad att skriva ut eller visa: titel, färgade block, en rad per mätare med
     status, sida och ledning, nivå (datastapel), topp-procent i nätet, trend,
     tolv månaders medianer som värmekarta, vad mätaren visar och nästa steg. */
  const INK = "FF1F3A5F", WHITE = "FFFFFFFF", MUTE = "FF6B6B6B";
  const STATUS_FILL = { red: "FFC0392B", amber: "FFE67E22", teal: "FF0B7D8F", green: "FF1E8449", grey: "FF7F8C8D", purple: "FF6C4F8C" };
  const HEAT = [[12, "FFFFFFFF", null], [20, "FFFDEBD3", null], [35, "FFFAD3A6", null], [60, "FFF5B06B", null], [100, "FFEE8A3C", null], [200, "FFE05A2B", WHITE], [Infinity, "FFC0392B", WHITE]];
  const MONTHS = ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
  const DAY_MS = 86400000;
  const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

  function boardStatus(m, label) {
    const t = label.type;
    if (m.category === "confirmed" || t === "leak") return { text: "Aktiv läcka", color: "red", group: 0 };
    if (m.category === "repaired" || t === "repaired") return { text: "Lagad", color: "green", group: 5 };
    if (m.category === "dispatch") return { text: t === "manual_dispatch" ? "Åk ut (manuell)" : "Åk ut", color: "red", group: 1 };
    if (m.category === "suspect_auto") return { text: "Misstänk", color: "amber", group: 2 };
    if (m.category === "watch") return { text: "Bevaka", color: "purple", group: 3 };
    if (m.category === "customer_side") return { text: "Efter mätare", color: "teal", group: 3 };
    return { text: statusText(m), color: "grey", group: 4 };
  }
  function sideOf(m, label) {
    const pooled = { main_line: "Huvudledning?", shared_source: "Gemensam ledning?", single_source: "Servis?" }[m.pooledSignal?.type];
    if (m.category === "customer_side" || m.category === "always_flow" || label.type === "customer_contact") return { side: "Kund", line: "Kundens sida" };
    if (label.lineType === "AV") return { side: "Kommun", line: "Huvudledning" };
    if (label.lineType === "SV") return { side: "Kommun", line: "Servis" };
    return { side: "", line: pooled || "" };
  }
  function trendOf(m, latest) {
    const s = (m.series || []).filter((p) => p.date instanceof Date && Number.isFinite(p.value));
    const recent = s.filter((p) => (latest - p.date) / DAY_MS <= 14).map((p) => p.value);
    const before = s.filter((p) => { const d = (latest - p.date) / DAY_MS; return d > 14 && d <= 45; }).map((p) => p.value);
    if (recent.length < 2 || before.length < 3) return { text: "", color: MUTE };
    const a = median(before), b = median(recent), diff = b - a;
    if (diff >= Math.max(2, a * 0.15)) return { text: "▲ ökar", color: "FFC0392B" };
    if (diff <= -Math.max(2, a * 0.15)) return { text: "▼ sjunker", color: "FF1E8449" };
    return { text: "● stabil", color: "FF34495E" };
  }
  function monthKeys(latest) {
    const keys = [];
    for (let i = 11; i >= 0; i--) { const d = new Date(latest.getFullYear(), latest.getMonth() - i, 1); keys.push({ y: d.getFullYear(), m: d.getMonth(), label: MONTHS[d.getMonth()] }); }
    return keys;
  }
  function monthMedians(m, keys) {
    const by = new Map();
    for (const p of m.series || []) {
      if (!(p.date instanceof Date) || !Number.isFinite(p.value)) continue;
      const k = `${p.date.getFullYear()}-${p.date.getMonth()}`;
      if (!by.has(k)) by.set(k, []);
      by.get(k).push(p.value);
    }
    return keys.map((k) => { const v = by.get(`${k.y}-${k.m}`); return v ? Math.round(median(v)) : null; });
  }
  const heat = (v) => HEAT.find(([max]) => v < max);
  const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const parseDay = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s || "") ? new Date(`${s}T12:00:00`) : null);

  // Smart koll: läckmönster och troliga andra förklaringar, högst två.
  const SMART_ORDER = ["leak", "not_leak", "change", "kamstrup", "scale"];
  const smartOf = (m) => (m.insights || []).filter((i) => !["new_signal", "we_first"].includes(i.code))
    .sort((a, b) => SMART_ORDER.indexOf(a.group) - SMART_ORDER.indexOf(b.group)).slice(0, 2).map((i) => `Smart koll · ${i.tag}: ${i.text}`);

  function situationBoard(meters, { labels = {}, exportedAt = new Date(), population = meters, listName = "" } = {}) {
    const latest = meters.reduce((d, m) => (m.latest?.date > d ? m.latest.date : d), new Date(0));
    const keys = monthKeys(latest.getTime() ? latest : exportedAt);
    const levels = population.map((m) => m.latest?.value).filter(Number.isFinite).sort((a, b) => b - a);
    const topShare = (v) => { if (!Number.isFinite(v) || !levels.length) return null; let lo = 0, hi = levels.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (levels[mid] > v) lo = mid + 1; else hi = mid; } return Math.max(1, lo + 1) / levels.length; };
    const rows = meters.map((m) => {
      const label = labels[m.id] || m.label || {};
      const status = boardStatus(m, label), side = sideOf(m, label);
      const confirmed = parseDay(label.confirmedDate), repaired = parseDay(label.repairedDate);
      const onset = m.upFinding?.onset?.at || m.upFinding?.ref?.to || null;
      const since = confirmed || (onset instanceof Date ? onset : null);
      const days = since && status.group < 5 ? Math.max(0, Math.round((latest - since) / DAY_MS)) : null;
      const comment = label.comment ?? label.note ?? "";
      return { m, label, status, side, confirmed, repaired, days, level: m.latest?.value ?? null, top: topShare(m.latest?.value),
        trend: trendOf(m, latest), months: monthMedians(m, keys), shows: [m.summary || "", ...smartOf(m)].filter(Boolean).join(" "), next: comment || m.action || "" };
    }).sort((a, b) => a.status.group - b.status.group || (b.m.priority || 0) - (a.m.priority || 0) || String(a.m.address).localeCompare(String(b.m.address), "sv", { numeric: true }));

    // Kolumner: A Adress, B Status, C Sida, D Ledning, E Konstaterad, F Lagad, G Dagar, H Nivå nu, I Topp %, J Trend, K–V månader, W Vad mätaren visar, X Nästa steg
    const widths = [30, 14, 9, 15, 11.5, 11.5, 7, 9, 9, 10, ...keys.map(() => 5.6), 52, 44];
    const last = widths.length - 1, MON0 = 10;
    const sheetRows = [];
    const put = (r, c, value, style, type) => { (sheetRows[r] ||= { cells: [] }).cells.push({ c, value, style, type }); };
    const merges = [];
    const merge = (r1, c1, r2, c2) => merges.push(`${colName(c1)}${r1 + 1}:${colName(c2)}${r2 + 1}`);
    const fill = (r, c1, c2, style) => { for (let c = c1; c <= c2; c++) put(r, c, null, style); };

    // Titel och undertitel.
    const title = `${listName ? `${listName.toUpperCase()} · ` : ""}LÄGET JUST NU`;
    put(0, 0, title, { b: true, sz: 22, color: WHITE, fill: INK, indent: 1 }); fill(0, 1, last, { fill: INK }); merge(0, 0, 0, last);
    sheetRows[0].height = 44;
    put(1, 0, `Uppdaterad ${isoDay(exportedAt)} · ${rows.length} mätare i urvalet · Nivå = Kamstrups nivåvärde, månadsmedian · Topp % = hur högt mätaren ligger jämfört med alla ${population.length.toLocaleString("sv-SE")} mätare (1 % = bland de högsta) · LEAK-kod = flöde efter mätaren (kundsidan)`,
      { i: true, sz: 9, color: MUTE, indent: 1 });
    merge(1, 0, 1, last); sheetRows[1].height = 20;

    // Block: antal per status och längst aktiv.
    const count = (fn) => rows.filter(fn).length;
    const longest = rows.filter((r) => r.status.group <= 1 && r.days != null).reduce((max, r) => Math.max(max, r.days), 0);
    const tiles = [
      ["ÅK UT", count((r) => r.status.group === 1), STATUS_FILL.red, [0, 1]],
      ["AKTIVA LÄCKOR", count((r) => r.status.group === 0), "FF922B21", [2, 4]],
      ["MISSTÄNK", count((r) => r.status.group === 2), STATUS_FILL.amber, [5, 7]],
      ["KUNDSIDA", count((r) => r.m.category === "customer_side" || r.side.side === "Kund"), STATUS_FILL.teal, [8, 9]],
      ["LÄNGST AKTIV (DAGAR)", longest, "FF2E86C1", [MON0, MON0 + 5]],
      ["LAGADE", count((r) => r.status.group === 5), STATUS_FILL.green, [MON0 + 6, MON0 + 11]],
    ];
    for (const [text, n, color, [c1, c2]] of tiles) {
      put(2, c1, text, { b: true, sz: 9, color: WHITE, fill: color, h: "center" }); fill(2, c1 + 1, c2, { fill: color }); merge(2, c1, 2, c2);
      put(3, c1, n, { b: true, sz: 26, color: WHITE, fill: color, h: "center", fmt: "int" }); fill(3, c1 + 1, c2, { fill: color }); merge(3, c1, 3, c2);
    }
    sheetRows[2].height = 20; sheetRows[3].height = 44;
    put(4, 0, null, {}); sheetRows[4].height = 10;

    // Rubrikrad.
    const H = 5;
    const headers = ["Adress", "Status", "Sida", "Ledning", "Konstaterad", "Lagad", "Dagar", "Nivå nu", "Topp % i nätet", "Trend", ...keys.map((k) => k.label), "Vad mätaren visar", "Nästa steg / kommentar"];
    headers.forEach((h, c) => put(H, c, h, { b: true, sz: 10, color: WHITE, fill: INK, wrap: true, h: c >= MON0 && c < MON0 + 12 ? "center" : undefined, border: "grid" }));
    sheetRows[H].height = 34;

    // En rad per mätare.
    rows.forEach((row, i) => {
      const r = H + 1 + i, done = row.status.group === 5, color = done ? MUTE : "FF1B1B1B";
      const base = { sz: 10, color, border: "box", wrap: true };
      put(r, 0, row.m.address, { ...base, b: true });
      put(r, 1, row.status.text, { b: true, sz: 10, color: WHITE, fill: STATUS_FILL[row.status.color], h: "center", border: "grid" });
      put(r, 2, row.side.side, { ...base, h: "center" });
      put(r, 3, row.side.line, base);
      put(r, 4, row.confirmed, { ...base, fmt: "date" }, "date");
      put(r, 5, row.repaired, { ...base, fmt: "date" }, "date");
      put(r, 6, row.days, { ...base, b: true, color: done ? MUTE : "FFC0392B", h: "center", fmt: "int" });
      put(r, 7, row.level, { ...base, b: true, h: "center", fmt: "int" });
      put(r, 8, row.top, { ...base, h: "center", fmt: "pct1", fill: row.top != null && row.top <= 0.05 ? "FFF5B7B1" : undefined });
      put(r, 9, row.trend.text, { ...base, b: true, color: done ? MUTE : row.trend.color });
      row.months.forEach((v, k) => {
        const [, bg, fg] = v == null ? [0, null, null] : heat(v);
        put(r, MON0 + k, v, { sz: 9, b: v != null && v >= 100, color: fg || "FF1B1B1B", fill: bg && bg !== "FFFFFFFF" ? bg : undefined, h: "center", border: "grid", fmt: "int" });
      });
      put(r, MON0 + 12, row.shows, { ...base, sz: 9 });
      put(r, MON0 + 13, row.next, { ...base, sz: 9 });
      sheetRows[r].height = 42;
    });
    const end = H + rows.length;
    const note = end + 2;
    put(note, 0, "Månadskolumnerna är en värmekarta över månadens median: vitt = lågt, orange = förhöjt, rött = mycket högt. En läcka syns som en rad som slår om till orange/rött och stannar där. Topp % markeras rosa när mätaren hör till de 5 % högsta i nätet.",
      { i: true, sz: 9, color: MUTE, wrap: true });
    merge(note, 0, note, last); sheetRows[note].height = 30;
    for (let r = 0; r < sheetRows.length; r++) sheetRows[r] ||= { cells: [] };

    return {
      name: "Läget", layout: "board", widths, rows: sheetRows, merges, freeze: { rows: H + 1, cols: 1 },
      filter: rows.length ? `A${H + 1}:${colName(last)}${end + 1}` : null,
      dataBars: rows.length ? [{ ref: `H${H + 2}:H${end + 1}`, color: "FFE8351F" }] : [],
      print: { title: `LeakSök – ${listName || "läget just nu"}`, titleRow: H + 1 },
    };
  }

  /* Rutt: ett blad med stoppen i körordning och ett blad med kartbild + Google Maps-länkar.
     route = { plan (från LeakRoute.plan), image?: { bytes, width, height } }. */
  function routeSheets(meters, labels, route) {
    const plan = route.plan, byId = new Map(meters.map((m) => [m.id, m]));
    const dirUrl = (s) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${s.lat.toFixed(6)},${s.lng.toFixed(6)}`)}`;
    const stopRows = plan.order.map((s) => {
      const m = byId.get(s.id), r = m ? rowFor(m, labels) : {};
      return { stop: s.stop, address: s.address, serial: String(s.serial || s.id), status: r.status || "", leg: s.legMeters, total: s.cumulativeMeters, link: "Navigera hit", url: dirUrl(s), lat: +s.lat.toFixed(6), lng: +s.lng.toFixed(6), done: labels[s.id]?.fieldDone ? "Klar" : "Ej utförd", comment: labels[s.id]?.comment || "" };
    });
    // Mätare utan känd position kommer sist, med adressen som sökning.
    const lost = plan.unlocated.map((s, i) => {
      const m = byId.get(s.id), r = m ? rowFor(m, labels) : {};
      return { stop: plan.order.length + i + 1, address: s.address, serial: String(s.serial || s.id), status: r.status || "", leg: null, total: null, link: "Sök adress", url: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s.address || "")}`, lat: null, lng: null, done: labels[s.id]?.fieldDone ? "Klar" : "Ej utförd", comment: "Position saknas – ligger sist" };
    });
    const rows = [...stopRows, ...lost];
    const rutt = {
      name: "Rutt", table: "Rutt", freeze: { rows: 1, cols: 0 }, headerHeight: 40,
      print: { title: "LeakSök – rutt", subtitle: `${rows.length} stopp` },
      rowRule: { key: "done", equals: "Klar" },
      hyperlinks: rows.map((r, i) => ({ ref: `G${i + 2}`, url: r.url })),
      columns: [
        { header: "Stopp", key: "stop", type: "int", width: 7 },
        { header: "Adress", key: "address", width: 30, style: "bold" },
        { header: "Serienummer", key: "serial", width: 13, wrap: false },
        { header: "Status", key: "status", width: 14 },
        { header: "Från föregående (m)", key: "leg", type: "int", width: 13 },
        { header: "Totalt (m)", key: "total", type: "int", width: 10 },
        { header: "Karta", key: "link", width: 15, style: "link" },
        { header: "Lat", key: "lat", type: "number", width: 10 },
        { header: "Lng", key: "lng", type: "number", width: 10 },
        { header: "Utförd", key: "done", width: 10.5, style: "choice", choices: ["Ej utförd", "Klar"] },
        { header: "Kommentar", key: "comment", width: 26, style: "editable" },
      ],
      rows,
    };
    const links = plan.links.map((l) => ({ part: `Delrutt (stopp ${l.from}–${l.to})`, url: l.url, label: "Öppna i Google Maps" }));
    const summary = [
      { part: `${plan.order.length} stopp i körordning`, label: `ca ${plan.totalMeters >= 1000 ? `${(plan.totalMeters / 1000).toFixed(1).replace(".", ",")} km` : `${plan.totalMeters} m`} körsträcka (${plan.road ? "OSRM · © OpenStreetMap" : "uppskattning: fågelväg × 1,3"})`, url: "" },
      { part: `Uppskattad tid ca ${Math.round(plan.driveMinutes)} min inklusive 4 min per stopp`, label: "", url: "" },
      ...(plan.unlocated.length ? [{ part: `${plan.unlocated.length} mätare utan känd position ligger sist i Rutt-bladet`, label: "", url: "" }] : []),
    ];
    const kartRows = [...summary, ...links];
    const karta = {
      name: "Ruttkarta", freeze: { rows: 1, cols: 0 }, headerHeight: 30, zoom: 100,
      print: { title: "LeakSök – ruttkarta", landscape: true },
      hyperlinks: links.map((_, i) => ({ ref: `B${i + 2 + summary.length}`, url: links[i].url })),
      image: route.image?.bytes ? { bytes: route.image.bytes, width: route.image.width, height: route.image.height, col: 3, row: 1, alt: `Schematisk karta över rutten, ${plan.order.length} stopp` } : null,
      columns: [
        { header: "Rutten", key: "part", width: 46, style: "bold" },
        { header: "Öppna", key: "label", width: 44, cellStyle: (row) => (row.url ? "link" : "text") },
      ],
      rows: kartRows,
    };
    return [karta, rutt];
  }

  function buildWorkbook(meters, { labels = {}, exportedAt = new Date(), sort = "priority", population = meters, listName = "", route = null } = {}) {
    if (!meters.length) throw new Error("Inga mätare valda för export");
    let rows = meters.map((m) => rowFor(m, labels));
    if (sort === "address") rows = rows.sort((a, b) => String(a.address).localeCompare(String(b.address), "sv", { numeric: true }));
    const day = exportedAt.toISOString().slice(0, 10);
    const subtitle = `${rows.length} mätare · exporterad ${Engine.fmtDate(exportedAt, true)}`;
    return {
      title: `LeakSök arbetslista ${day}`,
      sheets: [
        ...(route?.plan ? routeSheets(meters, labels, route) : []),
        situationBoard(meters, { labels, exportedAt, population, listName }),
        {
          name: "Arbetslista", table: "Arbetslista", freeze: { rows: 1, cols: 0 }, headerHeight: 56,
          print: { title: "LeakSök – arbetslista", subtitle },
          rowRule: { key: "done", equals: "Klar" },
          columns: [
            { header: "Adress", key: "address", width: 27, style: "bold" },
            { header: "Serienummer", key: "serial", width: 12.5, wrap: false },
            { header: "Status", key: "status", width: 13, cellStyle: statusStyle },
            { header: "Senast avläst", key: "latestDate", type: "date", width: 11 },
            { header: "Senaste värde", key: "latestValue", type: "number", width: 8.5 },
            { header: "Förändring sedan föreg. avläsning", key: "prevDelta", type: "signed", width: 12 },
            { header: "Förändring sedan föreg. avläsning %", key: "prevPct", type: "percent", width: 12 },
            { header: "Huvudorsak", key: "summary", width: 40 },
            { header: "Rekommenderad kontroll", key: "action", width: 30 },
            { header: "Kommentar", key: "comment", width: 26, style: "editable" },
            { header: "Utförd", key: "done", width: 10.5, style: "choice", choices: ["Ej utförd", "Klar"] },
          ],
          rows,
        },
        {
          name: "Analysunderlag", table: "Analysunderlag", freeze: { rows: 1, cols: 1 }, zoom: 90, headerHeight: 56,
          print: { title: "LeakSök – analysunderlag", subtitle, fitWidth: false, repeatFirstColumn: true },
          columns: [
            { header: "Adress", key: "address", width: 27, style: "bold" },
            { header: "Serienummer", key: "serial", width: 12.5, wrap: false },
            { header: "Område", key: "area", width: 11, wrap: false },
            { header: "Status", key: "status", width: 13, cellStyle: statusStyle },
            { header: "Prioritet (rangordning 0–100)", key: "priority", type: "int", width: 11 },
            { header: "Underlag", key: "confidence", width: 9 },
            { header: "Fynd", key: "finding", width: 18 },
            { header: "Senaste avläsning", key: "latestDate", type: "datetime", width: 15 },
            { header: "Senaste värde", key: "latestValue", type: "number", width: 8.5 },
            { header: "Föregående avläsning", key: "prevDate", type: "datetime", width: 15 },
            { header: "Föregående värde", key: "prevValue", type: "number", width: 9.5 },
            { header: "Förändring sedan föregående", key: "prevDelta", type: "signed", width: 11 },
            { header: "Förändring sedan föregående %", key: "prevPct", type: "percent", width: 11 },
            { header: "Jämförelsenivå", key: "refLevel", type: "number", width: 10 },
            { header: "Jämförelseperiod", key: "refPeriod", width: 24 },
            { header: "Definition av jämförelse", key: "definition", width: 30 },
            { header: "Nuvarande nivå", key: "nowLevel", type: "number", width: 10 },
            { header: "Förändring mot jämförelsenivå", key: "delta", type: "signed", width: 11 },
            { header: "Förändring mot jämförelsenivå %", key: "pct", type: "percent", width: 11 },
            { header: "Ny nivå sedan", key: "onset", type: "date", width: 11 },
            { header: "Avläsningar på nuvarande nivå", key: "levelReadings", type: "int", width: 11 },
            { header: "Observerad varaktighet (dagar)", key: "levelDays", type: "int", width: 11 },
            { header: "Unika avläsningsdagar", key: "readings", type: "int", width: 10 },
            { header: "Historik från", key: "historyFrom", type: "date", width: 11 },
            { header: "Historik till", key: "historyTo", type: "date", width: 11 },
            { header: "Dagar sedan avläsning", key: "ageDays", type: "int", width: 10 },
            { header: "Senaste export", key: "lastExport", type: "datetime", width: 15 },
            { header: "E Senaste värde (export)", key: "E", type: "number", width: 10 },
            { header: "F Genomsnittsvärde (export)", key: "F", type: "number", width: 11 },
            { header: "G Maxvärde (export)", key: "G", type: "number", width: 10 },
            { header: "P = E/F − 1", key: "P", type: "percent", width: 9 },
            { header: "Infokod", key: "infoCode", width: 10 },
            { header: "Kamstrup intresserang", key: "interestRank", type: "number", width: 14 },
            { header: "Minimiflöde (l/h)", key: "minimumFlow", type: "number", width: 16 },
            { header: "Minimum flödesdatum", key: "minimumFlowAt", type: "date", width: 18 },
            { header: "Aktiva händelser", key: "events", width: 14 },
            { header: "Troliga lagningar enligt kurvan", key: "repairs", width: 44 },
            { header: "Nya mätare på gatan (median)", key: "newGroup", width: 44 },
            { header: "Datakvalitet", key: "quality", width: 42 },
            { header: "Observationer", key: "observations", width: 60 },
            { header: "Möjliga förklaringar", key: "explanations", width: 46 },
            { header: "Vad saknas", key: "missing", width: 30 },
            { header: "Prioritet består av", key: "priorityParts", width: 30 },
            { header: "Manuellt beslut", key: "decision", width: 20 },
            { header: "Kommentar", key: "comment", width: 26, style: "editable" },
          ],
          rows,
        },
        {
          name: "Definitioner", freeze: { rows: 1, cols: 0 }, print: { title: "LeakSök – definitioner", landscape: false },
          columns: [
            { header: "Begrepp", key: "term", width: 30, style: "bold" },
            { header: "Definition", key: "text", width: 100 },
          ],
          rows: DEFINITIONS,
        },
      ],
    };
  }

  const DEFINITIONS = [
    { term: "Kamstrup intresserang", text: "Mätare av intresse är Kamstrups rangordnade läckförslag. En färsk rekommendation visas i Misstänk även om egen historik saknar en tidigare lägre nivå. Rangen är inte en procentsats eller LeakSöks prioritet och bekräftar inte läcka eller placering. Manuella beslut och infokoder hanteras separat." },
    { term: "Värden", text: "Kamstrup Leak Detectors exporterade brusvärde (dagens lägsta, filtrerade värde). Kamstrup anger ingen enhet. Procent är procent av exportvärdet, inte procentuell förändring av ljudintensitet." },
    { term: "Förändring sedan föregående", text: "Senaste avläsningsdagens värde minus föregående avläsningsdags värde; procent = (nytt / tidigare) − 1. Tidigare värde 0 ger ingen procent." },
    { term: "Jämförelsenivå", text: "Mätarens egen nivå före det aktuella fyndet: median av avläsningar i angiven period. Se kolumnen Definition av jämförelse. Skild från förändring sedan föregående avläsning." },
    { term: "P = E/F − 1", text: "E = Senaste värde och F = Genomsnittsvärde från samma rad i senaste exporten. Beräknas inte om F saknas eller är 0." },
    { term: "G", text: "Maxvärde från senaste exporten. Saknat G lämnas tomt." },
    { term: "Ny signal", text: "En enda avläsning större än max(3, 3 × variationen, 50 % av nivån). Ännu oklart om den består – kontrollera nästa avläsning." },
    { term: "Ny nivå", text: "Minst två avläsningar på samma sida om den tidigare nivån; bestående först efter minst fem avläsningar under minst fem dagar. Luckor räknas inte som observerad tid." },
    { term: "Normal variation", text: "Robust mått på mätarens dag-till-dag-variation (median av successiva skillnader). En nivåförändring måste vara större än max(2, 3 × variationen, 25 % av nivån). Med färre än 8 jämförbara avläsningspar används 8 % av nivån som variation." },
    { term: "Tillfällig topp", text: "Topp där återgång till tidigare nivå faktiskt har observerats." },
    { term: "Prioritet 0–100", text: "Regelbaserad rangordning av vad som bör kontrolleras först. Inte en kalibrerad sannolikhet för läcka. Delarna redovisas i kolumnen Prioritet består av." },
    { term: "Underlag", text: "Starkt/medel/tunt efter antal avläsningar före och efter förändringen, täckning och aktualitet." },
    { term: "Infokoder (flowIQ)", text: "LEAK: vattnet har inte stått still en sammanhängande timme senaste dygnet (läcka efter mätaren möjlig). BURST: högt flöde i 30 minuter. DRY: mätaren är inte vattenfylld – inte kommunikationsfel." },
    { term: "Leak Detector-händelser", text: "Akustiska händelser (t.ex. Läckage) anger inte om läckan ligger före eller efter mätaren." },
    { term: "Utförd", text: "Välj Ej utförd eller Klar. Raden blir grön när den är Klar." },
    { term: "Läget (blad)", text: "Översikt för utskrift: en rad per mätare, sorterad Aktiv läcka → Åk ut → Misstänk → övriga → Lagad. Lagade rader är gråa." },
    { term: "Dagar", text: "Dagar sedan läckan konstaterades, annars sedan ökningen började enligt analysen. Tomt för lagade." },
    { term: "Topp % i nätet", text: "Andel av alla importerade mätare som har samma eller högre nivå just nu. 1 % = bland de högsta i nätet. Rosa när mätaren hör till de 5 % högsta." },
    { term: "Trend", text: "Median senaste 14 dagarna mot dagarna 15–45 bakåt. ▲ ökar / ▼ sjunker när skillnaden är minst 15 % (och minst 2 i nivå), annars ● stabil." },
    { term: "Månadskolumner", text: "Månadens median av nivåvärdet, färgad som värmekarta: vitt under 12, ljust orange 12–35, orange 35–100, rött från 100." },
    { term: "Nya mätare på gatan (median)", text: "Nya mätare saknar egen historik, så de jämförs med de andra nya mätarna på samma gata. Gatans median av de senaste sju avläsningarna är referensen. Grupperna är antingen markerade av dig (Nyuppsatt) eller hittade automatiskt: tre eller fler mätare på samma gata vars historik börjar inom en vecka, minst en vecka efter att appen började se exporterna. En mätare tydligt över medianen pekas ut. Ändrar aldrig status." },
    { term: "Troliga lagningar enligt kurvan", text: "Förhöjd nivå som hållit minst en vecka och sedan gått tillbaka till nära nivån före ökningen. Kurvan visar inte orsaken: lagning, avstängning och ändrad förbrukning ser lika ut. Samtidiga fall på många adresser räknas som driftändring. Kravet anpassas efter registrerade lagningar när minst fem stämt med kurvan." },
    { term: "Smart koll", text: "Efter varje import: växer eller föll tillbaka sedan förra avläsningen, slutat skicka, smygande ökning över månader, kommer och går, igen efter lagning, troligen inte läcka (säsong, pump, mätarbyte, hela gatan samma dag, störmiljö, DRY) och Kamstrup mot LeakSök. Ändrar aldrig status; visas i Vad mätaren visar." },
    { term: "Sida / Ledning", text: "Kommun eller kund. Huvudledning/Servis kommer från ditt beslut (AV/SV). Med frågetecken (Huvudledning?, Servis?) är det analysens gissning utifrån grannarna, inte konstaterat." },
  ];

  function fileName(date = new Date(), count, listName = "") {
    const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    const slug = String(listName || "Arbetslista").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "") || "Arbetslista";
    return `Leaksok-${slug}-${day}${count ? `-${count}-matare` : ""}.xlsx`;
  }

  return { buildWorkbook, situationBoard, rowFor, statusText, fileName, DEFINITIONS };
}));

