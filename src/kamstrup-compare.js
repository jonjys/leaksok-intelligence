/* LeakSök × Kamstrup: vad ser båda, vad ser bara LeakSök och vad ser bara
   Kamstrup i senaste exporten, och hur långt före Kamstrups flagga kurvan
   började stiga.

   Grupperna kommer från Smart koll (src/insights.js), så siffrorna är desamma
   som i listorna:
   - Båda ser: kamstrup_agree (LeakSök flaggar och Kamstrup har rang eller
     ljudhändelse Läckage).
   - Bara LeakSök: we_first (LeakSök ser ökningen, Kamstrup har ingen rang
     eller ljudhändelse).
   - Bara Kamstrup: kamstrup_only och acoustic_only (Kamstrup flaggar, nivån
     står still i historiken).

   Försprång: för Båda ser jämförs dagen då ökningen började i kurvan (samma
   startdag som Nytt 14 dagar) med den första exporten i Kamstrups pågående
   flaggning. Det är ett mått på kurvan, inte på när någon agerade. Inget
   ändras och inget skickas; allt räknas på enheten. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.LeakKamstrupCompare = api;
}(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const DAY = 86400000;
  const GROUPS = Object.freeze({
    both: ["kamstrup_agree"],
    onlyLeakSok: ["we_first"],
    onlyKamstrup: ["kamstrup_only", "acoustic_only"],
  });
  const has = (m, codes) => (m.insights || []).some((i) => codes.includes(i.code));
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const days = (from, to) => Math.round((startOfDay(to) - startOfDay(from)) / DAY);
  const toDate = (v) => { const d = v instanceof Date ? v : new Date(v); return Number.isNaN(d.getTime()) ? null : d; };

  // Kamstrup flaggar en rad: rang (Mätare av intresse) eller ljudhändelse Läckage.
  function flagged(row) {
    const rank = Number(row?.interestRank);
    return (Number.isFinite(rank) && rank > 0) || /läckage/i.test(String(row?.activeEvents || ""));
  }

  /* Första exportdagen i Kamstrups pågående flaggning, per mätare.
     files: [{ exportDate, rows: [{ id, interestRank, activeEvents }] }]. */
  function kamstrupSince(files, ids) {
    const wanted = new Set(ids);
    const perId = new Map([...wanted].map((id) => [id, new Map()]));
    for (const file of files || []) {
      const at = toDate(file.exportDate);
      if (!at) continue;
      const key = startOfDay(at).getTime();
      for (const row of file.rows || []) {
        const id = String(row.id ?? "").trim();
        if (!wanted.has(id)) continue;
        const map = perId.get(id);
        map.set(key, Boolean(map.get(key)) || flagged(row));
      }
    }
    const out = new Map();
    for (const [id, map] of perId) {
      const keys = [...map.keys()].sort((a, b) => a - b);
      let first = null;
      for (let i = keys.length - 1; i >= 0 && map.get(keys[i]); i--) first = keys[i];
      if (first != null) out.set(id, new Date(first));
    }
    return out;
  }

  const median = (list) => {
    if (!list.length) return null;
    const s = [...list].sort((a, b) => a - b), mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
  };

  /* meters: analyserade mätare (med insights). inScope: filter, t.ex. område.
     onsetOf: appens startdag för ökningen (Date eller null). */
  function compare({ meters = [], files = [], onsetOf = () => null, inScope = () => true } = {}) {
    const byPriority = (a, b) => (b.priority || 0) - (a.priority || 0) || String(a.id).localeCompare(String(b.id));
    const scoped = meters.filter(inScope);
    const pick = (codes) => scoped.filter((m) => has(m, codes)).sort(byPriority);
    const both = pick(GROUPS.both), onlyLeakSok = pick(GROUPS.onlyLeakSok), onlyKamstrup = pick(GROUPS.onlyKamstrup);
    const since = kamstrupSince(files, both.map((m) => m.id));
    const leads = [];
    for (const m of both) {
      const onset = toDate(onsetOf(m)), first = since.get(m.id);
      if (!onset || !first) continue;
      leads.push({ id: m.id, address: m.address || m.id, onset, kamstrupFirst: first, days: days(onset, first) });
    }
    leads.sort((a, b) => b.days - a.days || a.id.localeCompare(b.id));
    const ahead = leads.filter((l) => l.days > 0);
    return {
      both: both.map((m) => m.id),
      onlyLeakSok: onlyLeakSok.map((m) => m.id),
      onlyKamstrup: onlyKamstrup.map((m) => m.id),
      leads,
      ahead: ahead.length,
      sameDay: leads.filter((l) => l.days === 0).length,
      behind: leads.filter((l) => l.days < 0).length,
      medianAhead: median(ahead.map((l) => l.days)),
      total: both.length + onlyLeakSok.length + onlyKamstrup.length,
    };
  }

  // En mening för sidhuvudet och presentationen.
  function headline(r) {
    if (!r.total) return "Varken LeakSök eller Kamstrup flaggar något i senaste exporten.";
    const parts = [`${r.both.length} ser båda`, `${r.onlyLeakSok.length} bara LeakSök`, `${r.onlyKamstrup.length} bara Kamstrup`];
    const lead = r.ahead ? ` I ${r.ahead} av ${r.leads.length} gemensamma fall steg kurvan före Kamstrups flagga, median ${r.medianAhead} ${r.medianAhead === 1 ? "dag" : "dagar"}.` : "";
    return `${parts.join(" · ")}.${lead}`;
  }

  return { GROUPS, flagged, kamstrupSince, compare, headline };
}));
