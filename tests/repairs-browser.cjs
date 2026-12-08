const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const kit = require("./browser-kit.cjs");
const { toCsv } = require("./fixtures/synthetic-exports");
// Lagningsminne i appen med påhittade gator: en lagning för 40 dagar sedan,
// en lagning som inte höll, en lugn mätare och en gemensam lagning på en gata.
const HEADER = ["Serienummer", "Adress", "Område", "Senaste avläsning", "Senaste värde", "Genomsnittsvärde", "Maxvärde", "Infokod", "Aktiva händelser", "Stängda händelser", "Mätare av intresse"];
const DAYS = 120;
function exportsFor() {
  const end = new Date(); end.setHours(6, 30, 0, 0);
  const w = (d) => [0, 0.4, -0.3, 0.2, -0.4, 0.3, 0][d % 7];
  const age = (d) => DAYS - 1 - d;
  const fixed = (a) => (d) => (age(d) > 80 ? 8 : age(d) > 40 ? 32 : 9) + w(d);
  const meters = [
    { serial: "74000001", address: "LAGNINGSVÄGEN 1 TUMBA 14730", v: fixed() },
    { serial: "74000002", address: "ÅTERFALLSVÄGEN 2 TUMBA 14730", v: (d) => (age(d) > 80 ? 8 : age(d) > 40 ? 32 : age(d) > 8 ? 9 : 24) + w(d) },
    { serial: "74000003", address: "LUGNA VÄGEN 3 TUMBA 14730", v: (d) => 9 + w(d) },
    ...[2, 4, 6].map((n) => ({ serial: String(74000010 + n), address: `GEMENSAMMA GATAN ${n} TUMBA 14730`, v: fixed() })),
  ];
  const files = [];
  for (let d = 0; d < DAYS; d++) {
    const at = new Date(end.getTime() - age(d) * 864e5), rows = [HEADER];
    const stamp = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
    for (const m of meters) rows.push([m.serial, m.address, "", `${stamp} 04:00`, Math.round(m.v(d) * 10) / 10, 10, 12, "", "", "", ""]);
    files.push({ name: `Filtrerade mätare ${stamp} 06-30.csv`, text: toCsv(rows) });
  }
  return files;
}
(async () => {
  const server = await kit.startServer(4197), browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } }), errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await kit.routeExternal(page);
    await page.goto("http://127.0.0.1:4197/"); await kit.unlock(page, "Lagning");
    await kit.importFiles(page, exportsFor());
    await page.waitForFunction(() => state.meters.length === 6, null, { timeout: 180000 });
    const r = await page.evaluate(() => Object.fromEntries(state.meters.map((m) => [m.id, { events: m.repairs?.events.length || 0, reopened: Boolean(m.repairs?.reopened), codes: m.insights.map((i) => i.code), inList: LeakApp.inList(m, "repaired_curve") }])));
    assert.equal(r["74000001"].events, 1, JSON.stringify(r));
    assert.equal(r["74000003"].events, 0);
    assert.ok(r["74000002"].reopened && r["74000002"].codes.includes("repair_reopened"), "lagning som inte höll");
    assert.ok(r["74000012"].events === 1 && r["74000014"].events === 1, "gemensam lagning");
    assert.ok(r["74000001"].inList, "listan Lagade enligt kurvan");
    // Grafen markerar lagningen, och Excel-underlaget innehåller den.
    const svg = await page.evaluate(() => LeakChart.buildSvg(state.byId.get("74000001"), { period: "all" }).svg);
    assert.match(svg, /class="ch-repair"/);
    assert.match(svg, /Trolig lagning/);
    const excel = await page.evaluate(() => LeakFieldExport.rowFor(state.byId.get("74000001"), {}).repairs);
    assert.match(excel, /efter \d+ dagar förhöjd/);
    assert.deepEqual(errors, []);
    console.log("Repairs browser PASS");
  } finally { await browser.close(); server.close?.(); }
})().catch((e) => { console.error(e); process.exit(1); });
