/* Din träffsäkerhet: hade appen sett läckorna du registrerat i förväg?

   Varje registrerad läcka (Konstaterad läcka eller Lagad, även tidigare fall på
   samma mätare) spelas upp dag för dag: för varje exportdag före läckdatumet
   körs samma regler som i dag på det som då fanns i filerna. Kamstrups egna
   koder och rang tas bort, så det som prövas är LeakSöks egen bedömning.
   Sedd = Misstänk eller Åk ut någon gång de 60 dagarna före datumet.

   Ändrar inget, skickar inget; allt räknas på enheten. Siffran visar hur det
   gått för just dina registrerade fall, inte hur det kommer att gå. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.LeakSelfCheck = api;
}(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const DAY = 86400000;
  const RULES = Object.freeze({
    windowDays: 60,     // sedd = flaggad någon gång de 60 dagarna före datumet
    minReadings: 5,     // minst fem exportdagar före datumet, annars går fallet inte att pröva
    seenCategories: ["suspect_auto", "dispatch"],
    minCases: 3,        // visas först när minst tre läckor är registrerade
  });
  const parseDay = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s || "")) ? new Date(`${s}T00:00:00`) : null);
  const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const startOf = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diff = (a, b) => Math.round((startOf(b) - startOf(a)) / DAY);

  // Registrerade läckor: aktuell och tidigare fall.
  function casesOf(labels) {
    const out = [];
    for (const [id, l] of Object.entries(labels || {})) {
      const dates = [];
      if (["leak", "repaired"].includes(l?.type)) dates.push(l.confirmedDate);
      for (const c of l?.leakCases || []) dates.push(c.confirmedDate);
      for (const date of new Set(dates.filter((d) => parseDay(d)))) out.push({ id, date, address: l.address || id });
    }
    return out.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  }

  /* files: [{ name, exportDate, rows }] som i appen. Förbereder: bara de
     registrerade mätarnas rader, utan Kamstrups koder och rang. */
  function prepare(files, labels) {
    const dated = (files || []).map((f) => ({ f, d: f.exportDate instanceof Date ? f.exportDate : new Date(f.exportDate) }))
      .filter((x) => !Number.isNaN(x.d.getTime())).sort((a, b) => a.d - b.d);
    const wanted = casesOf(labels);
    const rowsOf = new Map([...new Set(wanted.map((c) => c.id))].map((id) => [id, []]));
    for (const { f, d } of dated) {
      for (const raw of f.rows || []) {
        const id = String(raw.id ?? "").trim();
        if (!rowsOf.has(id)) continue;
        rowsOf.get(id).push({ d, name: f.name, raw: { ...raw, id, interestRank: undefined, infoCode: "", activeEvents: "", closedEvents: "", follow: undefined } });
      }
    }
    return { wanted, rowsOf };
  }

  // Spelar upp ett fall. Engine: LeakEngine.
  function replayCase(ctx, c, Engine, options = {}) {
    const rules = { ...RULES, ...(options.rules || {}) };
    const target = parseDay(c.date);
    const before = (ctx.rowsOf.get(c.id) || []).filter((r) => startOf(r.d) < target);
    const days = [...new Set(before.map((r) => dayKey(r.d)))];
    if (days.length < rules.minReadings) return { ...c, status: "skipped", reason: `färre än ${rules.minReadings} exportdagar före ${c.date}` };
    let firstSeen = null, last = null;
    for (const key of days.filter((k) => diff(parseDay(k), target) <= rules.windowDays)) {
      const at = parseDay(key);
      const used = before.filter((r) => dayKey(r.d) <= key);
      const replay = Engine.analyzeAll(used.map((r) => ({ name: r.name, exportDate: r.d, rows: [r.raw] })), {});
      const m = replay.meters.find((x) => x.id === c.id);
      if (!m) continue;
      last = m.category;
      if (!firstSeen && rules.seenCategories.includes(m.category)) firstSeen = { day: key, category: m.category, leadDays: diff(at, target) };
    }
    return { ...c, status: firstSeen ? "seen" : "missed", firstSeen, lastCategory: last, readings: days.length };
  }

  function summarize(cases, options = {}) {
    const rules = { ...RULES, ...(options.rules || {}) };
    const tested = cases.filter((c) => c.status !== "skipped");
    const seen = tested.filter((c) => c.status === "seen");
    return { cases, tested: tested.length, seen: seen.length, missed: tested.filter((c) => c.status === "missed"), skipped: cases.filter((c) => c.status === "skipped"), share: tested.length ? Math.round((100 * seen.length) / tested.length) : null, enough: tested.length >= rules.minCases };
  }

  function run(files, labels, Engine, options = {}) {
    const ctx = prepare(files, labels);
    return summarize(ctx.wanted.map((c) => replayCase(ctx, c, Engine, options)), options);
  }

  return { RULES, casesOf, prepare, replayCase, summarize, run };
}));
