const test = require("node:test");
const assert = require("node:assert/strict");
const NewMeters = require("../src/new-meters.js");
const { placeOf } = require("../src/engine.js");

const LATEST = new Date(2026, 11, 8);
const key = (back) => new Date(2026, 11, 8 - back).toISOString().slice(0, 10);
const at = (back) => new Date(2026, 11, 8 - back);
function meter(id, address, values, { first = at(values.length - 1), label } = {}) {
  const series = values.map((value, i) => ({ date: at(values.length - 1 - i), value }));
  return { id, address, area: "TESTSTAD", series, latest: { ageDays: 0, date: LATEST, value: values.at(-1) }, history: { firstDate: first }, codes: {}, label };
}
// En gammal mätare vars historik börjar långt före de nya, så "första export" ligger tidigt.
const old = meter("old", "Annan väg 1", Array.from({ length: 60 }, () => 8));
const street = (levels) => levels.map((v, i) => meter(`m${i}`, `Nygatan ${i + 1}`, [v, v, v, v, v, v, v, v, v, v], { first: at(9) }));
// Första exporten = första dagen någon mätare har avläsning (som när exporterna börjar där).
const firstExportDay = (meters) => new Date(Math.min(...meters.map((m) => +m.history.firstDate))).toISOString().slice(0, 10);
const build = (meters, labels = {}) => NewMeters.build(meters, { labels, placeOf, latestExport: LATEST, firstExportDay: firstExportDay(meters) });

test("tre nya mätare på samma gata hittas automatiskt med gatans median", () => {
  const r = build([old, ...street([10, 11, 12, 10])]);
  assert.equal(r.groups.length, 1);
  const g = r.groups[0];
  assert.equal(g.source, "auto");
  assert.equal(g.n, 4);
  assert.equal(g.median, 10.5);
  assert.ok(g.series.length >= 7);
  assert.equal(r.byMeter.get("m0").outlier, false);
  assert.equal(r.byMeter.has("old"), false);
});

test("en mätare tydligt över gatans median pekas ut", () => {
  const r = build([old, ...street([10, 11, 10, 11, 40])]);
  assert.deepEqual(r.groups[0].outliers, ["m4"]);
  assert.equal(r.byMeter.get("m4").outlier, true);
  assert.equal(r.byMeter.get("m4").delta, 29);
});

test("två nya mätare räcker inte för en median", () => {
  assert.equal(build([old, ...street([10, 11])]).groups.length, 0);
});

test("utan två veckors historik går det inte att avgöra vad som är nytt", () => {
  const meters = street([10, 11, 12]);
  assert.equal(build(meters).groups.length, 0);
});

test("mätare som började långt före varandra bildar ingen automatisk grupp", () => {
  const meters = [10, 11, 12].map((v, i) => meter(`m${i}`, `Nygatan ${i + 1}`, [v, v, v, v, v, v, v, v, v, v], { first: at(9 + i * 15) }));
  assert.equal(build([old, ...meters]).groups.length, 0);
});

test("manuellt markerade går före automatiken och bara de räknas", () => {
  const meters = street([10, 10, 10, 10, 30]);
  const labels = {};
  for (const m of meters.slice(0, 3)) { labels[m.id] = { type: "new_install" }; m.label = labels[m.id]; }
  const r = build([old, ...meters], labels);
  assert.equal(r.groups.length, 1);
  assert.equal(r.groups[0].source, "manual");
  assert.equal(r.groups[0].n, 3);
  assert.equal(r.byMeter.has("m4"), false);
});

test("manuella mätare utan historik fungerar även utan automatiken", () => {
  const meters = street([10, 10, 10]);
  const labels = {};
  for (const m of meters) { labels[m.id] = { type: "new_install" }; m.label = labels[m.id]; }
  assert.equal(build(meters, labels).groups[0].source, "manual");
});

test("DRY och mätare utan färsk avläsning räknas inte med", () => {
  const meters = street([10, 10, 10]);
  meters[2].codes.dry = true;
  assert.equal(build([old, ...meters]).groups.length, 0);
});

test("beskrivningen nämner gatan, medianen och avvikelsen", () => {
  const r = build([old, ...street([10, 10, 10, 30])]);
  const text = NewMeters.describe(r.byMeter.get("m3"));
  assert.match(text, /median 10/);
  assert.match(text, /\+20/);
});

test("gamla mätare som bara är äldre än första exporten räknas inte som nya (riktiga exporter)", () => {
  // Alla mätare har avläsningar från första exportdagen; en enda gammal mätare har en mycket äldre avläsning.
  const veryOld = meter("v", "Annan väg 2", Array.from({ length: 120 }, () => 8));
  const all = street([10, 11, 12, 10]);
  const r = NewMeters.build([veryOld, ...all], { labels: {}, placeOf, latestExport: LATEST, firstExportDay: key(9) });
  assert.equal(r.groups.length, 0, "inga nya: alla började vid första exporten");
  assert.equal(NewMeters.build([...all], { labels: {}, placeOf, latestExport: LATEST }).groups.length, 0, "utan känd första export görs ingen automatik");
});
