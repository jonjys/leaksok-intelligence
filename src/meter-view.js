/* Presentation shared by list, map and tests. No imported meter settings or GPS. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.LeakMeterView = api;
}(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const statuses = Object.freeze({
    dispatch: { label: "Åk ut", color: "#c62828" },
    confirmed: { label: "Aktiv läcka", color: "#8e1b1b" },
    suspect_auto: { label: "Misstänk", color: "#b86e00" },
    watch: { label: "Bevaka", color: "#2f6fd6" },
    customer_side: { label: "Efter mätare", color: "#0b7d8f" },
    always_flow: { label: "Ständigt flöde", color: "#7c8794" },
    stable_high: { label: "Stabilt hög", color: "#6d3fb8" },
    sparse_history: { label: "Glest underlag", color: "#8a5a00" },
    repaired: { label: "Lagad", color: "#2e7d4f" },
    normal: { label: "Normal", color: "#5e6b78" },
    learning: { label: "Kort historik", color: "#64748b" },
    stale_contact: { label: "Ej färsk", color: "#94a3b8" },
    noise: { label: "Störning", color: "#5e6b78" },
    seasonal: { label: "Säsong", color: "#5e6b78" },
    ignored: { label: "Ignorerad", color: "#94a3b8" },
  });
  const addressOrder = (a, b) => String(a.address || "").localeCompare(String(b.address || ""), "sv", { numeric: true }) || String(a.id).localeCompare(String(b.id), "sv", { numeric: true });
  const numeric = (v) => typeof v === "number" && Number.isFinite(v) ? v : null;
  const ascendingSorts = new Set(["address", "area", "kamstrup"]);
  const sortOptions = [
    { key: "suspicion", label: "Mest misstänkt" },
    { key: "excelP", label: "Mot snitt (P)" },
    { key: "change", label: "Förändring %" },
    { key: "value", label: "Brusvärde" },
    { key: "neighbors", label: "Flera adresser" },
    { key: "kamstrup", label: "Kamstrups rang" },
    { key: "address", label: "Adress" },
  ];
  const sortHelp = {
    suspicion: "Mest misstänkt: analyspoäng 0–100 från förändring, varaktighet, aktualitet och grannsignaler. Poängen är en rangordning, inte sannolikhet för läcka. Visa underlag med i-knappen.",
    priority: "Status och arbetsordning först, därefter analyspoäng. Manuella beslut påverkar statusen.",
    kamstrup: "Kamstrups rang i senaste exporten: 1 först. Appens egen analyspoäng är en separat bedömning.",
    persistence: "Flest faktiskt avlästa dagar i signalen först. Saknade dagar räknas inte som bestående signal.",
    neighbors: "Flest separata adresser i samma områdessignal först. Flera mätare på samma adress räknas som en. Visar gemensam påverkan, inte läckans plats.",
    confidence: "Starkast analysunderlag först: starkt, medel, tunt. Ett starkt underlag betyder inte att en läcka är konstaterad.",
    signalDate: "Senaste början på en uppåtgående signal först. För en trend används trendperiodens början. En gammal avläsning i en ny export räknas inte som en ny signal.",
    maxValue: "Högsta avlästa värde i den importerade historiken först. Gamla toppar är inte automatiskt aktiva varningar.",
    excelP: "P = E/F − 1: senaste värde E delat med genomsnitt F från samma exportrad, minus 1. Högst P först. F = 0 eller saknat värde ger ingen procent. P är en nivåavvikelse, inte sannolikhet för läcka.",
    change: "Största procentuella ökning sedan föregående avläsning först. Referensvärde 0 ger ingen beräknad procent.",
    changeAbs: "Största ökning i exportens nivåvärden sedan föregående avläsning först.",
    baseline: "Största procentuella ökning mot mätarens jämförelsenivå först. Listan visar samma jämförelse.",
    value: "Högsta brusvärdet från den senast importerade avläsningen först. Exportens nivåvärde är inte en uppgift om läckans storlek.",
    lastRead: "Senaste faktiska avläsningsdatum först. En ny export av samma gamla avläsning ändrar inte ordningen.",
    address: "Gatunamn och husnummer i adressordning. Hela husnumret och bokstavstillägget behålls.",
    area: "Område i bokstavsordning, därefter adress och husnummer.",
  };
  function comparator(sort = "priority", reverse = false, districtOf = (m) => m.area || "") {
    const maxValues = new WeakMap();
    const selectors = {
      suspicion: (m) => m.latest ? m.priority : null,
      priority: (m) => m.sortRank,
      excelP: (m) => m.excel?.P,
      change: (m) => m.changePrev?.pct,
      changeAbs: (m) => m.changePrev?.delta,
      baseline: (m) => m.finding?.pct,
      lastRead: (m) => m.latest?.date?.getTime(),
      value: (m) => m.latest?.value,
      kamstrup: (m) => m.excel?.interestRank > 0 ? m.excel.interestRank : null,
      persistence: (m) => m.upFinding?.persistence?.n ?? m.upFinding?.now?.n,
      neighbors: (m) => m.areaSignal?.buildingCount,
      confidence: (m) => ({ starkt: 2, medel: 1, tunt: 0 })[m.confidence],
      signalDate: (m) => (m.upFinding?.onset?.at || (m.upFinding?.type === "trend" ? m.upFinding.ref?.from : m.upFinding?.now?.from))?.getTime(),
      maxValue: (m) => {
        if (!maxValues.has(m)) maxValues.set(m, m.series?.length ? Math.max(...m.series.map(p => p.value)) : null);
        return maxValues.get(m);
      },
    };
    const selector = selectors[sort] || selectors.priority;
    const value = (m) => numeric(selector(m));
    const direction = reverse ? -1 : 1;
    return (a, b) => {
      if (sort === "address") return direction * addressOrder(a, b);
      if (sort === "area") return direction * (String(districtOf(a)).localeCompare(String(districtOf(b)), "sv") || addressOrder(a, b));
      const av = value(a), bv = value(b);
      const missing = Number(av == null) - Number(bv == null);
      if (missing) return missing;
      const difference = av != null && bv != null ? (ascendingSorts.has(sort) ? av - bv : bv - av) : 0;
      const tie = sort === "change" && av != null && bv != null
        ? (numeric(b.changePrev?.delta) ?? 0) - (numeric(a.changePrev?.delta) ?? 0) : 0;
      return direction * (difference || tie) || (numeric(b.sortRank) ?? 0) - (numeric(a.sortRank) ?? 0) || addressOrder(a, b);
    };
  }
  // Match a whole street or house before falling back to free text. Each
  // pasted term gets its own choice, so exact matches don't mask other terms.
  const searchKey = value => String(value ?? "").toLowerCase().normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
  function searchIndex(meters, parseAddress) {
    const exact = new Map(), rows = [];
    for (const m of meters) {
      const parsed = parseAddress(m);
      for (const value of [parsed?.road, parsed?.street, m.address, m.serial, m.id]) {
        const key = searchKey(value);
        if (!key) continue;
        if (!exact.has(key)) exact.set(key, new Set());
        exact.get(key).add(m);
      }
      rows.push([m, [m.address, m.serial, m.id, m.area].map(searchKey).join(" ")]);
    }
    return query => {
      const terms = new Set(query.split(/[\n,;]+/).map(searchKey).filter(Boolean));
      if (!terms.size) return meters;
      const matches = new Set(), partial = [];
      for (const term of terms) {
        const hits = exact.get(term);
        if (hits) for (const m of hits) matches.add(m);
        else partial.push(term);
      }
      if (partial.length) for (const [m, text] of rows) {
        if (partial.some(t => text.includes(t))) matches.add(m);
      }
      return [...matches];
    };
  }
  function mapRevision(meter) {
    return [meter.id, meter.address, meter.area, meter.category, meter.status,
      meter.latest?.value, meter.latest?.date?.getTime(), meter.series?.length,
      meter.series?.length ? Math.max(...meter.series.map((p) => p.value)) : null];
  }
  return { statuses, comparator, mapRevision, ascendingSorts, sortHelp, sortOptions, searchIndex };
}));

