/* LeakSök: samlade områdessignaler (pooled area signals).

   Hittar små gemensamma höjningar på mätare nära varandra, även när varje
   mätare för sig ligger under sin egen tröskel. Tre steg:

   1. Gemensam drift tas bort. Samma dag räknas medianförändringen för hela
      distriktet (eller hela urvalet) och dras av från varje mätare. En
      tryckändring, pump eller säsong som höjer allt lika mycket försvinner.
   2. Varje mätares kvarvarande förändring räknas om till ett z-värde mot
      mätarens egen normala variation. Inom en cirkel (eller samma gata) läggs
      alla mätares z-värden ihop (Stouffer). Även mätare som inte stigit räknas
      med, så ingen plockar russin ur kakan.
   3. Mönstret i gruppen avgör typen: minskar höjningen med avståndet från en
      topp är det en punktkälla (läckliknande, t.ex. huvudledning). Lika höjning
      överallt pekar på drift. En ensam mätare med stor höjning och tysta
      grannar pekar på servis, ventil eller fastighet.

   Ren funktion, ingen DOM, inga externa anrop. Samma gränssnitt som
   area-signals.js: build(meters, { coordinates, labels, placeOf }).
   Värden är Kamstrup Leak Detector-exportens brusvärden. Ledningsnätet är
   okänt: avstånd är fågelvägen mellan kartpunkter, inte längs ledningen. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.LeakPooledSignals = api;
}(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const RULES = Object.freeze({
    onsetLookbackDays: 21,  // sök starten av en höjning bland de senaste 21 dagarna
    baselineDays: 21,       // referens: upp till 21 dagar före start
    minBaselineReadings: 5, // minst fem referensdagar per mätare
    minAfterReadings: 2,    // minst två avläsningsdagar efter start
    maxAgeDays: 1,          // mätaren måste ha färsk avläsning
    sigmaFloor: 2 / 3,      // minsta normala variation, samma golv som motorn
    zCap: 6,                // en enskild mätare får inte dominera gruppen
    radii: [120, 250],      // sökcirklar i meter
    streetSpan: 20,         // utan kartpunkter: samma gata, högst 20 husnummer isär
    minBuildings: 3,        // minst tre olika hus
    minRisers: 3,           // minst tre hus med tydlig egen höjning (z ≥ 1)
    minPositiveShare: 0.6,  // minst 60 % av mätarna i cirkeln har stigit
    zGroup: 4.0,            // samlad styrka som krävs för en områdessignal
    commonModeMin: 30,      // minsta antal mätare för distriktsvis drift, annars hela urvalet
    singleZ: 5,             // enskild källa: mätarens egen styrka
    singleDelta: 3,         // enskild källa: minst +3 efter driftkorrigering
    singleNeighborZ: 1.5,   // ... och grannarna (utan mätaren) under denna samlade styrka
    singleMinReadings: 3,   // ... och minst tre avläsningsdagar efter start
    singleSupport: 0.75,    // ... varav minst 75 % tydligt förhöjda
    pointSourceRho: -0.3,   // höjningen minskar med avståndet från toppen
    peakRatio: 1.8,         // eller toppen är minst 1,8 gånger medianen av övriga
    uniformCv: 0.35,        // jämn höjning: liten spridning i förändringen
    broadMembers: 8,        // jämn höjning på minst åtta mätare = trolig drift
    growingSlope: 0.25,     // växande läcka: minst +0,25 per dag efter start
    growingRise: 1.5,       // ... och minst +1,5 från första till sista avläsning
    smallAbsolute: 6,       // stor procent men liten nivåändring: högst +6 i nivå
    bigPercent: 0.4,        // ... och minst +40 %
  });

  const DAY = 86400000;
  const dayIndex = (d) => Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY);
  const fromDayIndex = (i) => { const u = new Date(i * DAY); return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate()); };
  const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const round1 = (x) => Math.round(x * 10) / 10;
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const validPosition = (p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;

  function distance(a, b) {
    const rad = (d) => d * Math.PI / 180;
    const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
    return 2 * 6371008.8 * Math.asin(Math.sqrt(Math.min(1, h)));
  }

  // Samma uteslutningar som area-signals.js: mätare med kundsidesindikation,
  // ständigt flöde, torr mätare, gamla avläsningar eller avfärdade fall räknas inte.
  function eligible(m, label) {
    if (label?.hidden || ["leak", "ignored", "repaired", "new_install"].includes(label?.type)) return false;
    if (["confirmed", "ignored", "repaired", "seasonal", "noise", "customer_side", "always_flow", "stale_contact"].includes(m.category)) return false;
    const c = m.codes || {};
    if (m.history?.missedExports || !m.latest || m.latest.ageDays > RULES.maxAgeDays || c.dry || c.leak || c.burst || c.alwaysFlow || c.afterMeterText || c.minimumFlowContinuous) return false;
    return Array.isArray(m.series) && m.series.length > 0;
  }

  // En avläsning per kalenderdag (den sista), sorterad.
  function dailySeries(m) {
    const byDay = new Map();
    for (const p of m.series) {
      if (!(p.date instanceof Date) || !Number.isFinite(p.value)) continue;
      byDay.set(dayIndex(p.date), p.value);
    }
    return [...byDay.entries()].sort((a, b) => a[0] - b[0]).map(([day, value]) => ({ day, value }));
  }

  function sigmaOf(values) {
    const base = median(values);
    const mad = median(values.map((v) => Math.abs(v - base))) * 1.4826;
    const diffs = values.slice(1).map((v, k) => Math.abs(v - values[k]));
    const diffSigma = diffs.length ? 1.4826 * median(diffs) / Math.SQRT2 : 0;
    return Math.max(RULES.sigmaFloor, mad, diffSigma);
  }

  // Förändring vid en möjlig startdag: median efter minus median före.
  const lowerBound = (series, day) => { let lo = 0, hi = series.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (series[mid].day < day) lo = mid + 1; else hi = mid; } return lo; };
  function shiftAt(series, onset, lastDay) {
    const a = lowerBound(series, onset - RULES.baselineDays), b = lowerBound(series, onset), c = lowerBound(series, lastDay + 1);
    const before = series.slice(a, b), after = series.slice(b, c);
    if (before.length < RULES.minBaselineReadings || after.length < RULES.minAfterReadings) return null;
    const bv = before.map((p) => p.value), av = after.map((p) => p.value);
    const base = median(bv), current = median(av), sigma = sigmaOf(bv);
    return { base, current, delta: current - base, sigma, after, lastValue: av[av.length - 1] };
  }

  // Theil–Sen-lutning per dag: robust mot enstaka avvikande avläsningar.
  function theilSen(points) {
    const slopes = [];
    for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) {
      if (points[j].day !== points[i].day) slopes.push((points[j].value - points[i].value) / (points[j].day - points[i].day));
    }
    return slopes.length ? median(slopes) : 0;
  }

  function spearman(xs, ys) {
    const rank = (a) => { const idx = a.map((v, i) => [v, i]).sort((p, q) => p[0] - q[0]); const r = new Array(a.length);
      for (let i = 0; i < idx.length;) { let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++; const avg = (i + j) / 2 + 1; for (let k = i; k <= j; k++) r[idx[k][1]] = avg; i = j + 1; } return r; };
    const rx = rank(xs), ry = rank(ys), n = xs.length, mx = (n + 1) / 2;
    let num = 0, dx = 0, dy = 0;
    for (let i = 0; i < n; i++) { num += (rx[i] - mx) * (ry[i] - mx); dx += (rx[i] - mx) ** 2; dy += (ry[i] - mx) ** 2; }
    return dx && dy ? num / Math.sqrt(dx * dy) : 0;
  }

  // Enkelt rutnät för att hitta grannar utan att jämföra alla mot alla.
  function gridIndex(points, cellMeters) {
    const cells = new Map();
    const lngScale = 111320 * Math.cos((points[0]?.position.lat || 0) * Math.PI / 180);
    const key = (p) => { const y = Math.floor(p.lat * 111320 / cellMeters), x = Math.floor(p.lng * lngScale / cellMeters); return [x, y]; };
    for (const item of points) { const [x, y] = key(item.position); const k = `${x}:${y}`; if (!cells.has(k)) cells.set(k, []); cells.get(k).push(item); }
    return { near(position, radius) {
      const [x, y] = key(position), span = Math.ceil(radius * 1.01 / cellMeters), out = [];
      for (let dx = -span; dx <= span; dx++) for (let dy = -span; dy <= span; dy++) {
        for (const item of cells.get(`${x + dx}:${y + dy}`) || []) { const d = distance(position, item.position); if (d <= radius) out.push({ item, d }); }
      }
      return out;
    } };
  }

  function buildingKey(item) {
    if (item.place?.building) return `b:${item.place.building}`;
    if (item.place?.streetKey && Number.isFinite(item.place.number)) return `a:${item.place.streetKey}:${item.place.number}`;
    if (item.position) return `p:${Math.round(item.position.lat * 9000)}:${Math.round(item.position.lng * 9000)}`; // ~10 m
    return `m:${item.id}`;
  }

  function fmtDay(i) { const d = fromDayIndex(i); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
  const fmt = (x) => (Math.round(x * 10) / 10).toLocaleString("sv-SE");
  const signed = (x) => `${x >= 0 ? "+" : "−"}${fmt(Math.abs(x))}`;
  const pctText = (base, delta) => base > 0 ? `${delta >= 0 ? "+" : "−"}${Math.round(Math.abs(delta) / base * 100)} %` : null;
  // "Stor procent men liten nivåändring": +50 % från 10 är bara +5 i nivå.
  function scaleNote(base, delta) {
    if (!(base > 0) || !(delta > 0)) return "";
    const rel = delta / base;
    if (rel >= RULES.bigPercent && delta <= RULES.smallAbsolute) return ` ${pctText(base, delta)} mot egen referens (${fmt(base)}), ${signed(delta)} i nivå. Jämför med grannarnas utveckling.`;
    if (rel < 0.2 && delta >= 10) return ` Bara ${pctText(base, delta)} men ${signed(delta)} i nivå från en hög nivå (${fmt(base)}).`;
    return "";
  }

  function build(meters, { coordinates = new Map(), labels = {}, placeOf = () => null } = {}) {
    // 1. Förbered mätare med daglig serie och plats.
    const items = [];
    let lastDay = -Infinity;
    for (const m of meters) {
      if (!eligible(m, labels[m.id] || m.label)) continue;
      const series = dailySeries(m);
      if (series.length < RULES.minBaselineReadings + RULES.minAfterReadings) continue;
      const pos = coordinates.get ? coordinates.get(m.id) : coordinates[m.id];
      const item = { id: m.id, address: m.address, district: m.district || m.area || "Övrigt", series,
        position: validPosition(pos) ? pos : null, place: placeOf(m.address, m.area) || null };
      item.building = buildingKey(item);
      lastDay = Math.max(lastDay, series[series.length - 1].day);
      items.push(item);
    }
    if (!items.length) return { findings: [], commonMode: [], examined: 0 };

    // 2. Förändring per mätare och möjlig startdag.
    const onsets = [];
    for (let d = lastDay - RULES.onsetLookbackDays; d <= lastDay - RULES.minAfterReadings + 1; d++) onsets.push(d);
    for (const it of items) { it.shifts = new Map(); for (const d of onsets) { const s = shiftAt(it.series, d, lastDay); if (s) it.shifts.set(d, s); } }

    // 3. Gemensam drift per distrikt och dag (median av förändringen).
    const commonMode = [], cm = new Map();
    const districts = new Map();
    for (const it of items) { if (!districts.has(it.district)) districts.set(it.district, []); districts.get(it.district).push(it); }
    for (const d of onsets) {
      const all = items.map((it) => it.shifts.get(d)?.delta).filter(Number.isFinite);
      const global = all.length ? median(all) : 0;
      for (const [name, group] of districts) {
        const deltas = group.map((it) => it.shifts.get(d)?.delta).filter(Number.isFinite);
        const value = deltas.length >= RULES.commonModeMin ? median(deltas) : global;
        cm.set(`${name}|${d}`, value);
      }
      commonMode.push({ day: fmtDay(d), median: round1(global), meters: all.length });
    }
    const O = onsets.length;
    for (const it of items) {
      it.z = new Float64Array(O).fill(NaN); it.still = new Uint8Array(O); it.maxZ = -Infinity;
      onsets.forEach((d, k) => {
        const s = it.shifts.get(d); if (!s) return;
        const common = cm.get(`${it.district}|${d}`) || 0;
        s.common = common;
        s.adjusted = s.delta - common;
        s.z = clamp(s.adjusted / s.sigma, -RULES.zCap, RULES.zCap);
        it.z[k] = s.z; it.maxZ = Math.max(it.maxZ, s.z);
        // Fortfarande förhöjt: senaste avläsningen ligger kvar över referensen.
        it.still[k] = s.z >= 1 && (s.lastValue - s.base - common) / s.sigma >= 0.5 ? 1 : 0;
      });
    }

    // 4. Grannar: kartpunkt i första hand, annars samma gata och närliggande husnummer.
    const located = items.filter((it) => it.position);
    const grid = gridIndex(located, 100);
    const byStreet = new Map();
    for (const it of items) if (!it.position && it.place?.streetKey && Number.isFinite(it.place.number)) {
      if (!byStreet.has(it.place.streetKey)) byStreet.set(it.place.streetKey, []); byStreet.get(it.place.streetKey).push(it);
    }
    function neighborhoods(center) {
      if (center.position) return RULES.radii.map((r) => ({ radius: r, basis: "position", members: grid.near(center.position, r) }));
      const street = byStreet.get(center.place?.streetKey) || [];
      if (!street.length) return [];
      return [{ radius: null, basis: "address", members: street.filter((o) => Math.abs(o.place.number - center.place.number) <= RULES.streetSpan).map((o) => ({ item: o, d: null })) }];
    }

    // 5. Skanna: varje mätare som själv har stigit något (z ≥ 1) blir centrum
    //    för cirklar med olika radie; varje möjlig startdag prövas.
    const raw = [];
    for (const center of items) {
      if (center.maxZ < 1) continue;
      for (const hood of neighborhoods(center)) {
        // Ett hus = ett bidrag: flera mätare i samma hus slås ihop till sin median.
        const byBuilding = new Map();
        for (const m of hood.members) { if (!byBuilding.has(m.item.building)) byBuilding.set(m.item.building, []); byBuilding.get(m.item.building).push(m.item); }
        if (byBuilding.size < RULES.minBuildings) continue;
        const groups = [...byBuilding.values()];
        let best = null;
        for (let k = 0; k < O; k++) {
          let sum = 0, n = 0, risers = 0, positive = 0, stillUp = 0;
          for (const g of groups) {
            let z;
            if (g.length === 1) { z = g[0].z[k]; if (z !== z) continue; }
            else { const vals = []; for (const it of g) { const v = it.z[k]; if (v === v) vals.push(v); } if (!vals.length) continue; z = median(vals); }
            sum += z; n++;
            if (z >= 1) risers++;
            if (z > 0) positive++;
            for (const it of g) if (it.still[k]) { stillUp++; break; }
          }
          if (n < RULES.minBuildings || risers < RULES.minRisers || stillUp < RULES.minRisers || positive / n < RULES.minPositiveShare) continue;
          const Z = sum / Math.sqrt(n);
          if (Z >= RULES.zGroup && (!best || Z > best.Z)) best = { Z, k, buildings: n, risers };
        }
        if (best) {
          const day = onsets[best.k];
          raw.push({ center, radius: hood.radius, basis: hood.basis, Z: best.Z, day, buildings: best.buildings, risers: best.risers,
            members: hood.members.filter((m) => m.item.shifts.has(day)) });
        }
      }
    }

    // Kontrollgrupp: mätare i en ring utanför gruppen. Oförändrade mätare längre
    // bort stärker att höjningen är lokal; stiger de också är det mer troligt drift.
    function control(peakItem, rows, day) {
      if (!peakItem.position) return null;
      const inner = Math.max(...rows.map((r) => (r.item.position ? distance(peakItem.position, r.item.position) : 0))) + 50, outer = inner + 400;
      const ids = new Set(rows.map((r) => r.item.id));
      const ring = grid.near(peakItem.position, outer).filter((m) => m.d > inner && !ids.has(m.item.id) && m.item.shifts.has(day));
      if (ring.length < 3) return null;
      return { meters: ring.length, medianDelta: round1(median(ring.map((m) => m.item.shifts.get(day).adjusted))), fromMeters: Math.round(inner), toMeters: Math.round(outer) };
    }

    // 6. Slå ihop överlappande träffar: starkast först.
    raw.sort((a, b) => b.Z - a.Z || String(a.center.id).localeCompare(String(b.center.id)));
    const taken = new Set(), findings = [];
    for (const hit of raw) {
      const rising = hit.members.filter((m) => m.item.shifts.get(hit.day).z >= 1);
      const overlap = rising.filter((m) => taken.has(m.item.id)).length / rising.length;
      if (overlap > 0.5) continue;
      for (const m of rising) taken.add(m.item.id);
      findings.push(describeGroup(hit, items, lastDay, control));
    }

    // 7. Enskilda källor: stor egen höjning, tysta grannar.
    for (const it of items) {
      if (taken.has(it.id)) continue;
      let best = null;
      for (const d of onsets) {
        const s = it.shifts.get(d);
        if (!s || s.z < RULES.singleZ || s.adjusted < RULES.singleDelta || s.after.length < RULES.singleMinReadings) continue;
        // En enstaka störspik räcker inte: minst 75 % av avläsningarna efter
        // starten och de två senaste ska ligga tydligt över referensen.
        const level = Math.max(1.5, 2 * s.sigma);
        const up = s.after.map((p) => p.value - s.base - s.common >= level);
        if (up.filter(Boolean).length / up.length < RULES.singleSupport || !up.slice(-2).every(Boolean)) continue;
        // Lika styrka (taket nås lätt vid stora höjningar): välj den startdag där
        // höjningen är störst, det är där steget faktiskt ligger.
        if (!best || s.z > best.s.z || (s.z === best.s.z && s.adjusted > best.s.adjusted)) best = { d, s };
      }
      if (!best) continue;
      const hood = neighborhoods(it)[0];
      const others = (hood?.members || []).filter((m) => m.item.id !== it.id && m.item.building !== it.building && m.item.shifts.has(best.d));
      const perBuilding = new Map();
      for (const m of others) { if (!perBuilding.has(m.item.building)) perBuilding.set(m.item.building, []); perBuilding.get(m.item.building).push(m.item.shifts.get(best.d).z); }
      const zs = [...perBuilding.values()].map(median);
      const neighborZ = zs.length ? zs.reduce((a, b) => a + b, 0) / Math.sqrt(zs.length) : null;
      if (zs.length < 2 || neighborZ >= RULES.singleNeighborZ) continue;
      findings.push(describeSingle(it, best.d, best.s, zs.length, neighborZ, best.d === onsets[0]));
    }

    findings.sort((a, b) => rankOf(a) - rankOf(b) || b.strength - a.strength);
    findings.forEach((f, i) => { f.id = `p${i + 1}`; });
    return { findings, commonMode, examined: items.length, lastDay: fmtDay(lastDay) };
  }

  const rankOf = (f) => ({ main_line: 0, single_source: 1, shared_source: 2, area_change: 3 }[f.type] ?? 9);

  /* Exakt start och form. Medianjämförelsen ovan är robust men ger en platå
     av nästan lika bra startdagar. Här anpassas gruppens gemensamma kurva
     (höjning mot egen referens, minus gemensam drift samma dag) till två
     modeller: ett steg (plötslig höjning) och en ramp (höjning som växer dag
     för dag). Den modell som passar bäst avgör start och mönster. */
  function refine(rows, everyone, d, lastDay) {
    const from = d - RULES.baselineDays, lo = Math.max(from + 3, d - 7);
    const valueAt = (item, t) => { if (!item.byDay) item.byDay = new Map(item.series.map((p) => [p.day, p.value])); return item.byDay.get(t); };
    const agg = [];
    for (let t = from; t <= lastDay; t++) {
      const cmVals = [];
      for (const it of everyone) { const s = it.shifts.get(d), v = valueAt(it, t); if (s && v != null) cmVals.push(v - s.base); }
      const vals = [];
      for (const r of rows) { const v = valueAt(r.item, t); if (v != null) vals.push(v - r.s.base); }
      if (vals.length) agg.push({ t, y: median(vals) - (cmVals.length ? median(cmVals) : 0) });
    }
    let step = null, ramp = null;
    for (let d0 = lo; d0 <= lastDay - 2; d0++) {
      const before = agg.filter((p) => p.t < d0), after = agg.filter((p) => p.t >= d0);
      if (before.length < 3 || after.length < 3) continue;
      const mean = (a) => a.reduce((s, p) => s + p.y, 0) / a.length;
      const mu0 = mean(before), mu1 = mean(after);
      const sse0 = before.reduce((s, p) => s + (p.y - mu0) ** 2, 0);
      const sseStep = sse0 + after.reduce((s, p) => s + (p.y - mu1) ** 2, 0);
      let sxy = 0, sxx = 0;
      for (const p of after) { const x = p.t - d0 + 1; sxy += x * (p.y - mu0); sxx += x * x; }
      const k = sxx ? sxy / sxx : 0;
      const sseRamp = sse0 + after.reduce((s, p) => s + (p.y - mu0 - k * (p.t - d0 + 1)) ** 2, 0);
      if (mu1 > mu0 && (!step || sseStep < step.sse)) step = { d0, sse: sseStep, rise: mu1 - mu0 };
      if (k > 0 && (!ramp || sseRamp < ramp.sse)) ramp = { d0, sse: sseRamp, k, rise: k * (lastDay - d0 + 1) };
    }
    if (ramp && step && ramp.sse < 0.8 * step.sse && ramp.k >= RULES.growingSlope && ramp.rise >= RULES.growingRise) return { onset: ramp.d0, pattern: "growing", slope: ramp.k };
    return { onset: step ? step.d0 : d, pattern: "step", slope: ramp ? ramp.k : 0 };
  }

  function describeGroup(hit, everyone, lastDay, controlOf) {
    const d = hit.day;
    const rows = hit.members.map((m) => ({ item: m.item, s: m.item.shifts.get(d), dist: m.d }));
    const peak = rows.reduce((a, b) => (b.s.adjusted > a.s.adjusted ? b : a));
    const others = rows.filter((r) => r !== peak).map((r) => r.s.adjusted);
    const located = rows.every((r) => r.item.position);
    let rho = null;
    if (located && rows.length >= 4) rho = spearman(rows.map((r) => distance(peak.item.position, r.item.position)), rows.map((r) => r.s.adjusted));
    else if (!located && rows.length >= 4 && rows.every((r) => Number.isFinite(r.item.place?.number))) rho = spearman(rows.map((r) => Math.abs(r.item.place.number - peak.item.place.number)), rows.map((r) => r.s.adjusted));
    const medOthers = median(others) ?? 0;
    const pointSource = (rho != null && rho <= RULES.pointSourceRho) || (peak.s.adjusted >= RULES.peakRatio * Math.max(0.5, medOthers));
    const positives = rows.map((r) => r.s.adjusted).filter((x) => x > 0);
    const mean = positives.reduce((a, b) => a + b, 0) / Math.max(1, positives.length);
    const sd = Math.sqrt(positives.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, positives.length));
    const uniform = !pointSource && mean > 0 && sd / mean <= RULES.uniformCv;

    // Uppskattad källa: viktad mittpunkt där stora höjningar väger tyngst.
    let estimate = null, between = null;
    if (located) {
      const w = rows.map((r) => Math.max(0, r.s.adjusted) ** 2), W = w.reduce((a, b) => a + b, 0);
      if (W > 0) estimate = { lat: rows.reduce((a, r, i) => a + r.item.position.lat * w[i], 0) / W, lng: rows.reduce((a, r, i) => a + r.item.position.lng * w[i], 0) / W };
      if (estimate) between = [...rows].sort((a, b) => distance(estimate, a.item.position) - distance(estimate, b.item.position)).slice(0, 2).map((r) => r.item.address);
    }
    if (!between) between = [...rows].sort((a, b) => b.s.adjusted - a.s.adjusted).slice(0, 2).map((r) => r.item.address);

    const shape = refine(rows.filter((r) => r.s.z >= 1), everyone, d, lastDay);
    const pattern = shape.pattern;

    let diameter = null;
    if (located) { diameter = 0; for (const a of rows) for (const b of rows) diameter = Math.max(diameter, distance(a.item.position, b.item.position)); }
    const buildings = new Set(rows.map((r) => r.item.building)).size;
    const risers = rows.filter((r) => r.s.z >= 1);
    const type = uniform && rows.length >= RULES.broadMembers ? "area_change" : pointSource ? "main_line" : "shared_source";
    const medDelta = median(risers.map((r) => r.s.adjusted));
    const medBase = median(risers.map((r) => r.s.base));
    // En kvot per mätare, sedan en röst per hus.
    const ratios = new Map();
    for (const {item, s} of risers) if (s.base > 0) {
      if (!ratios.has(item.building)) ratios.set(item.building, []);
      ratios.get(item.building).push(s.adjusted / s.base);
    }
    const medianPct = median([...ratios.values()].map(median));
    const ctrl = controlOf ? controlOf(peak.item, rows, d) : null;
    const span = located ? ` inom ${Math.round(diameter)} m` : " på samma gata";
    const peakText = `${fmt(peak.s.base)} till ${fmt(peak.s.current)}`;
    const typeText = {
      main_line: "Höjningen är störst vid en punkt och avtar utåt. Det mönstret passar en punktkälla, till exempel en läcka på huvudledning eller annan gemensam ledning.",
      shared_source: "Flera närliggande hus har stigit samtidigt, men utan tydlig topp. Gemensam källa är möjlig; jämför med drift och spolning.",
      area_change: "Alla mätare i gruppen har stigit ungefär lika mycket. Det liknar mer en driftändring (tryck, pump, spolning) än en lokal läcka.",
    }[type];
    const action = type === "area_change"
      ? "Kontrollera drift, tryck och spolning i området innan fältkontroll."
      : between.length > 1
        ? `Lyssna först på ventiler och anslutningar mellan ${between.join(" och ")}. Om inget hörs: fortsätt utåt från ${peak.item.address}.`
        : `Lyssna först vid ${peak.item.address}. Om inget hörs: fortsätt utåt längs ledningen.`;
    return {
      type, strength: round1(hit.Z), onset: fmtDay(shape.onset), basis: hit.basis, radius: hit.radius,
      ids: [...new Set([peak.item.id, ...risers.map((r) => r.item.id)])], buildingCount: buildings, risingBuildings: new Set(risers.map((r) => r.item.building)).size,
      diameterMeters: diameter == null ? null : Math.round(diameter),
      peak: { id: peak.item.id, address: peak.item.address, base: round1(peak.s.base), current: round1(peak.s.current), delta: round1(peak.s.adjusted) },
      medianPct, medianDelta: round1(medDelta), medianBase: round1(medBase ?? 0), gradientRho: rho == null ? null : Math.round(rho * 100) / 100, pattern,
      estimate, startBetween: between,
      summary: `${risers.length} mätare på ${new Set(risers.map((r) => r.item.building)).size} adresser${span} har stigit sedan ${fmtDay(shape.onset)}: ${medianPct == null ? "" : `median +${Math.round(medianPct * 100)} % mot egen referens, `}median ${signed(medDelta)} i nivå efter att gemensam drift dragits bort. Mest vid ${peak.item.address} (från ${peakText}).`
        + (pattern === "growing" ? " Höjningen fortsätter att öka, vilket kan tyda på en växande läcka." : "")
        + (ctrl ? ` Längre bort (${ctrl.fromMeters}–${ctrl.toMeters} m, ${ctrl.meters} mätare): median ${signed(ctrl.medianDelta)}.` : ""),
      control: ctrl,
      explanation: typeText,
      action,
      members: rows.map((r) => ({ id: r.item.id, address: r.item.address, base: round1(r.s.base), current: round1(r.s.current),
        delta: round1(r.s.adjusted), z: round1(r.s.z), distanceToPeak: located ? Math.round(distance(peak.item.position, r.item.position)) : null }))
        .sort((a, b) => b.delta - a.delta),
      notes: [
        "Avstånd är fågelvägen mellan kartpunkter, inte längs ledningen. Ledningsnätet är inte känt för appen.",
        "Styrkan är en samlad jämförelse mot varje mätares egen normala variation, inte en läcksannolikhet.",
      ],
    };
  }

  function describeSingle(it, d, s, neighborCount, neighborZ, older = false) {
    // Ligger steget redan i början av sökfönstret började höjningen tidigare.
    const since = older ? `före ${fmtDay(d)}` : fmtDay(d);
    return {
      type: "single_source", strength: round1(s.z), onset: fmtDay(d), onsetBefore: older, basis: it.position ? "position" : "address",
      ids: [it.id], buildingCount: 1, risingBuildings: 1,
      peak: { id: it.id, address: it.address, base: round1(s.base), current: round1(s.current), delta: round1(s.adjusted) },
      medianDelta: round1(s.adjusted), medianBase: round1(s.base), neighborBuildings: neighborCount, neighborStrength: round1(neighborZ),
      pattern: theilSen(s.after) >= RULES.growingSlope ? "growing" : "step",
      summary: `${it.address} har stigit från ${fmt(s.base)} till ${fmt(s.current)} sedan ${since} (${signed(s.adjusted)}${s.base > 0 ? `, ${pctText(s.base, s.adjusted)}` : ""}), medan ${neighborCount} grannhus är oförändrade.` + scaleNote(s.base, s.adjusted),
      explanation: "Höjningen hörs bara vid den här mätaren. Det pekar på en källa nära mätaren: servisledning (SV), ventil eller i fastigheten, snarare än huvudledningen.",
      action: `Kontrollera förbrukning och LEAK-kod för ${it.address}, lyssna på servisventilen och vid mätaren.`,
      members: [{ id: it.id, address: it.address, base: round1(s.base), current: round1(s.current), delta: round1(s.adjusted), z: round1(s.z), distanceToPeak: 0 }],
      notes: ["Grannarnas samlade styrka är låg, så en gemensam ledning är mindre trolig."],
    };
  }

  /* Efterhandstest mot egna bekräftade läckor (samma registrering som
     case-learning.js: labels[id].leakCases / type 'leak'|'repaired' med
     confirmedDate och lineType 'AV' (huvudledning) eller 'SV' (servis)).
     För varje fall körs analysen dag för dag på data som fanns då, från
     30 dagar före bekräftelse till bekräftelsedagen. Svaret visar om och hur
     många dagar i förväg LeakSök hade pekat ut platsen, och med vilken typ.
     Bara mätare inom 1 km från fallet tas med, så det går snabbt. */
  function backtest(meters, { coordinates = new Map(), labels = {}, placeOf = () => null, leadDays = 30, nearMeters = 1000 } = {}) {
    const byId = new Map(meters.map((m) => [m.id, m]));
    const pos = (id) => { const p = coordinates.get ? coordinates.get(id) : coordinates[id]; return validPosition(p) ? p : null; };
    const results = [];
    for (const [id, label] of Object.entries(labels)) {
      const anchor = byId.get(id); if (!anchor) continue;
      const incidents = [...(Array.isArray(label.leakCases) ? label.leakCases : []), ...(["leak", "repaired"].includes(label.type) ? [label] : [])];
      for (const incident of incidents) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(incident.confirmedDate || "")) continue;
        const [y, mo, da] = incident.confirmedDate.split("-").map(Number);
        const confirmed = dayIndex(new Date(y, mo - 1, da));
        const leakPos = validPosition(incident.mapMarks?.leak) ? incident.mapMarks.leak : pos(id);
        const local = meters.filter((m) => {
          if (m.id === id) return true;
          const p = pos(m.id);
          if (leakPos && p) return distance(leakPos, p) <= nearMeters;
          const a = placeOf(anchor.address, anchor.area), b = placeOf(m.address, m.area);
          return a && b && a.streetKey === b.streetKey;
        });
        let first = null;
        for (let asOf = confirmed - leadDays; asOf <= confirmed && !first; asOf++) {
          const view = local.map((m) => ({ ...m, latest: { ageDays: 0 }, label: null, category: m.category === "customer_side" ? "customer_side" : "normal",
            series: m.series.filter((p) => p.date instanceof Date && dayIndex(p.date) <= asOf) }));
          const { findings } = build(view, { coordinates, labels: {}, placeOf });
          const hit = findings.find((f) => f.type !== "area_change" && (f.ids.includes(id)
            || (leakPos && f.estimate && distance(leakPos, f.estimate) <= 150)));
          if (hit) first = { asOf: fmtDay(asOf), daysBefore: confirmed - asOf, type: hit.type, strength: hit.strength, peak: hit.peak.address };
        }
        results.push({ anchorId: id, address: anchor.address, confirmedDate: incident.confirmedDate,
          lineType: ["AV", "SV"].includes(incident.lineType) ? incident.lineType : "okänd", detected: Boolean(first), ...(first || {}),
          typeMatches: first ? (incident.lineType === "AV" ? ["main_line", "shared_source"].includes(first.type) : incident.lineType === "SV" ? first.type === "single_source" : null) : null });
      }
    }
    const scored = results.filter((r) => r.lineType !== "okänd");
    return { cases: results, summary: { cases: results.length, detected: results.filter((r) => r.detected).length,
      medianDaysBefore: median(results.filter((r) => r.detected).map((r) => r.daysBefore)),
      typeCorrect: scored.filter((r) => r.typeMatches).length, typeScored: scored.filter((r) => r.detected).length } };
  }

  return { RULES, build, backtest, scaleNote, _internals: { shiftAt, sigmaOf, spearman, theilSen, dailySeries } };
}));
