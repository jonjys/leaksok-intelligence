/* Lagningsminne: hittar var läckor sannolikt har lagats genom att läsa
   kurvorna, och lär sig av de lagningar som är registrerade för hand.

   En trolig lagning är en förhöjd nivå som hållit i minst en vecka och sedan
   gått tillbaka till nära den nivå mätaren hade före ökningen. Kurvan bevisar
   inte att något lagats: avstängning, ändrad förbrukning och driftändringar ger
   samma bild. Därför visas fynden som "trolig lagning", aldrig som beslut, och
   de ändrar inga kategorier eller prioriteringar.

   Lärandet är lokalt och synligt:
   - registrerade lagdatum jämförs med vad kurvan visar (träffsäkerhet),
   - efter minst fem träffar anpassas kravet på hur länge en förhöjning ska ha
     hållit till vad dessa lagningar brukar visa (inom fasta gränser),
   - samtidiga nivåfall på många adresser räknas som driftändring och inte som
     lagning, medan fall på samma gata inom några dagar visas som gemensam
     lagning. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.LeakRepairs = api;
}(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const DAY = 86400000;
  const RULES = Object.freeze({
    minBefore: 5,        // avläsningar i nivån före ökningen
    minAfter: 4,         // avläsningar i nivån efter fallet
    minPlateauDays: 7,   // så länge ska den förhöjda nivån ha hållit
    minPlateauReadings: 5,
    runLength: 3,        // avläsningar i rad utanför bandet = ny nivå
    recovery: 0.65,      // andel av ökningen som ska ha gått tillbaka
    tolAbs: 2, tolRel: 0.25, tolSigma: 3,
    abruptGapDays: 3,    // fallet sker mellan två avläsningar högst så långt isär
    recentDays: 30,
    registeredMatchDays: 7,
    learnMin: 5, plateauFloor: 5, plateauCeil: 10,
    clusterDays: 3, streetSpan: 20, systemMeters: 6,
  });

  const dayNum = (d) => Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY);
  const days = (a, b) => dayNum(b) - dayNum(a);
  const median = (a) => { const s = [...a].sort((x, y) => x - y), n = s.length; return n ? (s[(n - 1) >> 1] + s[n >> 1]) / 2 : null; };
  const r1 = (v) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
  const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const parseDay = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s || "") ? new Date(`${s}T12:00:00`) : null);

  function daily(series) {
    const byDay = new Map();
    for (const p of series || []) {
      if (!(p.date instanceof Date) || Number.isNaN(+p.date) || !Number.isFinite(p.value)) continue;
      byDay.set(dayNum(p.date), { date: p.date, value: p.value });
    }
    return [...byDay.entries()].sort((a, b) => a[0] - b[0]).map(([, p]) => p);
  }
  const smooth = (pts) => pts.map((p, i) => {
    if (i === 0 || i === pts.length - 1) return p;
    const a = pts[i - 1].value, b = p.value, c = pts[i + 1].value;
    return { date: p.date, value: Math.max(Math.min(a, b), Math.min(Math.max(a, b), c)) };
  });
  function sigmaOf(pts) {
    const d = [];
    for (let i = 1; i < pts.length; i++) d.push(Math.abs(pts[i].value - pts[i - 1].value));
    return d.length ? 1.4826 * median(d) / Math.SQRT2 : 0;
  }

  /* Delar kurvan i nivåer: en ny nivå börjar när tre avläsningar i rad ligger
     utanför bandet kring nuvarande nivå, åt samma håll. Enstaka avvikare
     stannar i nivån de kom ifrån. */
  function levels(pts, sigma) {
    const segs = [];
    let cur = null;
    const levelOf = (s) => median(s.values.slice(-8));
    const tol = (lvl) => Math.max(RULES.tolAbs, RULES.tolRel * lvl, RULES.tolSigma * sigma);
    const open = (i) => ({ from: i, to: i, values: [pts[i].value] });
    for (let i = 0; i < pts.length; i++) {
      if (!cur) { cur = open(i); continue; }
      const lvl = levelOf(cur), band = tol(lvl), v = pts[i].value;
      if (Math.abs(v - lvl) <= band) { cur.to = i; cur.values.push(v); continue; }
      const side = Math.sign(v - lvl);
      let run = 1;
      while (i + run < pts.length && run < RULES.runLength && Math.sign(pts[i + run].value - lvl) === side && Math.abs(pts[i + run].value - lvl) > band) run++;
      if (run >= RULES.runLength) { segs.push(cur); cur = open(i); } else { cur.to = i; cur.values.push(v); }
    }
    if (cur) segs.push(cur);
    return segs.map((s) => ({ ...s, level: levelOf(s), n: s.values.length,
      start: pts[s.from].date, end: pts[s.to].date, days: days(pts[s.from].date, pts[s.to].date) + 1 }))
      .map((s) => ({ ...s, tol: tol(s.level) }));
  }

  /* Troliga lagningar i en mätares kurva. */
  function detect(series, options = {}) {
    const rules = { ...RULES, ...options };
    const pts = smooth(daily(series));
    if (pts.length < rules.minBefore + rules.minPlateauReadings + rules.minAfter) return [];
    const segs = levels(pts, sigmaOf(pts));
    const events = [];
    for (let j = 1; j < segs.length - 1; j++) {
      const before = segs[j - 1], high = segs[j], after = segs[j + 1];
      const lift = high.level - before.level;
      if (lift < before.tol) continue;
      if (before.n < rules.minBefore || high.n < rules.minPlateauReadings || high.days < rules.minPlateauDays || after.n < rules.minAfter) continue;
      const recovery = (high.level - after.level) / lift;
      if (recovery < rules.recovery) continue;
      const gap = days(pts[high.to].date, pts[after.from].date);
      const abrupt = gap <= rules.abruptGapDays;
      const longEnough = high.days >= 14 && after.n >= 7;
      events.push({
        from: high.start, to: pts[after.from].date, dropDay: isoDay(pts[after.from].date),
        before: r1(before.level), plateau: r1(high.level), after: r1(after.level),
        lift: r1(lift), liftPct: before.level > 0 ? Math.round((lift / before.level) * 100) : null,
        plateauDays: high.days, recovery: Math.min(1.5, Math.round(recovery * 100) / 100),
        abrupt, confidence: abrupt && longEnough ? "hög" : "medel", toZero: after.level === 0,
      });
    }
    return events;
  }

  /* Lagningar som registrerats för hand: etikett eller ärende med lagdatum. */
  function registered(label) {
    const out = [];
    const cases = [...(Array.isArray(label?.leakCases) ? label.leakCases : []), ...(label?.repairedDate ? [label] : [])];
    const seen = new Set();
    for (const c of cases) {
      const repaired = parseDay(c.repairedDate), confirmed = parseDay(c.confirmedDate);
      if (!repaired || seen.has(c.repairedDate)) continue;
      seen.add(c.repairedDate);
      out.push({ repairedDate: c.repairedDate, repaired, confirmed });
    }
    return out;
  }

  function streetOf(m, placeOf) {
    const place = placeOf?.(m.address, m.area);
    return place ? { key: place.streetKey, number: place.number } : null;
  }

  /* Grupperar fall som sker samtidigt: många adresser samma dag är driftändring,
     några på samma gata är en gemensam lagning. */
  function clusters(items, placeOf) {
    const out = [];
    const sorted = [...items].sort((a, b) => a.drop - b.drop);
    const used = new Set();
    sorted.forEach((a, i) => {
      if (used.has(i)) return;
      const group = [i];
      sorted.forEach((b, k) => { if (k !== i && !used.has(k) && Math.abs(days(a.drop, b.drop)) <= RULES.clusterDays) group.push(k); });
      if (group.length < 2) return;
      const members = group.map((k) => sorted[k]);
      const streets = new Map();
      for (const m of members) if (m.street) (streets.get(m.street.key) || streets.set(m.street.key, []).get(m.street.key)).push(m);
      if (members.length >= RULES.systemMeters && streets.size >= 3) {
        group.forEach((k) => used.add(k));
        out.push({ kind: "system", day: isoDay(members[0].drop), meters: members.map((m) => m.id), streets: streets.size });
        return;
      }
      const best = [...streets.values()].sort((x, y) => y.length - x.length)[0];
      if (best && best.length >= 2) {
        const nums = best.map((m) => m.street.number).filter(Number.isFinite);
        if (nums.length === best.length && Math.max(...nums) - Math.min(...nums) <= RULES.streetSpan) {
          best.forEach((m) => used.add(sorted.indexOf(m)));
          out.push({ kind: "common", day: isoDay(best[0].drop), meters: best.map((m) => m.id), street: best[0].street.key });
        }
      }
    });
    return out;
  }

  /* Hela flödet: upptäck, lär av registrerade lagningar, upptäck igen med det
     som lärts, gruppera samtidiga fall och beskriv varje mätare. */
  function build(meters, { labels = {}, latestExport, placeOf, cache } = {}) {
    const latest = latestExport instanceof Date ? latestExport : meters.reduce((d, m) => (m.latest?.date > d ? m.latest.date : d), new Date(0));
    // Kurvorna ändras inte av ett beslut: fynden återanvänds mellan körningar
    // tills mätarens serie eller kraven ändras.
    const detectCached = (m, rules) => {
      const sig = `${m.series?.length || 0}|${m.series?.at(-1)?.date?.getTime?.() ?? 0}|${rules.minPlateauDays ?? ""}`;
      const key = `repairs|${m.id}|${rules.minPlateauDays ?? ""}`;
      const hit = cache?.get(key);
      if (hit && hit.sig === sig) return hit.events;
      const events = detect(m.series, rules);
      cache?.set(key, { sig, events });
      return events;
    };
    const run = (rules) => new Map(meters.map((m) => [m.id, detectCached(m, rules)]));
    const validate = (found) => {
      let total = 0, matched = 0; const lags = [];
      for (const m of meters) for (const r of registered(labels[m.id])) {
        total++;
        const hit = (found.get(m.id) || []).find((e) => Math.abs(days(e.to, r.repaired)) <= RULES.registeredMatchDays);
        if (hit) { matched++; lags.push(days(hit.to, r.repaired)); }
      }
      return { registered: total, matched, share: total ? Math.round((matched / total) * 100) : null, medianOffsetDays: lags.length ? median(lags) : null };
    };
    let found = run({});
    let validation = validate(found);
    // Lär: efter minst fem träffar anpassas kravet på förhöjningens längd.
    let learned = { adapted: false, minPlateauDays: RULES.minPlateauDays };
    if (validation.matched >= RULES.learnMin) {
      const lengths = [];
      for (const m of meters) for (const r of registered(labels[m.id])) {
        const hit = (found.get(m.id) || []).find((e) => Math.abs(days(e.to, r.repaired)) <= RULES.registeredMatchDays);
        if (hit) lengths.push(hit.plateauDays);
      }
      const q = [...lengths].sort((a, b) => a - b)[Math.floor((lengths.length - 1) * 0.25)];
      const minPlateauDays = Math.max(RULES.plateauFloor, Math.min(RULES.plateauCeil, Math.round(q * 0.5)));
      if (minPlateauDays !== RULES.minPlateauDays) {
        found = run({ minPlateauDays });
        validation = validate(found);
      }
      learned = { adapted: minPlateauDays !== RULES.minPlateauDays, minPlateauDays };
    }
    const all = [];
    for (const m of meters) for (const e of found.get(m.id) || []) all.push({ id: m.id, drop: e.to, street: streetOf(m, placeOf), event: e });
    const groups = clusters(all, placeOf);
    const systemDays = new Set(groups.filter((g) => g.kind === "system").flatMap((g) => g.meters.map((id) => `${id}|${g.day}`)));
    const commonDays = new Map(groups.filter((g) => g.kind === "common").flatMap((g) => g.meters.map((id) => [`${id}|${g.day}`, g])));

    const byMeter = new Map();
    const lagDays = [];
    for (const m of meters) {
      const events = (found.get(m.id) || []).map((e) => {
        const key = `${m.id}|${e.dropDay}`;
        const group = commonDays.get(key);
        const sys = [...systemDays].some((k) => k.startsWith(`${m.id}|`) && Math.abs(days(parseDay(k.split("|")[1]), e.to)) <= RULES.clusterDays);
        return { ...e, likelySystem: sys, common: group ? { street: group.street, meters: group.meters.length } : null };
      });
      const real = events.filter((e) => !e.likelySystem);
      const last = real.at(-1) || null;
      let reopened = null;
      if (last && m.series?.length) {
        const tail = daily(m.series).slice(-RULES.runLength);
        const gate = Math.max(RULES.tolAbs, RULES.tolRel * last.after);
        if (tail.length === RULES.runLength && days(last.to, tail[0].date) > 7 && tail.every((p) => p.value - last.after >= gate)) {
          reopened = { level: r1(median(tail.map((p) => p.value))), after: last.after, since: last.dropDay };
        }
      }
      const regs = registered(labels[m.id]);
      byMeter.set(m.id, { events, last, reopened, registered: regs.map((r) => r.repairedDate),
        sinceDays: last ? days(last.to, latest) : null, closedEvents: Boolean(m.codes?.closedEvents) });
      for (const r of regs) if (r.confirmed) lagDays.push(days(r.confirmed, r.repaired));
    }
    const recent = [...byMeter.entries()].filter(([, v]) => v.last && v.sinceDays <= RULES.recentDays && v.sinceDays >= 0).map(([id]) => id);
    const lifts = [...byMeter.values()].flatMap((v) => v.events.filter((e) => !e.likelySystem).map((e) => e));
    const profile = lifts.length ? {
      events: lifts.length, meters: [...byMeter.values()].filter((v) => v.events.some((e) => !e.likelySystem)).length,
      medianPlateauDays: median(lifts.map((e) => e.plateauDays)), medianLift: median(lifts.map((e) => e.lift)),
      medianLiftPct: median(lifts.map((e) => e.liftPct).filter(Number.isFinite)), abruptShare: Math.round((lifts.filter((e) => e.abrupt).length / lifts.length) * 100),
      medianDaysConfirmedToRepaired: lagDays.length ? median(lagDays) : null,
    } : null;
    return { byMeter, clusters: groups, recent, profile, validation, learned };
  }

  return { RULES, detect, build, registered, levels, daily };
}));
