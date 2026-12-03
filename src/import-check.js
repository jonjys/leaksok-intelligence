/* Smart koll: en kort, förklarande kontroll av varje ny export mot historiken.
   Ren funktion utan DOM. Den ändrar inga data och blockerar ingen import; den
   ger bara noteringar som visas i importloggen. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.LeakImportCheck = api;
}(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const DAY = 86400000;
  const MAX_AGE_DAYS = 3;
  const GAP_DAYS = 2;
  const COUNT_DROP = 0.1;
  const MISSING_VALUE_SHARE = 0.2;
  const pct = (n) => `${Math.round(n * 100)} %`;
  const days = (n) => `${n} ${n === 1 ? "dag" : "dagar"}`;
  const dayStart = (d) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());

  /* exported: { name, exportDate, exportDateSource, rows }
     previous: tidigare exporter (utan den nya), now: Date. */
  function checkExport(exported, previous = [], now = new Date()) {
    const notes = [];
    const rows = exported.rows || [];
    const name = exported.name;
    const add = (level, text) => notes.push({ level, text: `${name}: ${text}` });
    const date = exported.exportDate;
    if (date instanceof Date && !Number.isNaN(date.getTime())) {
      const age = Math.round((dayStart(now) - dayStart(date)) / DAY);
      if (age < 0) add("warn", `exportdatumet ${date.toLocaleDateString("sv-SE")} ligger i framtiden. Kontrollera datorns datum och filens namn.`);
      else if (age > MAX_AGE_DAYS) add("warn", `exporten är ${days(age)} gammal. Nyare avläsningar kan saknas.`);
      if (exported.exportDateSource === "filens ändringstid") add("info", "exportdatumet kommer från filens ändringstid, inte från filnamnet. Ändra filen och datumet ändras med den.");
      const earlier = previous.filter((f) => f.exportDate < date);
      const last = earlier.length ? earlier.reduce((a, b) => (a.exportDate > b.exportDate ? a : b)) : null;
      if (last) {
        const gap = Math.round((dayStart(date) - dayStart(last.exportDate)) / DAY);
        if (gap > GAP_DAYS) add("info", `${days(gap)} sedan föregående export. Dagar däremellan saknas i historiken.`);
        const before = new Set(last.rows.map((r) => r.id));
        const have = new Set(rows.map((r) => r.id));
        const gone = [...before].filter((id) => !have.has(id)).length;
        const fresh = [...have].filter((id) => !before.has(id)).length;
        if (before.size && gone / before.size >= COUNT_DROP) add("warn", `${gone} av ${before.size} mätare från föregående export finns inte med (${pct(gone / before.size)}). Kan vara en delexport.`);
        if (fresh && before.size) add("info", `${fresh} nya mätare jämfört med föregående export.`);
      }
    }
    const missing = rows.filter((r) => r.current == null).length;
    if (rows.length && missing / rows.length >= MISSING_VALUE_SHARE) add("warn", `${missing} av ${rows.length} rader saknar värde (${pct(missing / rows.length)}).`);
    const undated = rows.filter((r) => !r.readAt).length;
    if (rows.length && undated / rows.length >= MISSING_VALUE_SHARE) add("warn", `${undated} av ${rows.length} rader saknar avläsningsdatum.`);
    return notes;
  }

  function checkImport(exports, previous, now) {
    return exports.flatMap((e) => checkExport(e, previous, now));
  }

  return { checkExport, checkImport, MAX_AGE_DAYS, GAP_DAYS };
}));
