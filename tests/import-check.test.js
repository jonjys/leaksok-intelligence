const test = require("node:test");
const assert = require("node:assert/strict");
const Check = require("../src/import-check.js");

const row = (id, extra = {}) => ({ id, current: 5, readAt: new Date(2026, 10, 20), ...extra });
const file = (name, date, rows, source = "filnamn") => ({ name, exportDate: date, exportDateSource: source, rows });
const ids = (n, from = 0) => Array.from({ length: n }, (_, i) => row(`m${from + i}`));
const now = new Date(2026, 10, 24, 8);

test("en normal export dagen efter föregående ger inga noteringar", () => {
  const prev = [file("a.xlsx", new Date(2026, 10, 23), ids(100))];
  assert.deepEqual(Check.checkExport(file("b.xlsx", new Date(2026, 10, 24), ids(100)), prev, now), []);
});

test("gammal export, lucka och framtida datum noteras", () => {
  const prev = [file("a.xlsx", new Date(2026, 10, 16), ids(10))];
  const text = Check.checkExport(file("b.xlsx", new Date(2026, 10, 20), ids(10)), prev, now).map((n) => n.text).join("\n");
  assert.match(text, /4 dagar gammal/);
  assert.match(text, /4 dagar sedan föregående export/);
  const future = Check.checkExport(file("c.xlsx", new Date(2026, 10, 30), ids(10)), [], now);
  assert.equal(future[0].level, "warn");
  assert.match(future[0].text, /framtiden/);
});

test("många saknade mätare varnar för delexport, några nya är bara info", () => {
  const prev = [file("a.xlsx", new Date(2026, 10, 23), ids(100))];
  const notes = Check.checkExport(file("b.xlsx", new Date(2026, 10, 24), [...ids(80), ...ids(3, 500)]), prev, now);
  assert.ok(notes.some((n) => n.level === "warn" && /20 av 100/.test(n.text)));
  assert.ok(notes.some((n) => n.level === "info" && /3 nya mätare/.test(n.text)));
});

test("rader utan värde eller datum och datum från ändringstid noteras", () => {
  const rows = [...ids(6), ...Array.from({ length: 4 }, (_, i) => row(`x${i}`, { current: null, readAt: null }))];
  const notes = Check.checkExport(file("b.xlsx", new Date(2026, 10, 24), rows, "filens ändringstid"), [], now);
  const text = notes.map((n) => n.text).join("\n");
  assert.match(text, /4 av 10 rader saknar värde/);
  assert.match(text, /4 av 10 rader saknar avläsningsdatum/);
  assert.match(text, /filens ändringstid/);
});

test("checkImport samlar noteringar för flera filer och ändrar inget", () => {
  const files = [file("a.xlsx", new Date(2026, 10, 10), ids(5)), file("b.xlsx", new Date(2026, 10, 11), ids(5))];
  const snapshot = JSON.stringify(files);
  assert.equal(Check.checkImport(files, [], now).length, 2);
  assert.equal(JSON.stringify(files), snapshot);
});

test("Excel-fliken Läget summerar de exporterade raderna och känns igen som egen fil", () => {
  const FieldExport = require("../src/field-export.js");
  const Parse = require("../src/parse.js");
  const rows = [
    { status: "Åk ut", done: "Klar", comment: "x", ageDays: 1, lastExport: new Date(2026, 10, 24) },
    { status: "Åk ut", done: "Ej utförd", comment: "", ageDays: 9, lastExport: new Date(2026, 10, 24) },
    { status: "Normal", done: "Ej utförd", comment: "", ageDays: 2, lastExport: new Date(2026, 10, 23) },
  ];
  const out = Object.fromEntries(FieldExport.situationRows(rows, new Date(2026, 10, 25)).map((r) => [r.term, r.text]));
  assert.equal(out["Mätare i listan"], "3");
  assert.equal(out["Utförda (Klar)"], "1 av 3");
  assert.equal(out["Utan färsk avläsning (7 dagar eller mer)"], "1");
  assert.equal(out["Status: Åk ut"], "2");
  assert.equal(Parse.isOwnWorkbook(["Läget"]), true);
});
