const test = require("node:test");
const assert = require("node:assert/strict");
const Engine = require("../src/engine.js");
const Xlsx = require("../src/xlsx-writer.js");
const FieldExport = require("../src/field-export.js");
const { unzip, cells } = require("./xlsx-inspect.cjs");

const DAY = 86400000;
function meters() {
  const files = [];
  const first = new Date("2026-09-01T06:30:00");
  for (let d = 0; d < 21; d++) {
    const exportDate = new Date(first.getTime() + d * DAY);
    const readAt = new Date(exportDate); readAt.setHours(4, 0, 0, 0);
    files.push({ name: `x ${d}.csv`, exportDate, rows: [
      { id: "00012345", serial: "00012345", address: "LÅGNIVÅVÄGEN 1 TUMBA 14730", area: "TUMBA", readAt, current: d === 20 ? 10 : 5, average: 5.2, max: 10 },
      { id: "2", serial: "2", address: "=HYPERLINK(\"http://x\")", area: "TUMBA", readAt, current: 7, average: 7, max: 8 },
      { id: "3", serial: "3", address: "HÖGVÄGEN 3 TUMBA 14730", area: "TUMBA", readAt, current: d < 15 ? 10 : 30, average: 12, max: 30 },
    ] });
  }
  return Engine.analyzeAll(files, {}).meters;
}

