/* Nya mätare på en gata: gemensam referens i stället för egen historik.

   En ny mätare saknar historik, så "nivå före ökningen" går inte att räkna.
   Då jämförs den med de andra nya mätarna på samma gata: gatans median blir
   den gemensamma referensen, och en mätare som ligger tydligt över den pekas ut.

   Två sätt att få en grupp:
   - Manuellt: mätare som du markerat som "Nyuppsatt" (hela gatan eller bara
     de du valt). Finns det manuellt markerade på en gata används bara de.
   - Automatiskt: tre eller fler mätare på samma gata vars historik börjar
     inom en vecka från varandra, en tid efter att appen började se
     exporterna. Det kräver att historiken är minst två veckor lång, annars går
     det inte att veta vad som är nytt.

   Ren funktion, ingen DOM. Ändrar aldrig kategori eller beslut: resultatet
   visas som underlag (insikter, graf, Excel). Avståndet mellan mätarna och
   ledningsnätet är okänt; en gata är samma gatunamn och ort i exporten. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.LeakNewMeters = api;
}(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const DAY = 86400000;
  const RULES = Object.freeze({
    minMembers: 3,        // minst tre mätare för en median
    levelDays: 7,         // en mätares nivå = median av senaste sju avläsningsdagarna
    minReadings: 2,       // minst två avläsningsdagar för att räknas med
    maxAgeDays: 3,        // mätaren måste ha avläsning de senaste tre dagarna
    autoMinHistoryDays: 14, // utan två veckors historik går det inte att avgöra vad som är nytt
    autoMinGapDays: 7,    // mätaren började minst sju dagar efter första exporten
    autoRecentDays: 60,   // och högst 60 dagar före senaste exporten
    autoStartSpread: 7,   // startdagar inom sju dagar från varandra i en kedja
    outlierMinDelta: 4,   // minst fyra över gatans median
    outlierSigma: 3,      // och tre normala spridningar
    sigmaFloor: 2,        // minsta spridning (brusenheter)
    sigmaRel: 0.15,       // eller 15 % av medianen
    seriesMaxDays: 120,   // gemensam kurva: senaste 120 dagarna
  });
  const day = (d) => Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY);
  const iso = (n) => new Date(n * DAY).toISOString().slice(0, 10);
  const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const round = (v) => Math.round(v * 10) / 10;

  // En avläsning per dag (senaste värdet den dagen).
  function dailyOf(m) {
    const by = new Map();
    for (const p of m.series || []) if (p?.date instanceof Date && Number.isFinite(p.value)) by.set(day(p.date), p.value);
    return [...by.entries()].sort((a, b) => a[0] - b[0]);
  }
  function levelOf(daily) {
    const last = daily.slice(-RULES.levelDays).map(([, v]) => v);
    return last.length >= RULES.minReadings ? median(last) : null;
  }
  function usable(m) {
    if (!m?.latest || (m.latest.ageDays ?? 0) > RULES.maxAgeDays) return false;
    if (m.codes?.dry) return false;
    return true;
  }

  /* Hittar grupper. options: { labels, placeOf, latestExport }.
     Returnerar { groups: [...], byMeter: Map(id -> info) }. */
  function build(meters, options = {}) {
    const labels = options.labels || {};
    const placeOf = options.placeOf || (() => null);
    const latest = options.latestExport || meters.reduce((d, m) => (m.latest?.date > d ? m.latest.date : d), new Date(0));
    const latestDay = latest instanceof Date && latest.getTime() ? day(latest) : null;
    const groups = [], byMeter = new Map();
    if (latestDay == null) return { groups, byMeter };

    const streetOf = new Map();
    const labelOf = (m) => m.label || labels[m.id] || {};
    for (const m of meters) {
      const place = placeOf(m.address, m.area);
      if (place) streetOf.set(m.id, place);
    }

    // 1) Manuellt markerade.
    const manual = new Map();
    for (const m of meters) {
      const l = labelOf(m);
      if (l.type !== "new_install" || l.hidden || l.oldMeter) continue;
      const place = streetOf.get(m.id);
      if (!place) continue;
      if (!manual.has(place.streetKey)) manual.set(place.streetKey, { street: place.street, members: [] });
      manual.get(place.streetKey).members.push(m);
    }

    // 2) Automatiskt: kedjor av nya mätare med nära startdagar.
    const auto = new Map();
    // "Ny" räknas från den första exporten appen sett, inte från den äldsta avläsningen
    // hos en gammal mätare: annars ser alla mätare ut att vara nya. Utan känd första export
    // görs ingen automatisk gruppering.
    const firstExport = /^\d{4}-\d{2}-\d{2}$/.test(options.firstExportDay || "") ? Math.floor(Date.parse(`${options.firstExportDay}T00:00:00Z`) / DAY) : null;
    if (firstExport != null) {
      const firstSeen = firstExport;
      if (latestDay - firstSeen >= RULES.autoMinHistoryDays) {
        const perStreet = new Map();
        for (const m of meters) {
          const start = m.history?.firstDate;
          const place = streetOf.get(m.id);
          if (!(start instanceof Date) || !place || labelOf(m).hidden || labelOf(m).oldMeter || labelOf(m).type === "new_install") continue;
          const s = day(start);
          if (s - firstSeen < RULES.autoMinGapDays || latestDay - s > RULES.autoRecentDays) continue;
          if (!perStreet.has(place.streetKey)) perStreet.set(place.streetKey, { street: place.street, list: [] });
          perStreet.get(place.streetKey).list.push({ m, s });
        }
        for (const [key, { street, list }] of perStreet) {
          list.sort((a, b) => a.s - b.s);
          let chain = [];
          const close = () => { if (chain.length >= RULES.minMembers) auto.set(`${key}|${chain[0].s}`, { street, members: chain.map((c) => c.m), start: chain[0].s }); chain = []; };
          for (const c of list) {
            if (chain.length && c.s - chain.at(-1).s > RULES.autoStartSpread) close();
            chain.push(c);
          }
          close();
        }
      }
    }

    const make = (key, source, street, members, start) => {
      const rows = [];
      for (const m of members) {
        if (!usable(m)) continue;
        const daily = dailyOf(m);
        const level = levelOf(daily);
        if (level == null) continue;
        rows.push({ m, daily, level });
      }
      if (rows.length < RULES.minMembers) return;
      const levels = rows.map((r) => r.level);
      const med = median(levels);
      const mad = median(levels.map((v) => Math.abs(v - med)));
      const spread = Math.max(1.4826 * mad, RULES.sigmaFloor, RULES.sigmaRel * med);
      // Gemensam kurva: median över mätarna per dag, bara dagar med minst tre värden.
      const perDay = new Map();
      for (const r of rows) for (const [d, v] of r.daily) {
        if (d < latestDay - RULES.seriesMaxDays) continue;
        if (!perDay.has(d)) perDay.set(d, []);
        perDay.get(d).push(v);
      }
      const series = [...perDay.entries()].filter(([, v]) => v.length >= RULES.minMembers).sort((a, b) => a[0] - b[0])
        .map(([d, v]) => ({ date: new Date(d * DAY + 12 * 3600000), value: round(median(v)), n: v.length }));
      const group = { key, source, street, startDay: start != null ? iso(start) : null, median: round(med), spread: round(spread), n: rows.length, ids: rows.map((r) => r.m.id), series, outliers: [] };
      for (const r of rows) {
        const delta = r.level - med;
        const outlier = delta >= Math.max(RULES.outlierMinDelta, RULES.outlierSigma * spread);
        const info = { key, source, street, median: group.median, spread: group.spread, n: group.n, level: round(r.level), delta: round(delta), outlier, series };
        byMeter.set(r.m.id, info);
        if (outlier) group.outliers.push(r.m.id);
      }
      groups.push(group);
    };
    for (const [key, g] of manual) make(key, "manual", g.street, g.members, null);
    for (const [key, g] of auto) {
      // En manuell grupp på samma gata går före automatiken.
      if ([...manual.keys()].some((k) => key.startsWith(`${k}|`))) continue;
      make(key, "auto", g.street, g.members, g.start);
    }
    return { groups, byMeter };
  }

  const num = (v) => (Number.isInteger(v) ? String(v) : String(v).replace(".", ","));
  function describe(info) {
    const who = info.source === "manual" ? "Markerade nya mätare" : "Nya mätare";
    return `${who} på ${info.street.toLowerCase().replace(/^./, (c) => c.toUpperCase())}: median ${num(info.median)} över ${info.n} mätare. Den här ligger på ${num(info.level)} (${info.delta >= 0 ? "+" : ""}${num(info.delta)} mot gatans median).`;
  }
  return { RULES, build, describe, median };
}));
