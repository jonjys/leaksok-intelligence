/* Smart koll: läser regelmotorns resultat för alla mätare efter varje import
   och säger vad som hänt sedan föregående export och vad kurvorna visar utöver
   "steg / steg inte":

   - Sedan igår: nya signaler, ökningar som växer, nivåer som föll tillbaka
     (lagad?), mätare som slutat skicka, nya LEAK-koder, ny rang eller
     ljudhändelse från Kamstrup.
   - Läckmönster: smygande ökning över månader, nivåer som kommer och går,
     ny ökning efter lagning, och skalan (stor procent från låg nivå).
   - Troligen inte läcka: mätarbyte, tillfälligt ljud på hela gatan samma dag,
     pumpmönster, känd störmiljö, DRY, säsong, jämn driftändring.
   - Kamstrup: när vi och Kamstrup är överens och när vi inte är det.

   Ändrar inga kategorier eller prioriteringar. Fynden fästs på mätarna
   (m.insights), räknas ihop för Idag och skickas som belägg till AI-planen. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.LeakInsights = api;
}(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const DAY = 86400000;
  const RULES = Object.freeze({
    growAbs: 4, growRel: 0.2, growSigma: 2,      // växer: ny topp över de senaste avläsningarna
    quietDays: 10, quietAbs: 5, quietRel: 0.33, quietFrom: 15, // föll tillbaka
    stopMin: 2, stopMax: 13,                      // dagar utan ny avläsning
    creepBins: 7, creepBinDays: 30, creepMinBins: 4, creepMinPerBin: 4,
    creepAbs: 5, creepRel: 0.4, creepTau: 0.7, creepStepShare: 0.6,
    recurDays: 120, recurAbs: 5, recurRel: 0.5, recurSigma: 3, recurLong: 3,
    burstDays: 14, burstAbs: 5, burstRel: 0.6, burstBuildings: 3,
    swapBefore: 10, swapAfter: 3, swapRecentDays: 180,
    smallPct: 0.4, smallAbs: 6, smallFrom: 15, bigPct: 0.4, bigAbs: 10,
  });
  const WATCHED = new Set(["dispatch", "suspect_auto", "confirmed", "watch"]);
  const median = (values) => {
    const s = values.filter(Number.isFinite).sort((a, b) => a - b);
    if (!s.length) return null;
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const quantile = (values, q) => {
    const s = values.filter(Number.isFinite).sort((a, b) => a - b);
    if (!s.length) return null;
    const i = (s.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
    return s[lo] + (s[hi] - s[lo]) * (i - lo);
  };
  const days = (a, b) => (b - a) / DAY;
  const r1 = (v) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
  const num = (v) => (Number.isFinite(v) ? (Math.abs(v) >= 10 ? Math.round(v) : Math.round(v * 10) / 10).toLocaleString("sv-SE") : "–");
  const signed = (v) => (Number.isFinite(v) ? `${v >= 0 ? "+" : "−"}${num(Math.abs(v))}` : "–");
  const pctText = (p) => (Number.isFinite(p) ? `${p >= 0 ? "+" : "−"}${Math.round(Math.abs(p) * 100)} %` : "");
  const MONTHS = ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
  const day = (d) => (d instanceof Date ? `${d.getDate()} ${MONTHS[d.getMonth()]}` : "");
  const isLeakCode = (text) => /läckage|\bleak(age)?\b/i.test(String(text || ""));

  // Kendalls tau för en kort följd: andel par som stiger minus andel som sjunker.
  function tau(values) {
    let up = 0, down = 0;
    for (let i = 0; i < values.length; i++) for (let j = i + 1; j < values.length; j++) {
      if (values[j] > values[i]) up++; else if (values[j] < values[i]) down++;
    }
    const pairs = values.length * (values.length - 1) / 2;
    return pairs ? (up - down) / pairs : 0;
  }

  /* ---------- per mätare: kurvan ---------- */

  // Smygande ökning: månadsmedianer som stiger nästan varje månad utan ett
  // enskilt språng. Fångar läckor som växer för långsamt för trendfönstret.
  function creeping(m, latest) {
    const series = m.series || [];
    if (series.length < RULES.creepMinBins * RULES.creepMinPerBin) return null;
    // En genomgång: ålder i dagar → månadsfack, och samma tid i fjol.
    const end = latest.getTime(), perBin = Array.from({ length: RULES.creepBins }, () => []), lastYear = [];
    for (let i = series.length - 1; i >= 0; i--) {
      const p = series[i];
      const age = (end - p.date) / DAY;
      if (!Number.isFinite(p.value) || age < 0) continue;
      if (age > 395) break;
      if (age >= 335) lastYear.push(p.value);
      const k = Math.floor(age / RULES.creepBinDays);
      if (k < RULES.creepBins) perBin[k].push(p.value);
    }
    const bins = [];
    for (let k = RULES.creepBins - 1; k >= 0; k--) if (perBin[k].length >= RULES.creepMinPerBin) bins.push({ k, level: median(perBin[k]), n: perBin[k].length });
    if (bins.length < RULES.creepMinBins || bins[bins.length - 1].k !== 0) return null;
    const first = bins[0], last = bins[bins.length - 1];
    if (first.k < RULES.creepMinBins - 1) return null; // minst tre månader bakåt
    const levels = bins.map((b) => b.level), rise = last.level - first.level;
    if (rise < Math.max(RULES.creepAbs, RULES.creepRel * first.level)) return null;
    if (tau(levels) < RULES.creepTau) return null;
    const steps = levels.slice(1).map((v, i) => v - levels[i]);
    if (Math.max(...steps) > RULES.creepStepShare * rise) return null; // ett språng är en nivåändring, inte smygande
    // Samma tid i fjol: ligger nivån där redan då är det troligen säsong.
    const lastYearLevel = lastYear.length >= 4 ? median(lastYear) : null;
    if (lastYearLevel != null && lastYearLevel >= last.level * 0.9) return null;
    if (m.season?.status === "verified") return null;
    const months = first.k + 1;
    return { from: r1(first.level), to: r1(last.level), months, pct: first.level > 0 ? rise / first.level : null, tau: r1(tau(levels)),
      seasonCaveat: m.season?.status === "possible" };
  }

  // Kommer och går: flera förhöjda perioder på flera dagar som går tillbaka.
  // Kurvan jämnas med median av tre avläsningar så att enstaka toppar inte
  // räknas. En period börjar över tröskeln och slutar först när nivån legat
  // under halva lyftet i tre avläsningar (hysteres), så brus runt tröskeln inte
  // blir många perioder.
  function episodes(m, latest) {
    const all = m.series || [];
    if (all.length < 30) return null;
    let start = all.length;
    while (start > 0 && (latest - all[start - 1].date) / DAY <= RULES.recurDays) start--;
    const raw = all.slice(start).filter((p) => Number.isFinite(p.value));
    if (raw.length < 30) return null;
    const med3 = (a, b, c) => Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
    const pts = raw.map((p, i) => ({ date: p.date, value: i === 0 || i === raw.length - 1 ? p.value : med3(raw[i - 1].value, p.value, raw[i + 1].value) }));
    const base = quantile(pts.map((p) => p.value), 0.3);
    const sigma = Number.isFinite(m.history?.sigma) ? m.history.sigma : 0.08 * base;
    const lift = Math.max(RULES.recurAbs, RULES.recurRel * base, RULES.recurSigma * sigma);
    const enter = base + lift, exit = base + lift / 2;
    const list = [];
    let run = null, below = 0;
    for (const p of pts) {
      if (!run) {
        if (p.value > enter) { run = { from: p.date, to: p.date, n: 1, peak: p.value }; below = 0; }
        continue;
      }
      if (p.value > exit) { run.to = p.date; run.n++; run.peak = Math.max(run.peak, p.value); below = 0; continue; }
      if (++below >= 3) { list.push(run); run = null; }
    }
    const ongoing = Boolean(run);
    if (run) list.push(run);
    const valid = list.filter((x) => x.n >= RULES.recurLong && days(x.from, x.to) >= 2);
    const spaced = valid.filter((x, i) => i === 0 || days(valid[i - 1].to, x.from) >= 5);
    return { base: r1(base), enter: r1(enter), list: spaced.map((x) => ({ ...x, peak: r1(x.peak), days: Math.round(days(x.from, x.to)) + 1 })),
      ongoing: ongoing && spaced.length > 0 && spaced[spaced.length - 1].to === list[list.length - 1].to };
  }

  // Minst två förhöjda perioder där minst en gick tillbaka: antingen har den
  // kommit och gått flera gånger, eller så är den förhöjd igen nu.
  function recurring(m, latest) {
    const e = episodes(m, latest);
    if (!e || e.list.length < 2) return null;
    const finished = e.ongoing ? e.list.slice(0, -1) : e.list;
    if (!(finished.length >= 2 || (finished.length >= 1 && e.ongoing))) return null;
    const first = finished[0];
    return { count: e.list.length, base: e.base, peak: r1(Math.max(...e.list.map((x) => x.peak))),
      shortest: Math.min(...e.list.map((x) => x.days)), longest: Math.max(...e.list.map((x) => x.days)), ongoing: e.ongoing,
      earlier: { from: first.from, to: first.to, peak: first.peak } };
  }

  // Ensam topp: hög avläsning med normala värden på båda sidor (används per gata).
  function spikes(m, latest) {
    const all = m.series || [];
    let start = all.length;
    while (start > 0 && (latest - all[start - 1].date) / DAY <= RULES.burstDays + 2) start--;
    const pts = all.slice(start).filter((p) => Number.isFinite(p.value));
    if (pts.length < 5) return [];
    const base = median(pts.map((p) => p.value));
    const out = [];
    for (let i = 1; i < pts.length - 1; i++) {
      const p = pts[i], a = pts[i - 1], b = pts[i + 1];
      const lift = Math.max(RULES.burstAbs, RULES.burstRel * base);
      if (p.value - base >= lift && a.value - base < lift / 2 && b.value - base < lift / 2 && days(p.date, latest) <= RULES.burstDays) out.push(p.date);
    }
    return out;
  }

  /* ---------- en mätares fynd ---------- */
  function forMeter(m, ctx = {}) {
    const latest = ctx.latestExport || m.latest?.date;
    const out = [];
    const add = (code, group, tag, text, data = {}) => out.push({ code, group, tag, text, ...data });
    if (!m.latest || !(latest instanceof Date)) return out;
    const f = m.finding || {}, up = m.upFinding, label = m.label || {};
    const watched = WATCHED.has(m.category);
    const fresh = (m.latest.ageDays ?? 99) <= 1;

    // Sedan föregående export. Ett nytt hopp på en redan förhöjd nivå är att
    // ökningen växer, inte en ny signal.
    const onTopOfRise = f.type === "new_signal" && f.direction === "up" && f.older && f.ref?.level >= f.older.level + Math.max(4, 0.25 * f.older.level);
    if (m.isNewToday && !onTopOfRise) add("new_signal", "change", "Ny i dag", `Ny signal i senaste exporten: ${m.summary}`);
    const cp = m.changePrev;
    const sigma = Number.isFinite(m.history?.sigma) ? m.history.sigma : 0;
    const before = (m.series || []).slice(-6, -1).filter((p) => days(p.date, m.latest.date) <= 10).map((p) => p.value);
    const newHigh = before.length >= 3 && cp && cp.to >= Math.max(...before) + Math.max(2, sigma)
      && cp.to >= median(before) + Math.max(RULES.growAbs, RULES.growRel * median(before), RULES.growSigma * sigma);
    if (watched && up && fresh && cp && cp.gapDays <= 3 && newHigh && (!m.isNewToday || onTopOfRise)) {
      add("growing", "change", "Växer", `Växer: ${num(cp.from)} → ${num(cp.to)} sedan förra avläsningen (${signed(cp.delta)}${cp.from > 0 ? `, ${pctText(cp.delta / cp.from)}` : ""}).`);
    }
    const dropFrom = f.ref?.level, dropTo = f.type === "new_signal" ? m.latest.value : f.now?.level;
    const dropAt = f.type === "level_shift" ? f.onset?.at : f.type === "new_signal" ? m.latest.date : null;
    if (f.direction === "down" && dropAt && days(dropAt, latest) <= RULES.quietDays && dropFrom >= RULES.quietFrom
      && dropFrom - dropTo >= Math.max(RULES.quietAbs, RULES.quietRel * dropFrom)
      && (watched || label.type || (dropFrom >= 25 && dropTo <= dropFrom * 0.6)) && !["always_flow", "customer_side"].includes(m.category)) {
      const askRepair = ["leak", "manual_dispatch", "interesting", "watch", "suspect"].includes(label.type);
      add("quieted", "change", askRepair ? "Lagad?" : "Föll tillbaka",
        `${f.type === "new_signal" ? "Föll i senaste avläsningen" : `Föll tillbaka sedan ${day(dropAt)}`}: ${num(dropFrom)} → ${num(dropTo)}.${askRepair ? " Lagad eller avstängd? Registrera lagning om det stämmer." : " Lagning, avstängning eller tillfällig källa som upphört."}`);
    }
    const age = m.latest.ageDays;
    if (age >= RULES.stopMin && age <= RULES.stopMax && (m.history?.missedExports ?? 0) >= 1) {
      const raised = up || (m.level?.current ?? 0) >= 50;
      add("stopped", "change", "Slutat skicka", `Ingen ny avläsning sedan ${day(m.latest.date)} (${age} dagar).${raised ? ` Senast ${num(m.latest.value)}, förhöjd – kontrollera kontakt eller batteri.` : " Kontakt, batteri eller avstängd mätare."}`, { important: Boolean(raised || watched) });
    }
    const codes = m.codes || {}, prev = m.excel?.previous;
    if (codes.leakNew && codes.leakSince && days(codes.leakSince, latest) <= 1) add("new_leak_code", "change", "Ny LEAK", "Ny LEAK-kod i dag: flöde utan uppehåll efter mätaren (kundsidan).");
    if (prev && m.excel?.interestRank && !prev.interestRank) add("new_kamstrup", "change", "Ny hos Kamstrup", `Kamstrup listar mätaren som ny av intresse, rang ${m.excel.interestRank}.`);
    if (prev && codes.acousticLeak && !isLeakCode(prev.activeEvents)) add("new_acoustic", "change", "Ny ljudhändelse", `Ny ljudhändelse från Kamstrup: ${codes.activeEvents}.`);

    // Läckmönster i kurvan.
    const creep = creeping(m, latest);
    if (creep && !["customer_side", "always_flow", "repaired", "ignored"].includes(m.category)) {
      add("creeping", "leak", "Smygande", `Smygande ökning: ca ${num(creep.from)} → ${num(creep.to)} på ${creep.months} månader${creep.pct != null ? ` (${pctText(creep.pct)})` : ""}, stiger nästan varje månad. Typiskt för en läcka som växer långsamt.${creep.seasonCaveat ? " Möjligt säsongsmönster finns – jämför med samma tid i fjol." : ""}`, { detail: creep });
    }
    const rec = recurring(m, latest);
    if (rec && !["customer_side", "always_flow", "ignored"].includes(m.category)) {
      const text = rec.count === 2 && rec.ongoing
        ? `Andra gången på 4 månader: förhöjd ${day(rec.earlier.from)}–${day(rec.earlier.to)} (upp till ${num(rec.earlier.peak)} mot normalt ${num(rec.base)}) som gick tillbaka. Nu förhöjd igen.`
        : `Kommer och går: ${rec.count} förhöjda perioder senaste 4 månaderna, ${rec.shortest}–${rec.longest} dagar långa, upp till ${num(rec.peak)} mot normalt ${num(rec.base)}.${rec.ongoing ? " Förhöjd just nu." : ""}`;
      add("recurring", "leak", rec.count === 2 && rec.ongoing ? "Igen" : "Kommer och går", `${text} Kan vara en läcka som bara hörs vid högt tryck eller viss förbrukning, eller återkommande drift.`, { detail: rec });
    }
    if (label.type === "repaired" && m.category === "suspect_auto" && up) {
      add("releak", "leak", "Igen efter lagning", `Stiger igen efter lagningen ${label.repairedDate || ""}: ${m.summary}`.trim());
    } else if (up && Array.isArray(label.leakCases) && label.leakCases.some((c) => c?.repairedDate)) {
      const lastFix = label.leakCases.filter((c) => c?.repairedDate).map((c) => c.repairedDate).sort().pop();
      add("releak", "leak", "Läckt förut", `Har haft läcka här förut (lagad ${lastFix}). Ny ökning nu – samma ställe eller ny läcka i närheten.`);
    }
    if (up && Number.isFinite(up.pct) && Number.isFinite(up.delta) && watched) {
      if (up.pct >= RULES.smallPct && up.delta < RULES.smallAbs && up.ref?.level < RULES.smallFrom) {
        add("scale_small", "scale", "Stor relativ ökning", `${pctText(up.pct)} mot egen referens (${num(up.ref.level)}), ${signed(up.delta)} i nivå. Jämför med grannarnas utveckling.`);
      } else if (up.pct < RULES.bigPct && up.delta >= RULES.bigAbs) {
        add("scale_big", "scale", "Stor i nivå", `Bara ${pctText(up.pct)} men ${signed(up.delta)} i nivå från en hög nivå (${num(up.ref.level)}) – kan vara viktig.`);
      }
    }

    // Troligen inte läcka.
    if (m.intermittent && m.intermittent.count >= 3 && !rec) {
      add("pump_like", "not_leak", "Pumpmönster", `${m.intermittent.count} korta toppar senaste månaden som går tillbaka direkt – typiskt pump, tvättstuga eller annan periodisk förbrukning.`);
    }
    if (m.interference?.any) add("interference", "not_leak", "Störmiljö", m.interference.districtHeating ? "Känd störmiljö (fjärrvärme) på adressen." : "Höghus eller större undercentral – pumpar kan ge brus.");
    if (codes.dry) add("dry", "not_leak", "DRY", "Infokod DRY: luft i mätaren, värdena är opålitliga tills den är vattenfylld.");
    const lastYear = (m.season?.sameTimeLastYear?.n ?? 0) >= 3 ? m.season.sameTimeLastYear.level : null;
    if (up && (m.season?.status === "verified" || (Number.isFinite(lastYear) && lastYear >= 0.9 * up.now.level))) {
      add("season", "not_leak", "Säsong?", Number.isFinite(lastYear) && lastYear >= 0.9 * up.now.level
        ? `Samma tid i fjol låg nivån redan på ca ${num(lastYear)} (nu ${num(up.now.level)}) – troligen säsong, inte ny läcka.`
        : `Återkommande säsongsmönster: vinter ca ${num(m.season.cold)}, sommar ca ${num(m.season.warm)}.`);
    }
    if (m.pooledSignal?.type === "area_change") add("area_drift", "not_leak", "Driftändring", "Hela området steg ungefär lika mycket samma dag – liknar tryck, pump eller spolning mer än en läcka.");

    // Kamstrup mot vår analys.
    const rank = m.excel?.interestRank, acoustic = codes.acousticLeak;
    const supply = !["customer_side", "always_flow"].includes(m.category);
    if (supply && (rank || acoustic) && up && WATCHED.has(m.category)) {
      add("kamstrup_agree", "kamstrup", "Kamstrup håller med", `Både LeakSök och Kamstrup ser något här${rank ? ` (rang ${rank})` : ""}${acoustic ? " (ljudhändelse Läckage)" : ""}.`);
    } else if (supply && rank && !up) {
      const high = (m.level?.current ?? m.latest.value) >= 50;
      const short = (m.history?.spanDays ?? 0) < 60;
      add("kamstrup_only", "kamstrup", "Bara Kamstrup", `Kamstrup föreslår mätaren (rang ${rank}) men nivån har inte ändrats i din historik${high ? ` – den har legat runt ${num(m.level?.current ?? m.latest.value)} hela tiden, kan vara en äldre läcka eller pump` : ""}${short ? `; historiken är bara ${(m.history?.spanDays ?? 0) + 1} dagar` : ""}.`);
    } else if (supply && acoustic && !up) {
      add("acoustic_only", "kamstrup", "Bara ljudhändelse", `Kamstrup har ljudhändelsen ${codes.activeEvents || "Läckage"}, men nivån är oförändrad runt ${num(m.level?.current ?? m.latest.value)}. Lyssna, men jämför med äldre händelser.`);
    } else if (supply && up && (m.category === "dispatch" || (m.category === "suspect_auto" && m.priority >= 75)) && !rank && !acoustic && !codes.follow) {
      add("we_first", "kamstrup", "Före Kamstrup", "LeakSök ser ökningen men Kamstrups export har ingen rang eller ljudhändelse för mätaren.");
    }
    if (supply && up && codes.closedEvents) add("closed_again", "kamstrup", "Hänt förut", `Kamstrup har haft en stängd ljudhändelse här (${codes.closedEvents}). Nu stiger nivån igen.`);
    return out;
  }

  /* ---------- över alla mätare ---------- */
  function build(meters, options = {}) {
    const latest = options.latestExport || meters.reduce((d, m) => (m.latest?.date > d ? m.latest.date : d), new Date(0));
    const placeOf = options.placeOf || (() => null);
    const firstSeen = meters.reduce((d, m) => (m.history?.firstDate && m.history.firstDate < d ? m.history.firstDate : d), latest);
    const per = new Map();
    for (const m of meters) per.set(m.id, forMeter(m, { latestExport: latest }));

    // Mätarbyte: på samma adress slutar en mätare skicka ungefär när en ny börjar.
    const byBuilding = new Map();
    for (const m of meters) {
      const place = placeOf(m.address, m.area);
      if (!place) continue;
      if (!byBuilding.has(place.building)) byBuilding.set(place.building, []);
      byBuilding.get(place.building).push(m);
    }
    const swaps = [];
    for (const group of byBuilding.values()) {
      if (group.length < 2) continue;
      for (const b of group) {
        const start = b.history?.firstDate;
        if (!(start instanceof Date) || days(firstSeen, start) < 7 || days(start, latest) > RULES.swapRecentDays) continue;
        const old = group.find((a) => a !== b && a.history?.lastDate instanceof Date && (a.latest?.ageDays ?? 0) >= 3
          && days(a.history.lastDate, start) <= RULES.swapBefore && days(start, a.history.lastDate) <= RULES.swapAfter);
        if (!old) continue;
        swaps.push({ newId: b.id, oldId: old.id });
        per.get(b.id).push({ code: "meter_swap", group: "not_leak", tag: "Mätarbyte?", text: `Ny mätare sedan ${day(start)} på samma adress där mätare ${old.serial || old.id} slutade ${day(old.history.lastDate)}. Troligen mätarbyte – nivån kan inte jämföras med den gamla mätaren.` });
        per.get(old.id).push({ code: "meter_replaced", group: "not_leak", tag: "Ersatt?", text: `Slutade skicka ${day(old.history.lastDate)}; en ny mätare (${b.serial || b.id}) på samma adress började ${day(start)}. Troligen bytt.` });
      }
    }

    // Tillfälligt ljud på hela gatan: ensamma toppar samma dag på flera adresser.
    const byStreet = new Map();
    for (const m of meters) {
      const place = placeOf(m.address, m.area);
      if (!place) continue;
      const list = spikes(m, latest);
      if (!list.length) continue;
      if (!byStreet.has(place.streetKey)) byStreet.set(place.streetKey, []);
      byStreet.get(place.streetKey).push({ m, place, list });
    }
    const bursts = [];
    for (const [street, items] of byStreet) {
      const dayKeys = new Map();
      for (const it of items) for (const d of it.list) {
        const key = Math.floor((d.getTime() + 2 * 3600000) / DAY);
        for (const k of [key - 1, key, key + 1]) {
          if (!dayKeys.has(k)) dayKeys.set(k, new Map());
          dayKeys.get(k).set(it.place.building, it.m);
        }
      }
      let best = null;
      for (const [k, buildings] of dayKeys) if (buildings.size >= RULES.burstBuildings && (!best || buildings.size > best.buildings.size)) best = { k, buildings };
      if (!best) continue;
      const date = new Date(best.k * DAY);
      const ids = [...best.buildings.values()].map((m) => m.id);
      bursts.push({ street: street.split("|")[0], date, ids });
      for (const id of ids) per.get(id).push({ code: "street_burst", group: "not_leak", tag: "Hela gatan", text: `Tillfällig topp runt ${day(date)} på ${ids.length} adresser på ${street.split("|")[0]} som gick tillbaka direkt – troligen arbete, spolning eller trafik, inte läcka.` });
    }

    // Gammal mätare utan läcksignal på en gata där grannarna (nya mätare) stiger.
    // Läckan syns då bara hos grannarna: ljudet fortplantar sig i ledningen.
    const labels = options.labels || {};
    const isOld = (m) => { const l = m.label || labels[m.id] || {}; return l.oldMeter === true || l.meterKind === "old_nodetector"; };
    const rising = (m) => m.finding?.direction === "up" && ["new_signal", "level_shift", "trend"].includes(m.finding.type)
      && (m.latest?.ageDays ?? 99) <= 3 && !["repaired", "ignored", "stale_contact"].includes(m.category) && !(m.label || labels[m.id] || {}).hidden;
    const oldStreets = [];
    for (const m of meters) if (isOld(m)) per.get(m.id).push({ code: "old_meter", group: "scale", tag: "Gammal mätare", text: "Gammal mätare utan läcksignal: den varnar inte själv. Läckor på den här adressen syns bara hos grannarna." });
    const streets = new Map();
    for (const m of meters) {
      const place = placeOf(m.address, m.area);
      if (!place) continue;
      if (!streets.has(place.streetKey)) streets.set(place.streetKey, { street: place.street || place.streetKey.split("|")[0], list: [] });
      streets.get(place.streetKey).list.push(m);
    }
    for (const { street, list } of streets.values()) {
      const olds = list.filter(isOld), others = list.filter((m) => !isOld(m) && m.latest);
      if (!olds.length || others.length < 3) continue;
      const risers = others.filter(rising);
      if (risers.length < 2 || risers.length / others.length < 0.3) continue;
      const ids = risers.map((m) => m.id);
      for (const o of olds) {
        per.get(o.id).push({ code: "old_meter_street", group: "leak", tag: "Gammal mätare – grannarna stiger", important: true,
          text: `Gammal mätare utan läcksignal. ${risers.length} av ${others.length} andra mätare på ${street} har stigit senaste dagarna. En läcka här syns bara hos grannarna, så kontrollera den här adressen och gatans ledning.` });
      }
      oldStreets.push({ street, oldIds: olds.map((o) => o.id), riserIds: ids, others: others.length });
    }

    // Sammanställning för Idag.
    const ids = (code) => meters.filter((m) => per.get(m.id).some((i) => i.code === code));
    const byPriority = (list) => list.sort((a, b) => (b.priority || 0) - (a.priority || 0));
    const watched = (m) => WATCHED.has(m.category);
    for (const m of meters) m.insights = per.get(m.id);
    const stopped = byPriority(ids("stopped"));
    const digest = {
      exportDate: latest,
      counts: {
        newSignals: ids("new_signal").length,
        growing: ids("growing").length,
        quieted: ids("quieted").length,
        stopped: stopped.length,
        stoppedImportant: stopped.filter((m) => m.insights.some((i) => i.code === "stopped" && i.important)).length,
        newLeakCodes: ids("new_leak_code").length,
        newKamstrup: ids("new_kamstrup").length,
        newAcoustic: ids("new_acoustic").length,
      },
      groups: {
        growing: byPriority(ids("growing")).map((m) => m.id),
        quieted: byPriority(ids("quieted")).map((m) => m.id),
        stopped: stopped.filter((m) => m.insights.some((i) => i.code === "stopped" && i.important)).map((m) => m.id),
        slow: byPriority(meters.filter((m) => m.insights.some((i) => ["creeping", "recurring", "releak"].includes(i.code)))).map((m) => m.id),
        notLeak: byPriority(meters.filter((m) => watched(m) && m.insights.some((i) => i.group === "not_leak"))).map((m) => m.id),
        kamstrup: byPriority(meters.filter((m) => m.insights.some((i) => ["kamstrup_only", "acoustic_only", "new_kamstrup", "new_acoustic"].includes(i.code)))).map((m) => m.id),
        weFirst: byPriority(meters.filter((m) => m.insights.some((i) => i.code === "we_first"))).map((m) => m.id),
      },
      swaps, bursts, oldStreets,
    };
    const c = digest.counts;
    const parts = [c.newSignals && `${c.newSignals} nya`, c.growing && `${c.growing} växer`, c.quieted && `${c.quieted} föll tillbaka`, c.stoppedImportant && `${c.stoppedImportant} viktiga slutade skicka`].filter(Boolean);
    digest.headline = parts.length ? parts.join(" · ") : "Inget nytt sedan förra exporten";
    return digest;
  }

  return { RULES, forMeter, build, creeping, recurring, episodes, spikes };
}));
