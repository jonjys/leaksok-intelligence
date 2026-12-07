/* Importrytm för en arbetsvecka: export måndag–fredag, inte helger. Ren
   funktion utan DOM. Helgerna räknas aldrig som saknade dagar, och "sedan
   igår" blir "sedan fredag" när föregående export var fredagens. Röda dagar
   känns inte igen: en saknad export en helgdag visas som saknad vardag. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.LeakRhythm = api;
}(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const DAY = 86400000;
  const WEEKDAYS = ["söndag", "måndag", "tisdag", "onsdag", "torsdag", "fredag", "lördag"];
  const SHORT = ["sön", "mån", "tis", "ons", "tors", "fre", "lör"];
  const MONTHS = ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
  // Dagnycklar är "ÅÅÅÅ-MM-DD". Tolkas som UTC-dag så att sommartid inte flyttar dygnet.
  const num = (key) => Date.parse(`${key}T00:00:00Z`) / DAY;
  const key = (n) => new Date(n * DAY).toISOString().slice(0, 10);
  const dow = (n) => new Date(n * DAY).getUTCDay();
  const isWorkday = (n) => dow(n) >= 1 && dow(n) <= 5;

  /* "igår" om föregående export var gårdagens, annars veckodagen
     ("fredag"), annars "förra exporten". days: sorterade dagnycklar. */
  function since(days) {
    const list = [...new Set(days || [])].sort();
    if (list.length < 2) return "föregående export";
    const latest = num(list[list.length - 1]), prev = num(list[list.length - 2]), gap = latest - prev;
    if (gap <= 1) return "igår";
    if (gap <= 6) return WEEKDAYS[dow(prev)];
    return "förra exporten";
  }

  /* Vardagar utan export de senaste `within` dagarna före senaste exporten.
     Före första exporten räknas inget som saknat. */
  function missingWorkdays(days, { within = 7 } = {}) {
    const list = [...new Set(days || [])].sort();
    if (list.length < 2) return [];
    const have = new Set(list.map(num)), last = num(list[list.length - 1]), first = num(list[0]);
    const out = [];
    for (let d = Math.max(first, last - within); d < last; d++) if (isWorkday(d) && !have.has(d)) out.push(key(d));
    return out;
  }

  function label(k) { const n = num(k); const d = new Date(n * DAY); return `${SHORT[dow(n)]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`; }

  /* Kort text för importraden, tom när allt är i ordning. */
  function note(days, options) {
    const missing = missingWorkdays(days, options);
    if (!missing.length) return "";
    const shown = missing.slice(-4).map(label).join(", ");
    const more = missing.length > 4 ? ` (+${missing.length - 4} tidigare)` : "";
    return `Ingen export för ${missing.length === 1 ? "vardagen" : "vardagarna"} ${shown}${more}.`;
  }

  return { since, missingWorkdays, note, label, isWorkday: (k) => isWorkday(num(k)) };
}));
