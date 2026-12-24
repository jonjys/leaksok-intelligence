/* Rank the whole local workspace before choosing a bounded, identity-free
   shortlist. The list is a queue for human review, not an AI diagnosis. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.LeakReviewPlan = api;
}(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const MAX_CASES = 24;
  const ALGORITHM = 'review-20261224-street';
  const MAX_RELATIONS = 36;
  const FIELD_PREVIEW = 5;
  const VENDOR_RESERVE = 8;
  // Gemensamma ökningar: den starkaste mätaren i varje grupp (huvudledning?
  // gemensam källa?) och en enskild källa med tysta grannar (servis/SV?).
  const POOLED_RESERVE = { shared: 3, single: 1 };
  const POOLED_MIN_STRENGTH = 5;
  // Smygande, återkommande och igen efter lagning syns dåligt i dagens siffror
  // men är läckmönster. Två platser reserveras för dem.
  const SLOW_RESERVE = 2;
  const SLOW = ['creeping', 'recurring', 'releak', 'repair_reopened'];
  const slowPattern = m => (m.insights || []).some(i => SLOW.includes(i.code));
  const stockholm = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm", year: "numeric", month: "2-digit", day: "2-digit" });
  const dayKey = (date = new Date()) => stockholm.format(date);
  const hasHistory = m => !!(m?.latest && m.series?.length);
  const fresh = m => m.latest?.ageDays <= 1 && !m.history?.missedExports;
  const available = (m, labels = {}) => hasHistory(m) && (labels[m.id]?.hidden ?? m.label?.hidden) !== true && m.category !== "ignored";
  const customer = m => m.category === "customer_side";
  // Kundsidan (LEAK/BURST = flöde efter mätaren) och ständigt flöde (höghus,
  // verksamheter) är inga ledningsfall. De ingår inte i dagens plan.
  const supplySide = m => !["customer_side", "always_flow"].includes(m.category);
  const RECENT_DAYS = 14;
  function recent(m) {
    const f = m.upFinding, latest = m.latest?.date;
    if (!f || !(latest instanceof Date)) return false;
    const at = f.type === "level_shift" ? f.onset?.at : f.type === "new_signal" ? f.now?.from : f.type === "trend" ? f.ref?.to : null;
    return at instanceof Date && (latest - at) / 86400000 <= RECENT_DAYS;
  }
  const vendor = m => m.category === 'suspect_auto' && Number.isSafeInteger(m.excel?.interestRank) && m.excel.interestRank > 0;
  const pooledPeak = (m, kinds) => m.pooledSignal?.role === 'peak' && m.pooledSignal.strength >= POOLED_MIN_STRENGTH && kinds.includes(m.pooledSignal.type);
  const areaCheck = m => !!m.areaSignal && !['dispatch', 'confirmed', 'repaired', 'ignored', 'noise', 'seasonal', 'customer_side', 'always_flow', 'stale_contact'].includes(m.category);
  const fieldCheck = (m, labels = {}) => available(m, labels) && (m.field?.state === "check" || areaCheck(m));
  const streetWeight = m => m.areaSignal?.street?.priority ? m.areaSignal.street.weight : 0;
  const fieldOrder = (a, b) => {
    const wait = m => (m.field?.blockers || []).reduce((n, b) => n + ({ fresh: 4, dry: 4, coverage: 3, repeat: 2, size: 2, drift: 1, support: 1 }[b.key] || 1), 0);
    const area = m => !m.areaSignal?.broad ? m.areaSignal?.stage === 'repeated' ? 2 : areaCheck(m) ? 1 : 0 : 0;
    return area(b) - area(a) || streetWeight(b) - streetWeight(a) || wait(a) - wait(b) || b.priority - a.priority || String(a.address).localeCompare(String(b.address), "sv", { numeric: true });
  };
  // Åk ut, fältkontroller, ökningar som började senaste 14 dagarna, nya i dag,
  // därefter de starkaste pågående ökningarna. Kundsidan sist (bara vid urval).
  // Områdessignaler (flera adresser samtidigt) före enskilda mätare.
  const lane = (m, labels) => m.category === "dispatch" ? 0 : !supplySide(m) ? 7
    : available(m, labels) && areaCheck(m) ? 1 : recent(m) ? 2 : m.isNewToday ? 3
    : fieldCheck(m, labels) ? 5 : 6;
  const rank = (a, b, labels) => lane(a, labels) - lane(b, labels)
    || Number(Boolean(b.codes?.burst)) - Number(Boolean(a.codes?.burst))
    || ([1, 5].includes(lane(a, labels)) ? fieldOrder(a, b) : b.priority - a.priority)
    || String(a.id).localeCompare(String(b.id), "sv", { numeric: true });

  function diverse(queue, limit, perGroup = 3) {
    const chosen = [], deferred = [], addresses = new Set(), groups = new Map();
    for (const m of queue) {
      if (chosen.length >= limit) break;
      const address = String(m.address || m.id).trim().replace(/\s+/g, ' ').toLocaleLowerCase("sv-SE");
      const group = m.areaSignal?.id || (m.pooledSignal ? `pooled:${m.pooledSignal.id}` : null);
      if (addresses.has(address) || (group && (groups.get(group) || 0) >= perGroup)) { deferred.push(m); continue; }
      addresses.add(address);
      if (group) groups.set(group, (groups.get(group) || 0) + 1);
      chosen.push(m);
    }
    return chosen.concat(deferred.slice(0, Math.max(0, limit - chosen.length)));
  }

  function fieldPreview(meters) {
    return diverse([...meters].sort(fieldOrder), FIELD_PREVIEW, 1);
  }

  // A local cache identity, not a credential or security hash. Histories are
  // immutable between imports; changing a decision does not rehash every day.
  const seriesKeys = new WeakMap();
  function digest(value) {
    const canonical = value => value instanceof Date ? value.toISOString()
      : Array.isArray(value) ? value.map(canonical)
      : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])])) : value;
    const text = JSON.stringify(canonical(value));
    let a = 2166136261, b = 2246822507;
    for (let i = 0; i < text.length; i++) {
      a = Math.imul(a ^ text.charCodeAt(i), 16777619);
      b = Math.imul(b ^ text.charCodeAt(i), 1597334677);
    }
    return `${(a >>> 0).toString(16).padStart(8, '0')}${(b >>> 0).toString(16).padStart(8, '0')}:${text.length}`;
  }
  function seriesKey(series) {
    if (!seriesKeys.has(series)) seriesKeys.set(series, digest([series.length, series.slice(-1460).map(p => [p.date, p.value])]));
    return seriesKeys.get(series);
  }
  function decision(label = {}) {
    const keys = ['type', 'hidden', 'confirmedDate', 'confirmedDateUncertain', 'repairedDate', 'lineType', 'resetAfter', 'notedDate', 'noiseTags'];
    return [...keys.map(k => label[k] ?? null), label.source === 'inbyggt facit', (Array.isArray(label.leakCases) ? label.leakCases : []).map(decision)];
  }
  function contextKey(meters, context = {}) {
    const values = [...meters].sort((a, b) => String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0).map(m => [
      m.id, m.address, seriesKey(context.histories?.get(m.id)?.series || m.series || []),
      m.category, m.priority, m.latest, m.excel, m.codes, m.history, m.interference,
      decision(context.labels?.[m.id] || m.label || {}),
      m.areaSignal ? [m.areaSignal.id, m.areaSignal.stage, m.areaSignal.basis, m.areaSignal.broad, m.areaSignal.stats, m.areaSignal.neighborhood, m.areaSignal.street] : null,
      m.pooledSignal ? [m.pooledSignal.id, m.pooledSignal.type, m.pooledSignal.role, m.pooledSignal.strength, m.pooledSignal.members, m.pooledSignal.delta, m.pooledSignal.base] : null,
      (m.insights || []).map(i => i.code),
    ]);
    return `${ALGORITHM}|${digest([context.latestExport || null, context.coordinatesKey || '', values])}`;
  }

  // Dagens urval gäller nätet. Explicit valda fall kan granskas separat.
  function networkCase(m) {
    const c = m.codes || {};
    return supplySide(m) && !["ignored","confirmed","repaired","noise","seasonal","stale_contact"].includes(m.category)
      && !c.dry && !c.leak && !c.burst && !c.afterMeterText && !c.minimumFlowContinuous && !c.alwaysFlow;
  }
  function candidate(m, labels) {
    return available(m, labels) && networkCase(m) && fresh(m)
      && (m.category === "dispatch" || fieldCheck(m, labels) || m.isNewToday || m.category === "suspect_auto"
        || pooledPeak(m, ["main_line","shared_source","single_source"]) || slowPattern(m));
  }

  // Ett stopp per adress eller sammanhängande signal. En bred driftändring
  // binder inte ihop oberoende stopp. Gruppera före begränsning av antalet.
  function round(meters, labels = {}, ai = null) {
    const reviews = new Map((ai?.phase === "ranked" && !ai.changed ? ai.ranking || [] : [])
      .filter(r => r.traceable && Number.isSafeInteger(r.rank) && r.rank > 0).map(r => [r.id, r]));
    const owners = new Map(), parent = new Map();
    function root(id) {
      while (parent.get(id) !== id) {
        parent.set(id, parent.get(parent.get(id)));
        id = parent.get(id);
      }
      return id;
    }
    function join(key, id) {
      if (!owners.has(key)) owners.set(key, id);
      else parent.set(root(id), root(owners.get(key)));
    }
    const rows = [];
    for (const m of meters) {
      if (!available(m, labels) || !networkCase(m) || !fresh(m) || !Number.isFinite(m.latest.value)) continue;
      const area = m.areaSignal, pool = m.pooledSignal;
      const repeated = area?.stage === "repeated" && !area.broad;
      const shared = pool?.strength >= POOLED_MIN_STRENGTH && ["main_line","shared_source"].includes(pool.type);
      if (!candidate(m, labels) && !shared) continue;
      const address = String(m.address || m.id).trim().replace(/\s+/g," ").toLocaleLowerCase("sv-SE");
      parent.set(m.id, m.id);
      join("address:" + address, m.id);
      if (repeated && area.id) join("area:" + area.id, m.id);
      if (shared && pool.id) join("pool:" + pool.id, m.id);

      const evidence = m.upFinding, per = evidence?.persistence;
      const contrary = (m.insights || []).find(i => i.group === "not_leak");
      const conflict = contrary || area?.broad || pool?.type === "area_change" || m.intermittent;
      const manual = (labels[m.id] || m.label)?.type === "manual_dispatch";
      const sustained = per?.n >= 5 && per.days >= 4 && per.coverage >= .65;
      const ready = m.category === "dispatch" && m.field?.state === "ready" && (manual || !conflict);
      const review = reviews.get(m.id);
      const reasons = [];
      if (streetWeight(m)) reasons.push(`Möjlig huvudledning · +${Math.round(area.stats.medianPct * 100)} % i median på ${area.buildingCount} adresser · ${area.stats.simultaneousDays} gemensamma dagar`);
      if (manual) reasons.push("Manuellt vald för fältkontroll");
      if (Number.isFinite(evidence?.ref?.level) && Number.isFinite(evidence.now?.level)) {
        const fmt = n => n.toLocaleString("sv-SE", {maximumFractionDigits:1});
        reasons.push(`Nivå ${fmt(evidence.ref.level)} → ${fmt(evidence.now.level)}${per?.n ? ` · ${per.n} avläsningar på ${per.days} ${per.days === 1 ? "dag" : "dagar"}` : ""}`);
      }
      if (m.learnedLeakMatch) reasons.push("Liknar en tidigare registrerad läcka");
      if (conflict) reasons.push(contrary?.tag || "Kontrollera möjlig driftstörning");
      // Procent väger tyngre än den enskilda mätarens poäng inom samma beredskapsnivå.
      const weight = conflict ? 0 : streetWeight(m);
      const score = (weight ? (m.priority || 0) * .35 + weight + 45 : (m.priority || 0)) + (repeated || shared ? 22 : 0) + (sustained ? 14 : 0)
        + (m.learnedLeakMatch ? 9 : 0) + (m.codes?.acousticLeak ? 6 : 0) + (manual ? 8 : 0)
        + (review ? Math.max(0, 18 - review.rank) : 0) - (conflict ? 45 : 0);
      const check = repeated || shared || sustained || slowPattern(m) || pooledPeak(m, ["single_source"])
        || m.category === "dispatch" || (m.category === "suspect_auto" && (evidence || vendor(m) || m.codes?.acousticLeak));
      rows.push({meter:m, address, ready, check, score, review, conflict: !!conflict, reason:reasons.join(" · ") || m.summary || m.field?.reason,
        next: conflict ? "Uteslut pump, värme och driftändringar." : ready ? "Lyssna vid mätare och servisventil." :
          m.field?.reason || "Jämför med nästa avläsning och grannarna."});
    }
    const groups = new Map(), stops = [], checks = [];
    for (const row of rows) {
      const key = root(row.meter.id);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    rows.sort((a,b) => Number(b.ready)-Number(a.ready) || b.score-a.score || a.address.localeCompare(b.address,"sv",{numeric:true}) || String(a.meter.id).localeCompare(String(b.meter.id)));
    for (const row of rows) {
      const key = root(row.meter.id), group = groups.get(key);
      if (!group || (!row.ready && !row.check)) continue;
      groups.delete(key);
      const buildings = new Set(group.map(x => x.address)).size;
      const peers = [row.meter.id, ...group.filter(x=>x!==row).map(x=>x.meter.id)];
      const next = buildings >= 2 && !row.conflict ? "Jämför grannarna och kontrollera gemensam ledning." : row.next;
      (row.ready ? stops : checks).push({...row, buildings, peers, next});
    }
    return {stops:stops.slice(0,8), checks:checks.slice(0,3), total:stops.length};
  }

  function shortlist(meters, mode = "daily", labels = {}) {
    const eligible = meters.filter(m => mode === "selection" ? hasHistory(m) : candidate(m, labels)).sort((a, b) => rank(a, b, labels));
    // A vendor's current recommendations must not disappear behind hundreds
    // of local checks. Reserve a bounded share, keeping our own assessment.
    const recommendations = mode === 'daily' ? diverse(eligible.filter(vendor).sort((a,b)=>a.excel.interestRank-b.excel.interestRank||rank(a,b,labels)), VENDOR_RESERVE) : [];
    const reserved = new Set(recommendations);
    // Gemensamma ökningar får några egna platser så att de inte trängs undan av
    // enskilda mätare. Bara toppmätaren i varje grupp, starkast först.
    if (mode === 'daily') {
      // Reservera en representant för vardera av de tre starkaste gatufynden,
      // även om brusnivån är för låg för en individuell varning.
      const streets = new Map();
      for (const m of eligible.filter(streetWeight).sort((a,b) => streetWeight(b) - streetWeight(a)
        || Number(b.id === b.areaSignal.anchorId) - Number(a.id === a.areaSignal.anchorId))) {
        if (!streets.has(m.areaSignal.id)) streets.set(m.areaSignal.id, m);
        if (streets.size === 3) break;
      }
      for (const m of streets.values()) reserved.add(m);
      const strongest = (kinds, limit) => eligible.filter(m => !reserved.has(m) && pooledPeak(m, kinds))
        .sort((a, b) => b.pooledSignal.strength - a.pooledSignal.strength || rank(a, b, labels)).slice(0, limit);
      for (const m of [...strongest(['main_line', 'shared_source'], POOLED_RESERVE.shared), ...strongest(['single_source'], POOLED_RESERVE.single)]) reserved.add(m);
      for (const m of eligible.filter(m => !reserved.has(m) && slowPattern(m)).sort((a, b) => rank(a, b, labels)).slice(0, SLOW_RESERVE)) reserved.add(m);
    }
    const chosen = diverse(eligible.filter(m => !reserved.has(m)), MAX_CASES - reserved.size).concat([...reserved]).sort((a, b) => rank(a, b, labels));
    return { mode, examined: meters.length, candidates: eligible.length, meters: chosen,
      vendorSelected: chosen.filter(vendor).length,
      pooledSelected: chosen.filter(m => pooledPeak(m, ['main_line', 'shared_source', 'single_source'])).length,
      slowSelected: chosen.filter(slowPattern).length };
  }
  // Memory between days. Yesterday's saved plan stays on this device; only the
  // place in that plan and the decision recorded since then leave it, bound to
  // today's anonymous case order. No address, serial number or comment.
  const DECISIONS = ['manual_dispatch','interesting','customer_contact','leak','repaired','seasonal','known_noise','new_install','reset_baseline','ignored','district_heating','large_building','pump','false_alarm'];
  function memory(report, meters, labels = {}, today = dayKey()) {
    const order = report?.result?.review?.order;
    if (!report || !/^\d{4}-\d{2}-\d{2}$/.test(report.day || '') || report.day >= today) return null;
    if (report.result && !Array.isArray(order)) return null;
    const links = new Map(Array.isArray(report.links) ? report.links : []), ranks = new Map();
    (order || []).forEach((caseId, i) => { const id = links.get(caseId)?.id; if (id != null && !ranks.has(String(id))) ranks.set(String(id), i + 1); });
    const selected = (order || []).length, madeAt = Date.parse(report.createdAt);
    if (selected > MAX_CASES) return null;
    return { previousPlan: { day: report.day, selected }, cases: meters.map(m => {
      const rank = ranks.get(String(m.id));
      if (!rank) return null;
      const label = labels[m.id] || m.label || {}, at = Date.parse(label.at);
      const type = ['watch','suspect'].includes(label.type) ? 'interesting' : label.type;
      const decided = DECISIONS.includes(type) && label.source !== 'inbyggt facit' && Number.isFinite(at) && Number.isFinite(madeAt) && at > madeAt && at <= Date.now();
      return { rank, decisionSince: decided ? type : 'none', decisionDate: decided ? dayKey(new Date(at)) : null };
    }) };
  }
  // Only traceable cases still present in the workspace qualify for the batch action.
  function actionable(review, links, byId, labels = {}) {
    const cases = new Map(review.cases.map(item => [item.caseId, item]));
    return [...new Set(review.order.flatMap(id => {
      const item = cases.get(id), local = links.get(id), meter = local && byId.get(local.id);
      return item && !item.untraceable && item.evidenceIds?.length && meter
        && !(labels[meter.id]?.hidden ?? meter.label?.hidden)
        && networkCase(meter) && (!meter.latest || fresh(meter)) ? [meter.id] : [];
    }))].slice(0, FIELD_PREVIEW);
  }
  return { ALGORITHM, MAX_CASES, recent, supplySide, MAX_RELATIONS, FIELD_PREVIEW, dayKey, fieldCheck, fieldOrder, fieldPreview, contextKey, round, shortlist, memory, actionable };
}));

