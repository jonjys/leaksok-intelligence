/* Lärda läckfall: vad dina registrerade läckor visade i kurvan.

   För varje registrerad läcka (Konstaterad läcka eller Lagad) räknas en
   signatur ur mätarens egen kurva:
   - nivån före (sju dagar före provstängningen eller lagningen),
   - nivån efter (sju dagar efter, utan själva dagen),
   - hur mycket den låg över mätarens vanliga nivå (60–21 dagar före),
   - om provstängningen bekräftade läckan (värdena föll, enligt dig eller kurvan).

   Andra mätare vars pågående ökning har ungefär samma storlek som minst två
   registrerade fall får märket "Liknar registrerad läcka". Det är likhet i
   storlek, inte bevis: lagning, pump och förbrukning kan se likadana ut.
   Ändrar aldrig kategori eller beslut. Ren funktion, ingen DOM. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.LeakLearnedCases = api;
}(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const RULES = Object.freeze({
    side: 7,            // dagar före och efter provstängningen
    baselineFrom: 60, baselineTo: 21, minBaseline: 5,
    minBefore: 2,
    testDropShare: 0.35, // föll minst 35 % räknas provstängningen som bekräftad
    minCases: 2,         // minst två registrerade fall med känd ökning
    minElevated: 3,      // ökningen i fallet ska ha varit minst tre
    likeLow: 0.5, likeHigh: 2, // storlek inom hälften till dubbelt av fallens median
    minDelta: 3,
    watched: ["dispatch", "suspect_auto", "watch", "learning", "normal"],
  });
  const day = (d) => Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
  const parse = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s || "")) ? Math.floor(Date.parse(`${s}T00:00:00Z`) / 86400000) : null);
  const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const round = (v) => (v == null ? null : Math.round(v * 10) / 10);
  const between = (daily, from, to) => daily.filter(([d]) => d >= from && d <= to).map(([, v]) => v);
  const dailyOf = (m) => { const by = new Map(); for (const p of m.series || []) if (p?.date instanceof Date && Number.isFinite(p.value)) by.set(day(p.date), p.value); return [...by.entries()].sort((a, b) => a[0] - b[0]); };

  const KINDS = { new: "Ny mätare", old_detector: "Gammal mätare med läcksökarfunktion", old_nodetector: "Gammal mätare utan läcksökarfunktion", unknown: "Okänd" };
  const SHUTOFF = { dropped: "Värdena föll", unchanged: "Oförändrat", unknown: "Inte mätt än" };

  function signatureOf(m, label) {
    const stop = parse(label.shutoffDate) ?? parse(label.repairedDate);
    const out = { id: m.id, address: m.address, material: label.material || null, lineType: ["AV", "SV"].includes(label.lineType) ? label.lineType : "unknown",
      meterKind: KINDS[label.meterKind] ? label.meterKind : "unknown", confirmedDate: label.confirmedDate || null,
      shutoffDate: label.shutoffDate || null, shutoffResult: SHUTOFF[label.shutoffResult] ? label.shutoffResult : null,
      stopDate: stop != null ? new Date(stop * 86400000).toISOString().slice(0, 10) : null,
      before: null, after: null, baseline: null, elevated: null, dropPct: null, testConfirmed: false, waiting: false };
    if (stop == null) return out;
    const daily = dailyOf(m);
    const before = between(daily, stop - RULES.side, stop - 1), after = between(daily, stop + 1, stop + RULES.side);
    const base = between(daily, stop - RULES.baselineFrom, stop - RULES.baselineTo);
    if (before.length >= RULES.minBefore) out.before = round(median(before));
    if (after.length) out.after = round(median(after)); else out.waiting = true;
    if (base.length >= RULES.minBaseline) out.baseline = round(median(base));
    if (out.before != null && out.baseline != null) out.elevated = round(out.before - out.baseline);
    if (out.before != null && out.after != null && out.before > 0) out.dropPct = Math.round(100 * (out.before - out.after) / out.before);
    out.testConfirmed = label.shutoffResult === "dropped" || (out.dropPct != null && out.dropPct >= RULES.testDropShare * 100);
    return out;
  }

  /* meters: analyserade mätare; labels: beslut. Returnerar { cases, byMeter, similar }. */
  function build(meters, labels = {}) {
    const cases = [];
    for (const m of meters) {
      const l = labels[m.id] || m.label;
      if (!l || !["leak", "repaired"].includes(l.type) || !l.confirmedDate) continue;
      cases.push(signatureOf(m, l));
    }
    const byMeter = new Map(cases.map((c) => [c.id, c]));
    const usable = cases.filter((c) => c.elevated != null && c.elevated >= RULES.minElevated);
    const summary = {
      total: cases.length, withTest: cases.filter((c) => c.shutoffDate).length, confirmed: cases.filter((c) => c.testConfirmed).length,
      sv: cases.filter((c) => c.lineType === "SV").length, av: cases.filter((c) => c.lineType === "AV").length,
      elevated: usable.length ? round(median(usable.map((c) => c.elevated))) : null,
      dropPct: (() => { const d = cases.filter((c) => c.dropPct != null).map((c) => c.dropPct); return d.length ? Math.round(median(d)) : null; })(),
    };
    const similar = new Map();
    if (usable.length >= RULES.minCases) {
      const typical = median(usable.map((c) => c.elevated));
      for (const m of meters) {
        if (byMeter.has(m.id) || (labels[m.id]?.type && ["leak", "repaired", "ignored"].includes(labels[m.id].type))) continue;
        const up = m.upFinding;
        if (!up || !Number.isFinite(up.delta) || up.delta < RULES.minDelta || !RULES.watched.includes(m.category)) continue;
        if (m.latest?.ageDays > 1) continue;
        if (up.delta >= typical * RULES.likeLow && up.delta <= typical * RULES.likeHigh) {
          similar.set(m.id, { delta: round(up.delta), typical: round(typical), cases: usable.length, tested: usable.filter((c) => c.testConfirmed).length, dropPct: summary.dropPct });
        }
      }
    }
    return { cases, byMeter, similar, summary };
  }

  function describe(s) {
    const parts = [`${s.lineType === "unknown" ? "Läcka" : s.lineType === "SV" ? "Servisläcka (SV)" : "Huvudledning (AV)"}${s.confirmedDate ? ` konstaterad ${s.confirmedDate}` : ""}`];
    if (s.meterKind !== "unknown") parts.push(KINDS[s.meterKind].toLowerCase());
    if (s.material) parts.push(`material ${s.material}`);
    if (s.stopDate && s.before != null) parts.push(s.after != null ? `provstängning/lagning ${s.stopDate}: ${s.before} → ${s.after}${s.dropPct != null ? ` (−${s.dropPct} %)` : ""}` : `provstängning/lagning ${s.stopDate}: nivån före ${s.before}, väntar på avläsning efter`);
    if (s.elevated != null) parts.push(`låg ${s.elevated} över vanlig nivå ${s.baseline}`);
    if (s.testConfirmed) parts.push("provstängningen bekräftade läckan");
    return parts.join(" · ");
  }
  return { RULES, KINDS, SHUTOFF, signatureOf, build, describe };
}));
