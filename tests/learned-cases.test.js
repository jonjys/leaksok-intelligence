const test = require("node:test");
const assert = require("node:assert/strict");
const Learned = require("../src/learned-cases.js");

const DAY = 86400000;
const base = new Date(2026, 11, 10, 12);
const at = (back) => new Date(base.getTime() - back * DAY);
const key = (back) => at(back).toISOString().slice(0, 10);
// back = dagar före 2026-12-10. Serie: vanlig nivå 8, läcka (nivå 8+lift) fram till provstängningen, sedan tillbaka.
function meter(id, { lift = 20, stopBack = 1, afterLevel = 8, days = 90, upFinding, category = "normal", ageDays = 0 } = {}) {
  const series = [];
  for (let back = days - 1; back >= 0; back--) {
    let v = 8 + [0, 0.4, -0.3, 0.2, -0.4, 0.3, 0][back % 7];
    if (back > stopBack && back <= stopBack + 25) v += lift;
    if (back < stopBack) v = afterLevel + [0, 0.4, -0.3][back % 3];
    series.push({ date: at(back), value: v });
  }
  return { id, address: `TESTVÄGEN ${id}`, series, category, upFinding, latest: { ageDays, date: at(0) } };
}

test("provstängning: nivå före och efter, hur mycket läckan låg över vanlig nivå", () => {
  const m = meter("a");
  const s = Learned.signatureOf(m, { type: "leak", confirmedDate: key(26), lineType: "SV", shutoffDate: key(1), shutoffResult: "dropped", meterKind: "old_detector" });
  assert.equal(s.lineType, "SV");
  assert.ok(s.before > 25 && s.before < 30, JSON.stringify(s));
  assert.ok(s.after < 10);
  assert.ok(s.elevated >= 18 && s.elevated <= 21);
  assert.ok(s.dropPct >= 60);
  assert.equal(s.testConfirmed, true);
  assert.equal(s.waiting, false);
  assert.match(Learned.describe(s), /Servisläcka \(SV\).*gammal mätare med läcksökarfunktion.*bekräftade/);
});

test("provstängd i dag: väntar på avläsning efter, ingen påhittad nivå efter", () => {
  const m = meter("b", { stopBack: 0 });
  const s = Learned.signatureOf(m, { type: "leak", confirmedDate: key(26), shutoffDate: key(0) });
  assert.equal(s.after, null);
  assert.equal(s.waiting, true);
  assert.equal(s.testConfirmed, false);
});

test("kurvan kan bekräfta provstängningen även om du inte fyllt i resultatet", () => {
  const s = Learned.signatureOf(meter("c"), { type: "leak", confirmedDate: key(26), shutoffDate: key(1) });
  assert.equal(s.testConfirmed, true);
});

test("oförändrat efter provstängning är inte bekräftad", () => {
  const s = Learned.signatureOf(meter("d", { afterLevel: 28 }), { type: "leak", confirmedDate: key(26), shutoffDate: key(1), shutoffResult: "unchanged" });
  assert.equal(s.testConfirmed, false);
});

test("en annan mätare med lika stor ökning märks, men bara med minst två fall", () => {
  const cases = ["a", "b", "c"].slice(0, 2).map((id) => meter(id));
  const labels = Object.fromEntries(cases.map((m) => [m.id, { type: "leak", confirmedDate: key(26), shutoffDate: key(1), shutoffResult: "dropped" }]));
  const rising = meter("x", { lift: 0, upFinding: { delta: 17 }, category: "suspect_auto" });
  const small = meter("y", { lift: 0, upFinding: { delta: 2 }, category: "suspect_auto" });
  const huge = meter("z", { lift: 0, upFinding: { delta: 90 }, category: "suspect_auto" });
  const r = Learned.build([...cases, rising, small, huge], labels);
  assert.equal(r.cases.length, 2);
  assert.ok(r.similar.has("x"));
  assert.equal(r.similar.has("y"), false);
  assert.equal(r.similar.has("z"), false);
  assert.equal(r.similar.has("a"), false, "registrerade fall märks inte som lika sig själva");
  const one = Learned.build([cases[0], rising], { a: labels.a });
  assert.equal(one.similar.size, 0, "ett fall räcker inte");
  assert.equal(r.summary.confirmed, 2);
});

test("mätare med egen läckmarkering eller gammal avläsning märks inte", () => {
  const cases = ["a", "b"].map((id) => meter(id));
  const labels = Object.fromEntries(cases.map((m) => [m.id, { type: "leak", confirmedDate: key(26), shutoffDate: key(1) }]));
  const own = meter("o", { lift: 0, upFinding: { delta: 17 }, category: "suspect_auto" });
  labels.o = { type: "ignored" };
  const old = meter("p", { lift: 0, upFinding: { delta: 17 }, category: "suspect_auto", ageDays: 4 });
  const r = Learned.build([...cases, own, old], labels);
  assert.equal(r.similar.size, 0);
});
