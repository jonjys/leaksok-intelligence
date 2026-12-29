/* Veckorapport för ledningen: veckans läge räknat ur det som redan finns på
   enheten. Ren modul utan DOM (src/week-ui.js visar den, tests/week-report.test.js
   prövar den). Ändrar inget och skickar inget.

   En vecka är måndag 00:00 till måndag 00:00 i enhetens tid (ISO-vecka), så
   ett beslut en lördag räknas till den veckan. Exportdagar räknas mot
   veckans vardagar, aldrig helger.

   - Nya signaler: Misstänk och Åk ut vars ökning började under veckan enligt
     dagens analys (samma startdatum som Nytt 14 dagar).
   - Beslut: varje manuellt beslut med tid under veckan, även ett som sedan
     ersatts av ett nytt (det föregående beslutet sparas med sin tid).
   - Konstaterade läckor och lagningar: datumet som registrerats, även tidigare
     fall på samma mätare.
   - Reaktionstid: dagar från att ökningen började till beslutet Åk ut,
     Konstaterad läcka, Lagad eller Kontakta FÄ. Median.
   - Flaggad i förväg: från Din träffsäkerhet (samma uppspelning dag för dag). */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.LeakWeekReport = api;
}(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const DAY = 86400000;
  const MONTHS = ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
  const DECISION_LABELS = {
    manual_dispatch: "Åk ut", interesting: "Bevaka", customer_contact: "Efter mätare / kontakta FÄ", leak: "Konstaterad läcka",
    repaired: "Lagad", seasonal: "Säsong", known_noise: "Störning / falsklarm", new_install: "Nya mätare", reset_baseline: "Nollställd",
    ignored: "Ignorerad",
  };
  // Beslut som betyder att någon agerat på en signal (för reaktionstiden).
  const ACTED = ["manual_dispatch", "leak", "repaired", "customer_contact"];
  const SIGNAL_CATEGORIES = ["dispatch", "suspect_auto"];

  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const parseDay = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s || "")) ? new Date(`${s}T00:00:00`) : null);
  const toDate = (v) => {
    if (v instanceof Date) return Number.isNaN(+v) ? null : v;
    if (typeof v === "string" && v) { const d = parseDay(v) || new Date(v); return Number.isNaN(+d) ? null : d; }
    return null;
  };
  const median = (values) => {
    const list = values.filter(Number.isFinite).sort((a, b) => a - b);
    if (!list.length) return null;
    const mid = list.length >> 1;
    return list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2;
  };

  // ISO 8601-vecka: veckan med årets första torsdag är vecka 1.
  function isoWeek(date) {
    const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    const day = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() + 4 - day);
    const year = d.getUTCFullYear();
    return { year, week: Math.ceil(((d - Date.UTC(year, 0, 1)) / DAY + 1) / 7) };
  }

  function weekOf(date) {
    const day = startOfDay(toDate(date) || new Date());
    const start = addDays(day, -((day.getDay() + 6) % 7));
    const friday = addDays(start, 4), end = addDays(start, 7);
    const { year, week } = isoWeek(start);
    const span = start.getMonth() === friday.getMonth()
      ? `${start.getDate()}–${friday.getDate()} ${MONTHS[friday.getMonth()]} ${friday.getFullYear()}`
      : `${start.getDate()} ${MONTHS[start.getMonth()]}${start.getFullYear() !== friday.getFullYear() ? ` ${start.getFullYear()}` : ""} – ${friday.getDate()} ${MONTHS[friday.getMonth()]} ${friday.getFullYear()}`;
    return { key: `${year}-V${String(week).padStart(2, "0")}`, year, week, start, friday, end, span, label: `Vecka ${week} · ${span}` };
  }

  /* Veckor med något att rapportera (exporter eller beslut), nyast först.
     ongoing = veckan pågår fortfarande (i dag är före lördag den veckan). */
  function weeks({ files = [], labels = {}, now = new Date() } = {}) {
    const seen = new Map();
    const add = (d) => { const date = toDate(d); if (!date) return; const w = weekOf(date); if (!seen.has(w.key)) seen.set(w.key, w); };
    for (const f of files) add(f.exportDate);
    for (const label of Object.values(labels || {})) {
      if (!label || label.source === "inbyggt facit") continue;
      add(label.at); add(label.previous?.at); add(label.confirmedDate); add(label.repairedDate);
    }
    const today = startOfDay(now);
    return [...seen.values()].filter((w) => w.start <= today).sort((a, b) => b.start - a.start)
      .map((w) => ({ ...w, ongoing: today < addDays(w.start, 5) }));
  }

  // Standard: förra arbetsveckan, det vill säga den senaste som inte pågår.
  function defaultWeek(list) {
    return list.find((w) => !w.ongoing) || list[0] || null;
  }

  function compute({ week, meters = [], labels = {}, files = [], onsetOf = () => null, selfCheck = null, latestExport = null, now = new Date() } = {}) {
    if (!week) throw new Error("Ingen vecka vald");
    const inWeek = (d) => { const date = toDate(d); return Boolean(date && date >= week.start && date < week.end); };
    const byId = new Map(meters.map((m) => [m.id, m]));
    const where = (id, label) => {
      const m = byId.get(id);
      return { id, address: m?.address || label?.address || "Okänd adress", serial: m?.serial || label?.serial || "" };
    };

    // Exportdagar mot veckans vardagar (för en pågående vecka bara fram till i dag).
    const today = startOfDay(now);
    const workdays = [];
    for (let i = 0; i < 5; i++) { const d = addDays(week.start, i); if (d <= today) workdays.push(dayKey(d)); }
    const weekdays = new Set(Array.from({ length: 5 }, (_, i) => dayKey(addDays(week.start, i))));
    const exportDays = [...new Set(files.map((f) => toDate(f.exportDate)).filter((d) => d && inWeek(d)).map(dayKey))].filter((k) => weekdays.has(k)).sort();
    const missing = workdays.filter((k) => !exportDays.includes(k));

    // Nya signaler enligt dagens analys.
    const signals = meters
      .filter((m) => SIGNAL_CATEGORIES.includes(m.category))
      .map((m) => ({ m, at: toDate(onsetOf(m)) }))
      .filter((s) => s.at && inWeek(s.at))
      .sort((a, b) => (b.m.priority || 0) - (a.m.priority || 0) || a.at - b.at)
      .map(({ m, at }) => ({
        id: m.id, address: m.address || "", serial: m.serial || "", category: m.category, priority: m.priority ?? null,
        onset: at, value: m.latest?.value ?? null, summary: m.summary || "", decision: DECISION_LABELS[labels[m.id]?.type] || "",
      }));

    // Beslut under veckan, även ett som ersatts av ett senare beslut.
    const decisions = [];
    const confirmed = [], repaired = [];
    for (const [id, label] of Object.entries(labels || {})) {
      if (!label || label.source === "inbyggt facit") continue;
      const place = where(id, label);
      for (const event of [label, label.previous]) {
        if (!event?.type || !DECISION_LABELS[event.type] || !inWeek(event.at)) continue;
        decisions.push({ ...place, type: event.type, label: DECISION_LABELS[event.type], at: toDate(event.at) });
      }
      const cases = [];
      if (["leak", "repaired"].includes(label.type)) cases.push(label);
      for (const c of Array.isArray(label.leakCases) ? label.leakCases : []) cases.push(c);
      const seen = new Set();
      for (const c of cases) {
        const key = `${c.confirmedDate || ""}|${c.repairedDate || ""}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const lineType = ["AV", "SV"].includes(c.lineType) ? c.lineType : "";
        if (inWeek(c.confirmedDate)) confirmed.push({ ...place, date: parseDay(c.confirmedDate), uncertain: Boolean(c.confirmedDateUncertain), repairedDate: parseDay(c.repairedDate), lineType });
        if (inWeek(c.repairedDate)) repaired.push({ ...place, date: parseDay(c.repairedDate), confirmedDate: parseDay(c.confirmedDate), lineType });
      }
    }
    decisions.sort((a, b) => a.at - b.at || a.address.localeCompare(b.address, "sv", { numeric: true }));
    confirmed.sort((a, b) => a.date - b.date);
    repaired.sort((a, b) => a.date - b.date);
    const byType = {};
    for (const d of decisions) byType[d.type] = (byType[d.type] || 0) + 1;

    // Reaktionstid: från ökningens start till första åtgärdande beslut under veckan.
    const firstAct = new Map();
    for (const d of decisions) if (ACTED.includes(d.type) && !firstAct.has(d.id)) firstAct.set(d.id, d);
    const reactions = [];
    for (const d of firstAct.values()) {
      const m = byId.get(d.id), onset = m && toDate(onsetOf(m));
      if (!onset || onset > d.at) continue;
      reactions.push({ ...d, onset, days: Math.max(0, Math.round((startOfDay(d.at) - startOfDay(onset)) / DAY)) });
    }

    // Flaggad i förväg: Din träffsäkerhet för läckor med datum under veckan.
    const lead = new Map();
    for (const c of selfCheck?.cases || []) if (c.status === "seen") lead.set(`${c.id}|${c.date}`, c.firstSeen?.leadDays ?? null);
    for (const c of confirmed) c.leadDays = lead.get(`${c.id}|${dayKey(c.date)}`) ?? null;
    for (const c of repaired) if (c.confirmedDate) c.leadDays = lead.get(`${c.id}|${dayKey(c.confirmedDate)}`) ?? null;

    // Läget nu, bara när veckan innehåller senaste exporten.
    const latest = toDate(latestExport);
    const current = Boolean(latest && inWeek(latest));
    const now_ = current ? {
      dispatch: meters.filter((m) => m.category === "dispatch").length,
      suspect: meters.filter((m) => m.category === "suspect_auto").length,
      activeLeaks: Object.values(labels || {}).filter((l) => l?.type === "leak" && l.source !== "inbyggt facit").length,
    } : null;

    return {
      week, exportDays, workdays, missing, signals, decisions, byType, confirmed, repaired, reactions,
      reactionMedian: median(reactions.map((r) => r.days)),
      selfCheck: selfCheck?.enough ? { seen: selfCheck.seen, tested: selfCheck.tested, share: selfCheck.share } : null,
      current: now_, generatedAt: now,
    };
  }

  // Kort sammanfattning i klartext (överst i rapporten och i Excel).
  function summary(r) {
    const parts = [];
    parts.push(`${r.exportDays.length} av ${r.workdays.length} vardagar med export`);
    parts.push(`${r.signals.length} nya ${r.signals.length === 1 ? "signal" : "signaler"}`);
    if (r.byType.manual_dispatch) parts.push(`${r.byType.manual_dispatch} Åk ut`);
    parts.push(`${r.confirmed.length} ${r.confirmed.length === 1 ? "konstaterad läcka" : "konstaterade läckor"}`);
    parts.push(`${r.repaired.length} ${r.repaired.length === 1 ? "lagad" : "lagade"}`);
    if (r.reactionMedian != null) parts.push(`reaktionstid ${fmtDays(r.reactionMedian)} (median)`);
    return `${r.week.label}: ${parts.join(", ")}.`;
  }
  const fmtDays = (n) => (n == null ? "–" : `${Number.isInteger(n) ? n : n.toFixed(1).replace(".", ",")} ${n === 1 ? "dag" : "dagar"}`);
  const fmtDay = (d) => (d ? `${d.getDate()} ${MONTHS[d.getMonth()]}` : "–");

  /* Excel: lägesblad "Vecka" och tabeller för signaler, beslut och läckor.
     Samma format som arbetslistan (src/xlsx-writer.js). */
  function workbook(r, { categoryLabel = (c) => c } = {}) {
    const INK = "FF0B1A2E", WHITE = "FFFFFFFF", MUTE = "FF6B6B6B";
    const TILE = { amber: "FFE69500", red: "FFC0392B", ink: INK, green: "FF1E8449", blue: "FF2F6BFF", grey: "FF5D6D7E" };
    const widths = [16, 16, 16, 16, 16, 16, 16, 16];
    const last = widths.length - 1;
    const rows = [], merges = [];
    const colName = (i) => String.fromCharCode(65 + i);
    const put = (row, c, value, style, type) => { (rows[row] ||= { cells: [] }).cells.push({ c, value, style, type }); };
    const merge = (r1, c1, r2, c2) => merges.push(`${colName(c1)}${r1 + 1}:${colName(c2)}${r2 + 1}`);
    const fill = (row, c1, c2, style) => { for (let c = c1; c <= c2; c++) put(row, c, null, style); };

    put(0, 0, `VECKORAPPORT · ${r.week.label.toUpperCase()}`, { b: true, sz: 20, color: WHITE, fill: INK, indent: 1 }); fill(0, 1, last, { fill: INK }); merge(0, 0, 0, last);
    rows[0].height = 40;
    put(1, 0, summary(r), { i: true, sz: 10, color: MUTE, indent: 1, wrap: true }); merge(1, 0, 1, last); rows[1].height = 30;
    const tiles = [
      ["EXPORTDAGAR", `${r.exportDays.length}/${r.workdays.length}`, TILE.ink],
      ["NYA SIGNALER", r.signals.length, TILE.amber],
      ["ÅK UT (BESLUT)", r.byType.manual_dispatch || 0, TILE.red],
      ["KONSTATERADE", r.confirmed.length, "FF922B21"],
      ["LAGADE", r.repaired.length, TILE.green],
      ["BESLUT TOTALT", r.decisions.length, TILE.grey],
      ["REAKTIONSTID (MEDIAN, DAGAR)", r.reactionMedian, TILE.blue],
      ["TRÄFFSÄKERHET", r.selfCheck ? r.selfCheck.share / 100 : null, "FF6C4F8C"],
    ];
    tiles.forEach(([text, n, color], c) => {
      put(2, c, text, { b: true, sz: 8, color: WHITE, fill: color, h: "center", wrap: true });
      put(3, c, typeof n === "string" ? n : Number.isFinite(n) ? n : "–", { b: true, sz: 24, color: WHITE, fill: color, h: "center", fmt: c === 7 ? "pct1" : Number.isInteger(n) ? "int" : Number.isFinite(n) ? "num" : undefined });
    });
    rows[2].height = 26; rows[3].height = 40;
    let row = 5;
    const lines = [
      r.missing.length ? `Vardagar utan export: ${r.missing.map((k) => fmtDay(parseDay(k))).join(", ")}.` : "Export alla vardagar.",
      r.current ? `Läget vid senaste export: ${r.current.dispatch} Åk ut, ${r.current.suspect} Misstänk, ${r.current.activeLeaks} ${r.current.activeLeaks === 1 ? "aktiv läcka" : "aktiva läckor"}.` : "",
      r.selfCheck ? `Din träffsäkerhet: ${r.selfCheck.seen} av ${r.selfCheck.tested} registrerade läckor syntes i förväg som Misstänk eller Åk ut (${r.selfCheck.share} %).` : "",
      `Beslut: ${Object.entries(r.byType).sort((a, b) => b[1] - a[1]).map(([t, n]) => `${DECISION_LABELS[t]} ${n}`).join(", ") || "inga"}.`,
      "Nya signaler = Misstänk och Åk ut vars ökning började under veckan enligt dagens analys. Reaktionstid = dagar från ökningens start till Åk ut, Konstaterad läcka, Lagad eller Kontakta FÄ.",
    ].filter(Boolean);
    for (const text of lines) { put(row, 0, text, { sz: 10, wrap: true, indent: 1 }); merge(row, 0, row, last); rows[row].height = 30; row++; }
    for (let i = 0; i < rows.length; i++) rows[i] ||= { cells: [] };

    const board = { name: "Vecka", layout: "board", widths, rows, merges, print: { title: `LeakSök – ${r.week.label}` } };
    const table = (name, id, columns, data) => ({ name, table: id, freeze: { rows: 1, cols: 0 }, print: { title: `LeakSök – ${name.toLowerCase()} · ${r.week.label}` }, columns, rows: data });
    return {
      title: `LeakSök veckorapport ${r.week.key}`,
      sheets: [
        board,
        table("Nya signaler", "NyaSignaler", [
          { header: "Adress", key: "address", width: 30, style: "bold" },
          { header: "Serienummer", key: "serial", width: 13, wrap: false },
          { header: "Status", key: "status", width: 12 },
          { header: "Ökningen började", key: "onset", type: "date", width: 12 },
          { header: "Nivå nu", key: "value", type: "number", width: 9 },
          { header: "Prioritet (0–100)", key: "priority", type: "int", width: 10 },
          { header: "Vad mätaren visar", key: "summary", width: 50 },
          { header: "Beslut", key: "decision", width: 18 },
        ], r.signals.map((s) => ({ ...s, status: categoryLabel(s.category) }))),
        table("Beslut", "Beslut", [
          { header: "Tid", key: "at", type: "datetime", width: 16 },
          { header: "Adress", key: "address", width: 30, style: "bold" },
          { header: "Serienummer", key: "serial", width: 13, wrap: false },
          { header: "Beslut", key: "label", width: 24 },
        ], r.decisions),
        table("Läckor och lagningar", "LackorOchLagningar", [
          { header: "Adress", key: "address", width: 30, style: "bold" },
          { header: "Serienummer", key: "serial", width: 13, wrap: false },
          { header: "Händelse", key: "kind", width: 18 },
          { header: "Datum", key: "date", type: "date", width: 12 },
          { header: "Ledning", key: "line", width: 14 },
          { header: "Flaggad dagar i förväg", key: "leadDays", type: "int", width: 12 },
        ], [
          ...r.confirmed.map((c) => ({ ...c, kind: c.uncertain ? "Konstaterad (osäkert datum)" : "Konstaterad läcka", line: lineText(c.lineType) })),
          ...r.repaired.map((c) => ({ ...c, kind: "Lagad", line: lineText(c.lineType) })),
        ]),
      ],
    };
  }
  const lineText = (t) => (t === "AV" ? "Huvudledning" : t === "SV" ? "Servis" : "");

  function fileName(r) {
    return `Leaksok-Veckorapport-${r.week.key}.xlsx`;
  }

  return { weekOf, weeks, defaultWeek, compute, summary, workbook, fileName, isoWeek, fmtDays, fmtDay, lineText, DECISION_LABELS };
}));
