const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const kit = require("./browser-kit.cjs");
const { toCsv } = require("./fixtures/synthetic-exports");
// Registrera läckor med provstängning och mätartyp, se att appen lär sig, att AI-underlaget
// får facit (och bara delad anteckning, utan adress), och att stora vyer är helsidor.
const HEADER = ["Serienummer", "Adress", "Område", "Senaste avläsning", "Senaste värde", "Genomsnittsvärde", "Maxvärde", "Infokod", "Aktiva händelser", "Stängda händelser", "Mätare av intresse"];
const DAYS = 90;
const stampOf = (back) => { const d = new Date(); d.setHours(6, 30, 0, 0); d.setDate(d.getDate() - back); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
function exportsFor() {
  const w = (b) => [0, 0.4, -0.3, 0.2, -0.4, 0.3, 0][b % 7];
  const leak = (b) => (b >= 3 && b <= 27 ? 20 : 0);          // läcka tills provstängning för 2 dagar sedan
  const meters = [
    { serial: "79000001", address: "PLÅTSLAGARVÄGEN 64 TUMBA 14730", v: (b) => 8 + leak(b) + w(b) },
    { serial: "79000002", address: "PLÅTSLAGARVÄGEN 66 TUMBA 14730", v: (b) => 8 + leak(b) + w(b) },
    { serial: "79000003", address: "SMEDJEVÄGEN 1 TUMBA 14730", v: (b) => 8 + (b <= 5 ? 18 : 0) + w(b) },
    ...Array.from({ length: 6 }, (_, i) => ({ serial: String(79000100 + i), address: `LUGNA ALLÉN ${i + 1} TULLINGE 14640`, v: (b) => 9 + i + w(b) })),
  ];
  return Array.from({ length: DAYS }, (_, d) => {
    const b = DAYS - 1 - d, rows = [HEADER], stamp = stampOf(b);
    for (const m of meters) rows.push([m.serial, m.address, "", `${stamp} 04:00`, Math.round(m.v(b) * 10) / 10, 10, 12, "", "", "", ""]);
    return { name: `Filtrerade mätare ${stamp} 06-30.csv`, text: toCsv(rows) };
  });
}
(async () => {
  const server = await kit.startServer(4200), browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } }), errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await kit.routeExternal(page);
    await page.goto("http://127.0.0.1:4200/"); await kit.unlock(page, "Lärfall");
    await kit.importFiles(page, exportsFor());
    await page.waitForFunction(() => state.meters.length === 9, null, { timeout: 180000 });

    // Registrera två läckor via formuläret.
    for (const [id, note] of [["79000001", "Servisen läckte vid tomtgränsen. Ring 070-123 45 67 PLÅTSLAGARVÄGEN 64"], ["79000002", ""]]) {
      await page.evaluate((i) => LeakApp.openDecision([i], "leak"), id);
      await page.fill('#decisionForm [name="confirmedDate"]', stampOf(28));
      await page.check('#decisionForm [name="lineType"][value="SV"]');
      await page.evaluate(() => document.querySelectorAll('#decisionFields .more-fields').forEach((d) => { d.open = true; }));
      await page.fill('#decisionForm [name="shutoffDate"]', stampOf(2));
      await page.check('#decisionForm [name="shutoffResult"][value="dropped"]');
      await page.check('#decisionForm [name="meterKind"][value="old_detector"]');
      if (note) { await page.check('#decisionForm [name="shareNote"]'); await page.fill("#decisionComment", note); }
      await page.click('#decisionForm button[type="submit"]');
      await page.waitForFunction((i) => state.byId.get(i)?.learnedCase, id, { timeout: 30000 });
    }
    const r = await page.evaluate(() => {
      const c = state.byId.get("79000001").learnedCase, x = state.byId.get("79000003");
      return { label: state.labels["79000001"], c, summary: state.learned.summary, like: (x.insights || []).map((i) => i.code), inList: LeakApp.inList(x, "like_leak") };
    });
    assert.equal(r.label.shutoffResult, "dropped");
    assert.equal(r.label.meterKind, "old_detector");
    assert.equal(r.label.shareNote, true);
    assert.equal(r.c.testConfirmed, true, JSON.stringify(r.c));
    assert.ok(r.c.before > 25 && r.c.after < 12 && r.c.dropPct >= 60, JSON.stringify(r.c));
    assert.equal(r.summary.total, 2);
    assert.equal(r.summary.confirmed, 2);
    assert.ok(r.like.includes("like_known_leak"), "Smedjevägen liknar de registrerade läckorna: " + JSON.stringify(r.like));
    assert.ok(r.inList, "listan Liknar registrerade läckor");

    // AI-underlaget: facit med, anteckning utan adress och nummer, ingen adress.
    const packet = await page.evaluate(() => {
      const meters = [state.byId.get("79000001"), state.byId.get("79000002")];
      return LeakAI.packet(meters, { histories: state.prepared.histories, latestExport: state.latestExport, labels: state.labels });
    });
    const inc = packet.cases.map((c) => c.incidents.at(-1));
    assert.equal(inc[0].shutoffResult, "dropped");
    assert.equal(inc[0].meterKind, "old_detector");
    assert.ok(inc[0].shutoffDate, "provstängningsdatum med");
    assert.match(inc[0].note, /Servisen läckte vid tomtgränsen/);
    assert.doesNotMatch(inc[0].note, /070|PLÅTSLAGARVÄGEN|123 45/);
    assert.equal(inc[1].note, null, "ingen anteckning delas utan att rutan är ikryssad");
    assert.doesNotMatch(JSON.stringify(packet), /PLÅTSLAGARVÄGEN|79000001/);

    // Helsidor.
    await page.evaluate(() => document.querySelector('[data-info="rules"]').click());
    await page.waitForSelector("#rulesDialog[open]");
    assert.match(await page.locator("#rulesDialog").textContent(), /Lärda läckfall/);
    const box = await page.locator("#rulesDialog").boundingBox();
    assert.deepEqual([box.x, box.y, box.width, box.height], [0, 0, 1280, 800]);
    if (process.env.LEARN_SHOT) await page.screenshot({ path: `${process.env.LEARN_SHOT}-rules.png` });
    await page.keyboard.press("Escape");
    if (process.env.LEARN_SHOT) {
      await page.evaluate(() => { document.getElementById("aiResult").innerHTML = Array.from({ length: 12 }, (_, i) => `<div class="ai-case ai-case-compact"><div class="ai-case-head"><span class="ai-rank">${i + 1}</span><h3>Fall ${i + 1}</h3></div><p class="ai-case-summary">Nivån steg från 8 till 28 för tre veckor sedan och ligger kvar högt. Kontrollera servisventilen.</p></div>`).join(""); document.getElementById("aiDialog").showModal(); });
      await page.screenshot({ path: `${process.env.LEARN_SHOT}-ai.png` });
    }
    assert.deepEqual(errors, []);
    console.log("Learn case browser PASS");
  } finally { await browser.close(); server.close?.(); }
})().catch((e) => { console.error(e); process.exit(1); });