test("arbetsboken har rätt blad, tabeller, frysning, validering och utskrift", async () => {
  const chosen = meters();
  const labels = { "00012345": { comment: "=SUM(A1) kolla ventil" } };
  const bytes = await Xlsx.write(FieldExport.buildWorkbook(chosen, { labels, exportedAt: new Date("2026-09-21T07:00:00") }));
  const parts = unzip(bytes);
  assert.match(parts["xl/workbook.xml"], /<sheet name="Läget" sheetId="1"/);
  assert.match(parts["xl/workbook.xml"], /<sheet name="Arbetslista" sheetId="2"/);
  assert.match(parts["xl/workbook.xml"], /<sheet name="Analysunderlag" sheetId="3"/);
  assert.match(parts["xl/workbook.xml"], /_xlnm.Print_Titles" localSheetId="1">'Arbetslista'!\$1:\$1/);
  const list = parts["xl/worksheets/sheet2.xml"];
  assert.match(list, /<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"\/>/);
  assert.match(list, /<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"\/>/);
  assert.match(list, /<pageSetUpPr fitToPage="1"\/>/);
  assert.match(list, /<dataValidation type="list"[^>]*sqref="K2:K4"><formula1>"Ej utförd,Klar"<\/formula1>/);
  assert.match(list, /<cfRule type="expression" dxfId="0" priority="1"><formula>\$K2="Klar"<\/formula>/);
  assert.match(list, /<tableParts count="1">/);
  const table = parts["xl/tables/table1.xml"];
  assert.match(table, /displayName="Arbetslista" ref="A1:K4"/);
  assert.match(table, /<autoFilter ref="A1:K4"\/>/);
  const c = cells(list);
  assert.deepEqual(["A1", "B1", "C1", "D1", "E1", "F1", "G1", "H1", "I1", "J1", "K1"].map((r) => c[r]),
    ["Adress", "Serienummer", "Status", "Senast avläst", "Senaste värde", "Förändring sedan föreg. avläsning", "Förändring sedan föreg. avläsning %", "Huvudorsak", "Rekommenderad kontroll", "Kommentar", "Utförd"]);
  const rowOf = (serial) => Object.keys(c).find((k) => /^B\d+$/.test(k) && c[k] === serial).slice(1);
  const r = rowOf("00012345");
  assert.equal(c[`B${r}@t`], "inlineStr", "Serial number is text and keeps leading zeros");
  assert.equal(c[`E${r}`], 10);
  assert.equal(c[`F${r}`], 5);
  assert.equal(c[`G${r}`], 1, "Percent stored as number 1 = +100 %");
  assert.ok(Math.abs(c[`D${r}`] - Xlsx.excelSerial(new Date("2026-09-21T04:00:00"))) < 1e-9);
  assert.equal(c[`K${r}`], "Ej utförd");
  assert.equal(c[`J${r}`], "=SUM(A1) kolla ventil");
  const styles = parts["xl/styles.xml"];
  const xf = [...styles.matchAll(/<xf [^>]*>/g)].map((m) => m[0]).slice(1);
  assert.match(xf[c[`J${r}@s`]], /quotePrefix="1"/, "Formula-like comment cannot become a formula");
  const formulaRow = rowOf("2");
  assert.equal(c[`A${formulaRow}`], '=HYPERLINK("http://x")');
  assert.match(xf[c[`A${formulaRow}@s`]], /quotePrefix="1"/);
  assert.doesNotMatch(list, /<f>/, "No formulas anywhere");
  const analysis = cells(parts["xl/worksheets/sheet3.xml"]);
  assert.equal(analysis.A1, "Adress");
  assert.ok(Object.values(analysis).includes("P = E/F − 1"));
  assert.match(parts["xl/worksheets/sheet3.xml"], /<pane xSplit="1" ySplit="1"/);
  assert.match(parts["[Content_Types].xml"], /table\+xml/);
});

test("Excel-serienummer påverkas inte av sommartid", () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≈ ${b}`);
  near(Xlsx.excelSerial(new Date(2026, 9, 25, 4, 0)), 46320 + 4 / 24);
  near(Xlsx.excelSerial(new Date(2026, 2, 29, 4, 0)), 46110 + 4 / 24);
});

test("tomt urval ger ingen export", () => {
  assert.throws(() => FieldExport.buildWorkbook([], {}), /Inga mätare valda/);
});

test("exakt de valda mätarna exporteras i vald ordning", async () => {
  const all = meters();
  const chosen = all.filter((m) => m.id !== "2");
  const parts = unzip(await Xlsx.write(FieldExport.buildWorkbook(chosen, { sort: "address" })));
  const c = cells(parts["xl/worksheets/sheet2.xml"]);
  assert.deepEqual([c.A2, c.A3], ["HÖGVÄGEN 3 TUMBA 14730", "LÅGNIVÅVÄGEN 1 TUMBA 14730"]);
  assert.equal(c.A4, undefined);
});

test("export och app använder samma analysvärden", async () => {
  const m = meters().find((x) => x.id === "00012345");
  const row = FieldExport.rowFor(m, {});
  assert.equal(row.summary, m.summary);
  assert.equal(row.latestValue, m.latest.value);
  assert.equal(row.prevPct, m.changePrev.pct);
  assert.equal(row.refLevel, m.finding.ref.level);
  assert.equal(row.P, m.excel.P);
  assert.match(row.refPeriod, /1 sep–20 sep 2026, 20 avläsningar/);
});

test("lägesbladet: titel, block, filter, datastapel, värmekarta och lagade sist", async () => {
  const all = meters();
  const labels = {
    "3": { type: "repaired", repairedDate: "2026-09-18", confirmedDate: "2026-09-16", lineType: "SV", comment: "=1+1 servis bytt" },
    "00012345": { type: "leak", confirmedDate: "2026-09-19", lineType: "AV" },
  };
  const wb = FieldExport.buildWorkbook(all, { labels, listName: "Åk ut", population: all, exportedAt: new Date("2026-09-21T07:00:00") });
  assert.deepEqual(wb.sheets.map((s) => s.name), ["Läget", "Arbetslista", "Analysunderlag", "Definitioner"]);
  const parts = unzip(await Xlsx.write(wb));
  const board = parts["xl/worksheets/sheet1.xml"];
  const c = cells(board);
  assert.equal(c.A1, "ÅK UT · LÄGET JUST NU");
  assert.match(board, /<mergeCell ref="A1:X1"\/>/);
  assert.match(board, /showGridLines="0"/);
  assert.match(board, /<pane xSplit="1" ySplit="6" topLeftCell="B7" activePane="bottomRight" state="frozen"\/>/);
  assert.match(board, /<autoFilter ref="A6:X9"\/>/);
  assert.match(board, /<conditionalFormatting sqref="H7:H9"><cfRule type="dataBar"/);
  assert.doesNotMatch(board, /<f>/, "Inga formler");
  assert.deepEqual(["A6", "B6", "C6", "D6", "E6", "F6", "G6", "H6", "I6", "J6", "W6", "X6"].map((r) => c[r]),
    ["Adress", "Status", "Sida", "Ledning", "Konstaterad", "Lagad", "Dagar", "Nivå nu", "Topp % i nätet", "Trend", "Vad mätaren visar", "Nästa steg / kommentar"]);
  assert.deepEqual(["K6", "V6"].map((r) => c[r]), ["okt", "sep"], "Tolv månader bakåt, senaste månaden sist");
  assert.equal(c.A7, "LÅGNIVÅVÄGEN 1 TUMBA 14730", "Aktiv läcka först");
  assert.equal(c.B7, "Aktiv läcka");
  assert.equal(c.D7, "Huvudledning");
  assert.equal(c.A9, "HÖGVÄGEN 3 TUMBA 14730", "Lagad sist");
  assert.equal(c.B9, "Lagad");
  assert.equal(c.D9, "Servis");
  assert.equal(c.X9, "=1+1 servis bytt");
  const styles = parts["xl/styles.xml"];
  const xf = [...styles.match(/<cellXfs[\s\S]*<\/cellXfs>/)[0].matchAll(/<xf [^>]*>/g)].map((m) => m[0]);
  assert.match(xf[c["X9@s"]], /quotePrefix="1"/, "Formelliknande kommentar blir text");
  for (const r of [7, 8, 9]) assert.ok(c[`I${r}`] > 0 && c[`I${r}`] <= 1, "Topp % är en andel 0–1");
  assert.equal(c.A4, 0, "Block: Åk ut");
  assert.equal(c.C4, 1, "Block: aktiva läckor");
  assert.equal(c.Q4, 1, "Block: lagade");
  assert.ok(Math.abs(c.E7 - Xlsx.excelSerial(new Date("2026-09-19T00:00:00"))) < 1, "Konstaterad som datum");
  assert.equal(FieldExport.fileName(new Date("2026-12-01T08:00:00"), 12, "Åk ut"), "Leaksok-Ak-ut-2026-12-01-12-matare.xlsx");
  assert.equal(FieldExport.fileName(new Date("2026-12-01T08:00:00"), 3), "Leaksok-Arbetslista-2026-12-01-3-matare.xlsx");
});

test("lägesbladet: topp % räknas mot hela nätet, inte bara urvalet", () => {
  const all = meters();
  const one = all.filter((m) => m.id === "00012345");
  const alone = FieldExport.situationBoard(one, { population: one });
  const inNet = FieldExport.situationBoard(one, { population: all });
  const top = (sheet) => sheet.rows[6].cells.find((x) => x.c === 8).value;
  assert.equal(top(alone), 1);
  assert.ok(top(inNet) < 1 && top(inNet) > 0);
});
