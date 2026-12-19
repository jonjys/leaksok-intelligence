const test = require("node:test");
const assert = require("node:assert/strict");
const Engine = require("../src/engine.js");

// Plåtslagarvägen-fallet: en gammal mätare utan läcksignal mitt bland nya som stiger.
const DAY = 86400000;
function run({ oldLabel, risers = 4 }) {
  const first = new Date(2026, 10, 1, 6, 30);
  const addr = (n) => `PLÅTSLAGARVÄGEN ${n} TUMBA`;
  const numbers = [60, 62, 64, 66, 68, 70];
  const files = Array.from({ length: 24 }, (_, d) => {
    const exportDate = new Date(first.getTime() + d * DAY), readAt = new Date(exportDate); readAt.setHours(4, 0, 0, 0);
    const rows = numbers.map((n, i) => {
      const isOld = n === 64;
      const rises = !isOld && i < risers + (i > 2 ? 1 : 0) && d >= 20;
      return { id: `m${n}`, serial: `m${n}`, address: addr(n), area: "TUMBA", readAt, current: 6 + (i % 3) * 0.3 + (isOld ? 0 : 0) + (rises ? 14 : 0) };
    });
    return { name: `f${d}.csv`, exportDate, rows };
  });
  const labels = oldLabel ? { m64: { oldMeter: true } } : {};
  return Engine.analyzeAll(files, labels).meters.find((m) => m.id === "m64");
}

test("gammal mätare på gata där grannarna stiger får en egen varning", () => {
  const m = run({ oldLabel: true });
  const hit = (m.insights || []).find((i) => i.code === "old_meter_street");
  assert.ok(hit, JSON.stringify(m.insights));
  assert.match(hit.text, /Gammal mätare utan läcksignal.*av \d+ andra mätare på PLÅTSLAGARVÄGEN/);
});

test("utan markering som gammal mätare varnar den inte", () => {
  assert.ok(!(run({ oldLabel: false }).insights || []).some((i) => i.code === "old_meter_street"));
});

test("tysta grannar ger ingen varning", () => {
  assert.ok(!(run({ oldLabel: true, risers: 0 }).insights || []).some((i) => i.code === "old_meter_street"));
});
