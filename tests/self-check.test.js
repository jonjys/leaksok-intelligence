const test = require("node:test");
const assert = require("node:assert/strict");
const Engine = require("../src/engine.js");
const SelfCheck = require("../src/self-check.js");

// Påhittade mätare. En export per dag, 120 dagar, sista 2026-12-01.
const DAY = 86400000, DAYS = 120;
const wobble = (d) => [0, 0.4, -0.3, 0.2, -0.4, 0.3, 0][d % 7];
const dateOf = (d) => new Date(new Date("2026-12-01T06:30:00").getTime() - (DAYS - 1 - d) * DAY);
const key = (d) => { const x = dateOf(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };
const meters = [
  { id: "rise", address: "STIGVÄGEN 1 TUMBA 14730", value: (d) => (d < 60 ? 8 : 8 + (d - 60) * 1.2) + wobble(d), first: 0 },
  { id: "flat", address: "PLATTVÄGEN 1 TUMBA 14730", value: (d) => 8 + wobble(d), first: 0 },
  { id: "late", address: "SENVÄGEN 1 TUMBA 14730", value: (d) => 8 + wobble(d), first: 116 },
];
const files = Array.from({ length: DAYS }, (_, d) => {
  const exportDate = dateOf(d), readAt = new Date(exportDate); readAt.setHours(4, 0, 0, 0);
  return { name: `Filtrerade mätare ${d}.csv`, exportDate, rows: meters.filter((m) => d >= m.first).map((m) => ({ id: m.id, serial: m.id, address: m.address, area: "TUMBA", readAt, current: m.value(d), interestRank: 1, infoCode: "", activeEvents: "Läckage" })) };
});

test("registrerade läckor spelas upp: sedd, missad och inte prövbar", () => {
  const labels = {
    rise: { type: "leak", confirmedDate: key(100), address: "STIGVÄGEN 1" },
    flat: { type: "repaired", confirmedDate: key(100), repairedDate: key(110), address: "PLATTVÄGEN 1" },
    late: { type: "leak", confirmedDate: key(118), address: "SENVÄGEN 1" },
  };
  const r = SelfCheck.run(files, labels, Engine);
  const by = Object.fromEntries(r.cases.map((c) => [c.id, c]));
  assert.equal(by.rise.status, "seen", JSON.stringify(by.rise));
  assert.ok(by.rise.firstSeen.leadDays >= 3, "flaggad i god tid");
  assert.equal(by.flat.status, "missed");
  assert.equal(by.late.status, "skipped");
  assert.equal(r.tested, 2);
  assert.equal(r.seen, 1);
  assert.equal(r.share, 50);
  assert.equal(r.enough, false, "färre än tre prövade fall");
});

test("Kamstrups rang och koder påverkar inte uppspelningen", () => {
  const labels = { flat: { type: "leak", confirmedDate: key(100) } };
  const r = SelfCheck.run(files, labels, Engine);
  assert.equal(r.cases[0].status, "missed", "rang 1 och Läckage i filerna ska inte ge träff");
});

test("tidigare fall på samma mätare räknas också", () => {
  const labels = { rise: { type: "repaired", confirmedDate: key(100), leakCases: [{ confirmedDate: key(90) }] } };
  assert.equal(SelfCheck.casesOf(labels).length, 2);
});

test("inga registrerade läckor ger tomt resultat", () => {
  const r = SelfCheck.run(files, {}, Engine);
  assert.equal(r.tested, 0);
  assert.equal(r.share, null);
});
