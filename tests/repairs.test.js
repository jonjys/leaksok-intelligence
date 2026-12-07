const test = require("node:test");
const assert = require("node:assert/strict");
const Repairs = require("../src/repairs.js");

const start = new Date(2026, 0, 1, 12);
const at = (i) => new Date(start.getTime() + i * 86400000);
// Deterministic small wobble so the curve is not perfectly flat.
const wob = (i) => ((i * 7) % 5) * 0.2 - 0.4;
const series = (plan) => { const out = []; let i = 0; for (const [n, level] of plan) for (let k = 0; k < n; k++, i++) out.push({ date: at(i), value: Math.max(0, level + wob(i)) }); return out; };

test("en förhöjd nivå som hållit i veckor och faller tillbaka är en trolig lagning", () => {
  const events = Repairs.detect(series([[20, 8], [21, 30], [15, 9]]));
  assert.equal(events.length, 1);
  const e = events[0];
  assert.equal(e.plateauDays, 21);
  assert.ok(e.lift > 18 && e.recovery >= 0.9);
  assert.equal(e.abrupt, true);
  assert.equal(e.confidence, "hög");
  assert.equal(e.dropDay, "2026-02-11");
});

test("tillfällig topp, bestående ökning och platt kurva ger ingen lagning", () => {
  assert.equal(Repairs.detect(series([[20, 8], [3, 30], [20, 8]])).length, 0, "tre dagar är en tillfällig topp");
  assert.equal(Repairs.detect(series([[20, 8], [40, 30]])).length, 0, "ökningen har inte gått tillbaka");
  assert.equal(Repairs.detect(series([[60, 8]])).length, 0);
  assert.equal(Repairs.detect(series([[20, 8], [21, 30], [15, 25]])).length, 0, "fallet återställer inte nivån");
});

test("nivån efter fallet måste vara belagd av flera avläsningar", () => {
  assert.equal(Repairs.detect(series([[20, 8], [21, 30], [2, 9]])).length, 0);
});

function fleet(n, dropDay, streets = 1) {
  return Array.from({ length: n }, (_, k) => ({
    id: `m${k}`, address: `Gata${k % streets} ${k + 1}`, area: "X", series: series([[20, 8], [dropDay - 20, 30], [20, 9]]),
    latest: { date: at(dropDay + 19) },
  }));
}
const placeOf = (address) => { const [street, number] = address.split(" "); return { streetKey: street, number: Number(number), building: address }; };

test("samtidiga fall på samma gata är en gemensam lagning", () => {
  const r = Repairs.build(fleet(3, 41), { placeOf, latestExport: at(60) });
  assert.equal(r.clusters.length, 1);
  assert.equal(r.clusters[0].kind, "common");
  assert.equal(r.byMeter.get("m0").events[0].common.meters, 3);
});

test("samtidiga fall på många gator är driftändring och inte lagning", () => {
  const r = Repairs.build(fleet(8, 41, 8), { placeOf, latestExport: at(60) });
  assert.equal(r.clusters[0].kind, "system");
  assert.equal(r.byMeter.get("m0").events[0].likelySystem, true);
  assert.equal(r.byMeter.get("m0").last, null);
  assert.deepEqual(r.recent, []);
});

test("nylig lagning, ny ökning efter lagning och registrerad lagning", () => {
  const m = { id: "a", address: "Gata 1", area: "X", series: series([[20, 8], [21, 30], [10, 9], [5, 22]]), latest: { date: at(55) } };
  const labels = { a: { type: "repaired", repairedDate: "2026-02-10", confirmedDate: "2026-01-25" } };
  const r = Repairs.build([m], { labels, placeOf, latestExport: at(55) });
  const v = r.byMeter.get("a");
  assert.equal(v.events.length, 1);
  assert.ok(v.reopened && v.reopened.level >= 21, "nivån har stigit igen efter lagningen");
  assert.equal(r.validation.registered, 1);
  assert.equal(r.validation.matched, 1);
  assert.equal(r.validation.share, 100);
  assert.equal(r.profile.medianDaysConfirmedToRepaired, 16);
});

test("lagning som registrerats men inte syns i kurvan räknas som miss", () => {
  const m = { id: "a", address: "Gata 1", area: "X", series: series([[60, 8]]), latest: { date: at(59) } };
  const r = Repairs.build([m], { labels: { a: { repairedDate: "2026-02-10" } }, placeOf, latestExport: at(59) });
  assert.equal(r.validation.registered, 1);
  assert.equal(r.validation.matched, 0);
});

test("kravet på förhöjningens längd anpassas först efter fem träffar och stannar inom gränserna", () => {
  // Sju mätare med lagning efter 8 dagar: anpassningen sänker kravet men aldrig under 5.
  const meters = Array.from({ length: 7 }, (_, k) => ({ id: `s${k}`, address: `G${k} 1`, area: "X", series: series([[20, 8], [8, 30], [12, 9]]), latest: { date: at(39) } }));
  const labels = Object.fromEntries(meters.map((m) => [m.id, { repairedDate: "2026-01-29" }]));
  const few = Repairs.build(meters.slice(0, 3), { labels, placeOf, latestExport: at(39) });
  assert.equal(few.learned.adapted, false);
  const many = Repairs.build(meters, { labels, placeOf, latestExport: at(39) });
  assert.equal(many.validation.matched, 7);
  assert.ok(many.learned.minPlateauDays >= 5 && many.learned.minPlateauDays <= 10);
});

test("motorn fäster fynden på mätaren, i Smart koll och i resultatet", () => {
  const Engine = require("../src/engine.js");
  const DAY = 86400000, days = 70, last = new Date("2026-12-01T06:30:00");
  const value = (d) => (d < 20 ? 8 : d < 55 ? 30 : 9) + [0, 0.4, -0.3, 0.2, -0.4, 0.3, 0][d % 7];
  const files = Array.from({ length: days }, (_, d) => {
    const exportDate = new Date(last.getTime() - (days - 1 - d) * DAY), readAt = new Date(exportDate); readAt.setHours(4, 0, 0, 0);
    return { name: `Filtrerade mätare ${d}.csv`, exportDate, rows: [{ id: "A1", serial: "A1", address: "Provgatan 3", area: "TUMBA", readAt, current: value(d) }] };
  });
  const result = Engine.analyzeAll(files, {});
  const m = result.meters.find((x) => x.id === "A1");
  assert.equal(m.repairs.events.length, 1);
  assert.ok(result.repairs.byMeter.get("A1").last);
  assert.ok(m.insights.some((i) => i.code === "repaired_curve" || i.code === "repair_reopened"));
  assert.match(m.observations.join("\n"), /Trolig lagning|Ny ökning efter lagning/);
});
