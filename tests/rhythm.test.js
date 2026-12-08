const test = require("node:test");
const assert = require("node:assert/strict");
const Rhythm = require("../src/rhythm.js");

// 2026-05-11 är en måndag.
test("sedan igår blir sedan fredag över helgen", () => {
  assert.equal(Rhythm.since(["2026-05-07", "2026-05-08", "2026-05-11"]), "fredag");
  assert.equal(Rhythm.since(["2026-05-11", "2026-05-12"]), "igår");
  assert.equal(Rhythm.since(["2026-05-07", "2026-05-11"]), "torsdag");
  assert.equal(Rhythm.since(["2026-05-01", "2026-05-12"]), "förra exporten");
  assert.equal(Rhythm.since(["2026-05-12"]), "föregående export");
});

test("helgen räknas aldrig som saknad export", () => {
  const week = ["2026-05-04", "2026-05-05", "2026-05-06", "2026-05-07", "2026-05-08", "2026-05-11", "2026-05-12"];
  assert.deepEqual(Rhythm.missingWorkdays(week), []);
  assert.equal(Rhythm.note(week), "");
});

test("en saknad vardag nämns, med veckodag och datum", () => {
  const days = ["2026-05-04", "2026-05-05", "2026-05-07", "2026-05-08", "2026-05-11"];
  assert.deepEqual(Rhythm.missingWorkdays(days), ["2026-05-06"]);
  assert.equal(Rhythm.note(days), "Ingen export för vardagen ons 6 maj.");
});

test("inget räknas som saknat före första exporten eller längre bak än fönstret", () => {
  assert.deepEqual(Rhythm.missingWorkdays(["2026-05-11", "2026-05-12"]), []);
  assert.deepEqual(Rhythm.missingWorkdays(["2026-04-01", "2026-05-12"], { within: 2 }), ["2026-05-11"]);
  assert.match(Rhythm.note(["2026-04-01", "2026-05-12"]), /vardagarna/);
  const many = Rhythm.note(["2026-05-04", "2026-05-15"]);
  assert.match(many, /\(\+\d+ tidigare\)/);
  assert.ok((many.match(/\d+ maj/g) || []).length === 4, many);
});
