/* Besöksutfall: vad du hittade när du var på plats.

   Ett besök sparas som { date: "ÅÅÅÅ-MM-DD", outcome, at } i listan `visits` på
   mätarens beslut (state.labels[id]). Fältet är nytt och fristående: äldre
   profiler och säkerhetskopior saknar det och öppnas som förut, och en äldre
   version av appen låter det ligga orört.

   Ett besök är ingen analysbedömning. "Ingen läcka hörd" och "Ej åtkomst"
   ändrar varken kategori, poäng eller beslut; de visas i grafen, i mätarens
   detaljer och i Din träffsäkerhet. "Läcka hittad" sparar besöket och öppnar
   sedan det vanliga Läcka…-formuläret, där själva beslutet fattas.

   Allt räknas på enheten. Inget här skickas till AI. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.LeakVisits = api;
}(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const OUTCOMES = Object.freeze({
    leak_found: "Läcka hittad",
    no_leak: "Ingen läcka hörd",
    no_access: "Ej åtkomst",
  });
  const ORDER = ["leak_found", "no_leak", "no_access"];
  const MAX_VISITS = 200; // per mätare; äldst faller bort först

  const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || "")) && !Number.isNaN(new Date(`${s}T12:00:00`).getTime());
  const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const keyOf = (v) => `${v.date}|${v.outcome}|${v.at || ""}`;
  const byDate = (a, b) => a.date.localeCompare(b.date) || String(a.at || "").localeCompare(String(b.at || ""));

  // Giltiga besök, äldst först. Okända utfall och felaktiga datum hoppas över.
  function of(label) {
    const list = Array.isArray(label?.visits) ? label.visits : [];
    return list.filter((v) => v && isDay(v.date) && Object.hasOwn(OUTCOMES, v.outcome))
      .map((v) => ({ date: v.date, outcome: v.outcome, ...(v.at ? { at: String(v.at) } : {}) }))
      .sort(byDate);
  }

  /* Nytt beslut med besöket tillagt. Samma dag och samma utfall ersätts (ett
     dubbeltryck ger inte två besök). Övriga fält i beslutet lämnas orörda. */
  function add(label, { date, outcome, at = new Date().toISOString() } = {}, today = dayKey(new Date())) {
    if (!Object.hasOwn(OUTCOMES, outcome)) throw new Error("Okänt besöksutfall.");
    if (!isDay(date)) throw new Error("Ange datum för besöket.");
    if (date > today) throw new Error("Besöket kan inte ligga i framtiden.");
    const visits = of(label).filter((v) => !(v.date === date && v.outcome === outcome));
    visits.push({ date, outcome, at });
    visits.sort(byDate);
    return { ...(label || {}), visits: visits.slice(-MAX_VISITS) };
  }

  // Tar bort ett besök (samma datum, utfall och tid). Tom lista tas bort helt.
  function remove(label, visit) {
    const visits = of(label).filter((v) => keyOf(v) !== keyOf(visit));
    const next = { ...(label || {}) };
    if (visits.length) next.visits = visits; else delete next.visits;
    return next;
  }

  /* Två enheter kan ha registrerat olika besök på samma mätare. Vid
     sammanslagning av säkerhetskopior behålls alla, utan dubbletter. */
  function merge(a, b) {
    const seen = new Map();
    for (const v of [...of({ visits: a }), ...of({ visits: b })]) seen.set(keyOf(v), v);
    return [...seen.values()].sort(byDate).slice(-MAX_VISITS);
  }

  const last = (label) => of(label).at(-1) || null;
  const text = (v) => (v ? OUTCOMES[v.outcome] : "");

  // Markeringar för grafen: datum som Date (mitt på dagen) och etikett.
  function marks(label) {
    return of(label).map((v) => ({ date: new Date(`${v.date}T12:00:00`), day: v.date, outcome: v.outcome, label: OUTCOMES[v.outcome] }));
  }

  /* Sammanställning för Din träffsäkerhet. labels: { id: label }.
     heardThenLeak: "Ingen läcka hörd" på en mätare där en läcka senare
     registrerades (Konstaterad läcka eller Lagad, även tidigare fall). Det är
     ett facit om besöken, inte om analysen. */
  function summary(labels) {
    const counts = { leak_found: 0, no_leak: 0, no_access: 0 };
    const meters = new Set();
    const heardThenLeak = [];
    for (const [id, label] of Object.entries(labels || {})) {
      const visits = of(label);
      if (!visits.length) continue;
      meters.add(id);
      for (const v of visits) counts[v.outcome] += 1;
      const leakDates = [...(["leak", "repaired"].includes(label?.type) ? [label.confirmedDate] : []), ...(label?.leakCases || []).map((c) => c?.confirmedDate)].filter(isDay);
      for (const v of visits.filter((x) => x.outcome === "no_leak")) {
        const later = leakDates.filter((d) => d > v.date).sort()[0];
        if (later) heardThenLeak.push({ id, address: label.address || id, visit: v.date, leak: later });
      }
    }
    const total = counts.leak_found + counts.no_leak + counts.no_access;
    return { total, meters: meters.size, counts, heardThenLeak: heardThenLeak.sort((x, y) => x.visit.localeCompare(y.visit) || x.id.localeCompare(y.id)) };
  }

  return { OUTCOMES, ORDER, MAX_VISITS, isDay, of, add, remove, merge, last, text, marks, summary };
}));
