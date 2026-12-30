/* Versioned portable backups. Merge by dates, preserve existing history and
   newer manual decisions. Directory handles and profile codes never export. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.LeakBackup = api;
}(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const object = (v) => v && typeof v === "object" && !Array.isArray(v);
  const validDate = (v) => v != null && Number.isFinite(new Date(v).getTime());
  function parse(text) {
    const data = JSON.parse(text);
    if (!object(data) || (data.format && data.format !== "leaksok-backup") || (data.version != null && data.version !== 1)) throw new Error("Filen är inte en stödd LeakSök-säkerhetskopia.");
    if (!object(data.labels) || !Array.isArray(data.tripList) || (data.files != null && !Array.isArray(data.files))) throw new Error("Säkerhetskopian saknar giltiga beslut eller arbetslista.");
    for (const [id, label] of Object.entries(data.labels)) if (!id || !object(label)) throw new Error("Ett beslut i säkerhetskopian är ogiltigt.");
    for (const entry of data.tripList) if (!object(entry) || typeof entry.id !== "string" || !entry.id) throw new Error("Arbetslistan i säkerhetskopian är ogiltig.");
    for (const file of data.files || []) {
      if (!object(file) || typeof file.name !== "string" || !validDate(file.exportDate) || !Array.isArray(file.rows)) throw new Error("En export i säkerhetskopian är ogiltig.");
      for (const row of file.rows) {
        if (!object(row) || typeof row.id !== "string" || !row.id || (row.readAt != null && !validDate(row.readAt)) || (row.current != null && (typeof row.current !== "number" || !Number.isFinite(row.current) || row.current < 0))) throw new Error("Säkerhetskopian innehåller en ogiltig mätarrad.");
      }
    }
    return { files: data.files || [], labels: data.labels, tripList: data.tripList };
  }
  const time = (value) => (value instanceof Date ? value.getTime() : Date.parse(value || "")) || 0;
  const visitKey = (v) => `${v.date}|${v.outcome}|${v.at || ""}`;
  function mergeVisits(a, b) {
    const seen = new Map();
    for (const v of [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]) if (v && typeof v === "object" && v.date && v.outcome) seen.set(visitKey(v), v);
    return [...seen.values()].sort((x, y) => String(x.date).localeCompare(String(y.date)) || String(x.at || "").localeCompare(String(y.at || "")));
  }
  function mergeLabel(current, incoming) {
    if (!current) return incoming;
    const result = { ...(time(incoming.at) >= time(current.at) ? incoming : current) };
    for (const [dateKey, fields] of [["commentAt", ["comment", "commentAt"]], ["visibilityUpdatedAt", ["hidden", "visibilityUpdatedAt", "hiddenUntil", "hiddenUntilChange"]]]) {
      const winner = time(incoming[dateKey] || incoming.at) >= time(current[dateKey] || current.at) ? incoming : current;
      // The chosen decision may not carry the most recently edited comment
      // or visibility. Compare these edits separately rather than discarding them.
      if (fields.some(key => Object.hasOwn(winner, key))) for (const key of fields) result[key] = winner[key];
    }
    // Besöksutfall (src/visits.js) från båda sidor behålls, utan dubbletter.
    const visits = mergeVisits(current.visits, incoming.visits);
    if (visits.length) result.visits = visits; else delete result.visits;
    return result;
  }
  // Samma export känns igen som vid import: exportdatum, antal rader och
  // avläsningarnas avtryck. LeakComparison laddas efter den här filen i
  // webbläsaren och hämtas därför först vid anropet.
  const comparison = () => globalThis.LeakComparison || (typeof require === "function" ? require("./comparison.js") : null);
  const readings = (rows) => rows.map((row) => ({ id: row.id, readAt: row.readAt == null ? null : new Date(row.readAt), current: row.current }));
  function merge(current, incoming) {
    const files = [...current.files], fingerprints = new Map();
    const sameShape = (a, b) => time(a.exportDate) === time(b.exportDate) && a.rows.length === b.rows.length;
    const fingerprint = (file) => {
      if (!fingerprints.has(file)) fingerprints.set(file, comparison().fingerprint(readings(file.rows)));
      return fingerprints.get(file);
    };
    for (const file of incoming.files) {
      const index = files.findIndex((existing) => sameShape(existing, file) && fingerprint(existing) === fingerprint(file));
      if (index < 0) { files.push(file); continue; }
      // En export som kompletterats efter säkerhetskopian har högre revision.
      // Den nyare kopian behålls; en äldre läggs aldrig till bredvid.
      if ((file.revision || 0) > (files[index].revision || 0)) files[index] = file;
    }
    files.sort((a, b) => time(a.exportDate) - time(b.exportDate) || String(a.name).localeCompare(String(b.name)));
    const labels = { ...current.labels };
    for (const [id, label] of Object.entries(incoming.labels)) {
      Object.defineProperty(labels, id, { value: mergeLabel(Object.hasOwn(labels, id) ? labels[id] : null, label), enumerable: true, configurable: true, writable: true });
    }
    const tripList = [...current.tripList], ids = new Set(tripList.map(e => e.id));
    for (const entry of incoming.tripList) if (!ids.has(entry.id)) { tripList.push(entry); ids.add(entry.id); }
    return { files, labels, tripList };
  }
  function stringify(snapshot) {
    return JSON.stringify({ format: "leaksok-backup", version: 1, exportedAt: new Date().toISOString(), files: snapshot.files, labels: snapshot.labels, tripList: snapshot.tripList });
  }
  return { parse, merge, stringify };
}));
