const test = require("node:test");
const assert = require("node:assert/strict");
const Engine = require("../src/engine.js");
const Insights = require("../src/insights.js");

// Påhittade mätare och adresser. En export per dag fram till 2026-12-01.
const DAY = 86400000;
function files(meters, days, end = "2026-12-01") {
  const last = new Date(`${end}T06:30:00`);
  const out = [];
  for (let d = 0; d < days; d++) {
    const exportDate = new Date(last.getTime() - (days - 1 - d) * DAY);
    const readAt = new Date(exportDate); readAt.setHours(4, 0, 0, 0);
    const rows = [];
    for (const m of meters) {
      const v = m.value(d, days);
      if (v == null) continue;
      rows.push({ id: m.id, serial: m.id, address: m.address, area: m.area || "TUMBA", readAt, current: v,
        infoCode: m.info?.(d, days) || "", activeEvents: m.events?.(d, days) || "", interestRank: m.rank?.(d, days) ?? undefined });
    }
    out.push({ name: `Filtrerade mätare ${d}.csv`, exportDate, rows });
  }
  return out;
}
const wobble = (d) => [0, 0.4, -0.3, 0.2, -0.4, 0.3, 0][d % 7];
function run(meters, days, labels = {}) {
  const result = Engine.analyzeAll(files(meters, days), labels);
  const byId = new Map(result.meters.map((m) => [m.id, m]));
  const codes = (id) => (byId.get(id)?.insights || []).map((i) => i.code);
  return { result, byId, codes, text: (id, code) => byId.get(id).insights.find((i) => i.code === code)?.text || "" };
}
const quiet = (id, address, level = 8) => ({ id, address, value: (d) => level + wobble(d) });

test("smygande ökning över månader hittas, ett enskilt språng gör det inte", () => {
  const r = run([
    { id: "c1", address: "SMYGVÄGEN 1 TUMBA 14730", value: (d, n) => 8 + 9 * (d / (n - 1)) + wobble(d) },
    { id: "c2", address: "SPRÅNGVÄGEN 1 TUMBA 14730", value: (d, n) => (d < n - 60 ? 8 : 17) + wobble(d) },
    quiet("c3", "LUGNAVÄGEN 1 TUMBA 14730"),
  ], 220);
  assert.ok(r.codes("c1").includes("creeping"), JSON.stringify(r.byId.get("c1").insights));
  assert.match(r.text("c1", "creeping"), /Smygande ökning: ca (8|9) → 1[67] på 7 månader/);
  assert.ok(!r.codes("c2").includes("creeping"), "Ett språng är en nivåändring");
  assert.deepEqual(r.codes("c3"), []);
});

test("förhöjd igen: en tidigare period som gick tillbaka och en ny nu", () => {
  const r = run([
    { id: "r1", address: "ÅTERVÄGEN 2 TUMBA 14730", value: (d, n) => { const age = n - 1 - d; return (age >= 70 && age < 78) || age < 6 ? 24 + wobble(d) : 8 + wobble(d); } },
    { id: "r2", address: "ÅTERVÄGEN 4 TUMBA 14730", value: (d, n) => { const age = n - 1 - d; return [100, 60, 20].some((s) => age >= s && age < s + 7) ? 24 + wobble(d) : 8 + wobble(d); } },
    quiet("r3", "ÅTERVÄGEN 9 TUMBA 14730"),
  ], 130);
  assert.ok(r.codes("r1").includes("recurring"));
  assert.match(r.text("r1", "recurring"), /Andra gången på 4 månader.*Nu förhöjd igen/);
  assert.ok(r.codes("r2").includes("recurring"));
  assert.match(r.text("r2", "recurring"), /Kommer och går: 3 förhöjda perioder/);
  assert.ok(!r.codes("r3").includes("recurring"));
});

test("sedan igår: växer, föll tillbaka (lagad?), slutat skicka, ny LEAK, ny Kamstrup-rang och ljudhändelse", () => {
  const r = run([
    { id: "g1", address: "VÄXVÄGEN 1 TUMBA 14730", value: (d, n) => { const age = n - 1 - d; return age === 0 ? 46 : age < 20 ? 30 + wobble(d) : 8 + wobble(d); } },
    { id: "q1", address: "TYSTVÄGEN 1 TUMBA 14730", value: (d, n) => { const age = n - 1 - d; return age < 3 ? 8 + wobble(d) : age < 30 ? 40 + wobble(d) : 8 + wobble(d); } },
    { id: "s1", address: "TAPPVÄGEN 1 TUMBA 14730", value: (d, n) => (n - 1 - d < 4 ? null : 60 + wobble(d)) },
    { id: "l1", address: "KUNDVÄGEN 1 TUMBA 14730", value: (d) => 8 + wobble(d), info: (d, n) => (d === n - 1 ? "LEAK" : "") },
    { id: "k1", address: "RANGVÄGEN 1 TUMBA 14730", value: (d) => 60 + wobble(d), rank: (d, n) => (d === n - 1 ? 2 : undefined) },
    { id: "a1", address: "LJUDVÄGEN 1 TUMBA 14730", value: (d) => 12 + wobble(d), events: (d, n) => (d === n - 1 ? "Läckage" : "") },
  ], 60, { q1: { type: "leak", confirmedDate: "2026-11-05", at: "2026-11-05T10:00:00" } });
  assert.ok(r.codes("g1").includes("growing"), JSON.stringify(r.byId.get("g1").insights));
  assert.ok(!r.codes("g1").includes("new_signal"), "Ett nytt hopp på en förhöjd nivå är växande, inte ny signal");
  assert.match(r.text("g1", "growing"), /Växer: 3\d(,\d)? → 46/);
  assert.ok(r.codes("q1").includes("quieted"));
  assert.match(r.text("q1", "quieted"), /40 → 8.*Lagad eller avstängd\?/);
  assert.equal(r.byId.get("q1").insights.find((i) => i.code === "quieted").tag, "Lagad?");
  assert.ok(r.codes("s1").includes("stopped"));
  assert.match(r.text("s1", "stopped"), /förhöjd – kontrollera kontakt eller batteri/);
  assert.ok(r.codes("l1").includes("new_leak_code"));
  assert.ok(r.codes("k1").includes("new_kamstrup"));
  assert.ok(r.codes("k1").includes("kamstrup_only"), "Kamstrup föreslår men nivån har inte ändrats");
  assert.ok(r.codes("a1").includes("new_acoustic"));
  const c = r.result.insights.counts;
  assert.equal(c.growing, 1); assert.equal(c.quieted, 1); assert.equal(c.stopped, 1); assert.equal(c.stoppedImportant, 1);
  assert.equal(c.newLeakCodes, 1); assert.equal(c.newKamstrup, 1); assert.equal(c.newAcoustic, 1);
  assert.match(r.result.insights.headline, /1 växer · 1 föll tillbaka · 1 viktiga slutade skicka/);
  assert.deepEqual(r.result.insights.groups.kamstrup.sort(), ["a1", "k1"]);
});

