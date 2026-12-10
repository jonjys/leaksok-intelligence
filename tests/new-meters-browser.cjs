const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const kit = require("./browser-kit.cjs");
const { toCsv } = require("./fixtures/synthetic-exports");
// Nya mätare på en gata med påhittade adresser: fem mätare börjar skicka efter
// 18 dagar, en av dem ligger högt. Tre gamla mätare finns hela tiden.
const HEADER = ["Serienummer", "Adress", "Område", "Senaste avläsning", "Senaste värde", "Genomsnittsvärde", "Maxvärde", "Infokod", "Aktiva händelser", "Stängda händelser", "Mätare av intresse"];
const DAYS = 30, NEW_FROM = 18;
function exportsFor() {
  const end = new Date(); end.setHours(6, 30, 0, 0);
  const w = (d) => [0, 0.4, -0.3, 0.2, -0.4, 0.3, 0][d % 7];
  const old = [1, 2, 3].map((n) => ({ serial: `75000${n}`, address: `GAMLA VÄGEN ${n} TUMBA 14730`, v: (d) => 9 + w(d), from: 0 }));
  const fresh = [[1, 12], [2, 13], [3, 12], [4, 13], [5, 45]].map(([n, level]) => ({ serial: `7600${n}`, address: `NYGATAN ${n} TUMBA 14730`, v: (d) => level + w(d), from: NEW_FROM }));
  const files = [];
  for (let d = 0; d < DAYS; d++) {
    const at = new Date(end.getTime() - (DAYS - 1 - d) * 864e5), rows = [HEADER];
    const stamp = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
    for (const m of [...old, ...fresh]) if (d >= m.from) rows.push([m.serial, m.address, "", `${stamp} 04:00`, Math.round(m.v(d) * 10) / 10, 10, 12, "", "", "", ""]);
    files.push({ name: `Filtrerade mätare ${stamp} 06-30.csv`, text: toCsv(rows) });
  }
  return files;
}
(async () => {
  const server = await kit.startServer(4198), browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } }), errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await kit.routeExternal(page);
    await page.goto("http://127.0.0.1:4198/"); await kit.unlock(page, "Nya mätare");
    await kit.importFiles(page, exportsFor());
    await page.waitForFunction(() => state.meters.length === 8, null, { timeout: 180000 });
    const r = await page.evaluate(() => ({
      group: state.newMeters.groups.map((g) => ({ source: g.source, n: g.n, median: g.median, outliers: g.outliers })),
      outlier: state.meters.filter((m) => m.newGroup?.outlier).map((m) => m.id),
      old: state.meters.filter((m) => m.id.startsWith("75")).every((m) => !m.newGroup),
      inList: LeakApp.inList(state.byId.get("76005"), "new_outlier"),
    }));
    assert.equal(r.group.length, 1, JSON.stringify(r));
    assert.equal(r.group[0].source, "auto");
    assert.equal(r.group[0].n, 5);
    assert.equal(r.group[0].median, 13);
    assert.deepEqual(r.outlier, ["76005"]);
    assert.ok(r.old, "gamla mätare ingår inte");
    assert.ok(r.inList, "listan Nya mätare som avviker");
    // Grafen visar gatans median, Excel-underlaget nämner gruppen.
    const svg = await page.evaluate(() => LeakChart.buildSvg(state.byId.get("76005"), { period: "all" }).svg);
    assert.match(svg, /class="ch-group"/);
    const excel = await page.evaluate(() => LeakFieldExport.rowFor(state.byId.get("76005"), {}).newGroup);
    assert.match(excel, /median 13 över 5 mätare/);
    // Markera hela gatan från en enda vald mätare.
    await page.evaluate(() => { state.marked.clear(); state.focusId = "76002"; });
    const marked = await page.evaluate(() => {
      const added = LeakApp.markStreets ? LeakApp.markStreets(["76002"]) : null;
      return { added, ids: [...state.marked].sort() };
    });
    assert.deepEqual(marked.ids, ["76001", "76002", "76003", "76004", "76005"], JSON.stringify(marked));
    // Beslutet Nya mätare på bara de markerade ger en manuell grupp.
    await page.evaluate(() => { LeakApp.applyDecision(["76001", "76002", "76003"], "new_install"); });
    await page.waitForFunction(() => state.newMeters.groups[0]?.source === "manual", null, { timeout: 30000 });
    const manual = await page.evaluate(() => ({ n: state.newMeters.groups[0].n, outlier: state.byId.get("76005").newGroup?.outlier ?? null }));
    assert.equal(manual.n, 3);
    assert.equal(manual.outlier, null, "mätare utanför den manuella gruppen jämförs inte");
    assert.deepEqual(errors, []);
    console.log("New meters browser PASS");
  } finally { await browser.close(); server.close?.(); }
})().catch((e) => { console.error(e); process.exit(1); });