test("mätarbyte: en mätare slutar och en ny börjar på samma adress", () => {
  const r = run([
    { id: "old", address: "BYTESVÄGEN 3 TUMBA 14730", value: (d, n) => (n - 1 - d >= 20 ? 9 + wobble(d) : null) },
    { id: "new", address: "BYTESVÄGEN 3 TUMBA 14730", value: (d, n) => (n - 1 - d <= 18 ? 30 + wobble(d) : null) },
    quiet("n1", "BYTESVÄGEN 5 TUMBA 14730"),
  ], 60);
  assert.ok(r.codes("new").includes("meter_swap"));
  assert.match(r.text("new", "meter_swap"), /Troligen mätarbyte/);
  assert.ok(r.codes("old").includes("meter_replaced"));
  assert.equal(r.result.insights.swaps.length, 1);
});

test("tillfälligt ljud på hela gatan samma dag är troligen inte läcka", () => {
  const street = [1, 3, 5, 7].map((n) => ({ id: `b${n}`, address: `GRÄVGATAN ${n} TUMBA 14730`, value: (d, len) => (len - 1 - d === 5 ? 30 : 8 + wobble(d)) }));
  const r = run([...street, { id: "o1", address: "ANDRAGATAN 1 TUMBA 14730", value: (d, len) => (len - 1 - d === 5 ? 30 : 8 + wobble(d)) }], 40);
  for (const n of [1, 3, 5, 7]) assert.ok(r.codes(`b${n}`).includes("street_burst"), `b${n}`);
  assert.match(r.text("b1", "street_burst"), /4 adresser på GRÄVGATAN.*inte läcka/);
  assert.ok(!r.codes("o1").includes("street_burst"), "En ensam topp på en annan gata räknas inte");
});

test("säsong: samma höga nivå samma tid i fjol", () => {
  const winter = (date) => [10, 11, 0, 1].includes(date.getMonth());
  const last = new Date("2026-12-01T06:30:00");
  const r = run([{ id: "w1", address: "VINTERVÄGEN 1 TUMBA 14730", value: (d, n) => { const at = new Date(last.getTime() - (n - 1 - d) * DAY); return (winter(at) ? 30 : 8) + wobble(d); } }], 420);
  assert.ok(r.codes("w1").includes("season"), JSON.stringify(r.byId.get("w1").insights));
  assert.match(r.text("w1", "season"), /Samma tid i fjol låg nivån redan på ca 30/);
});

test("skala: stor procent från låg nivå sägs rakt ut", () => {
  const r = run([{ id: "s5", address: "SMÅVÄGEN 1 TUMBA 14730", value: (d, n) => (n - 1 - d < 10 ? 9 : 5) + wobble(d) / 4 }], 60);
  const m = r.byId.get("s5");
  assert.equal(m.category, "suspect_auto");
  assert.ok(r.codes("s5").includes("scale_small"), JSON.stringify(m.insights));
  assert.match(r.text("s5", "scale_small"), /\+81 % låter mycket men är bara \+4 i nivå från en låg nivå \(5\)/);
});

test("insikter är rena data: samma resultat två gånger och inga kategorier ändras", () => {
  const meters = [{ id: "c1", address: "SMYGVÄGEN 1 TUMBA 14730", value: (d, n) => 8 + 9 * (d / (n - 1)) + wobble(d) }, quiet("c3", "LUGNAVÄGEN 1 TUMBA 14730")];
  const a = Engine.analyzeAll(files(meters, 220), {}), b = Engine.analyzeAll(files(meters, 220), {});
  assert.deepEqual(a.meters.map((m) => [m.id, m.category, m.priority, m.insights.map((i) => i.code)]), b.meters.map((m) => [m.id, m.category, m.priority, m.insights.map((i) => i.code)]));
  const before = a.meters.map((m) => [m.id, m.category, m.priority]);
  Insights.build(a.meters, { latestExport: a.latestExport, placeOf: Engine.placeOf });
  assert.deepEqual(a.meters.map((m) => [m.id, m.category, m.priority]), before);
});
