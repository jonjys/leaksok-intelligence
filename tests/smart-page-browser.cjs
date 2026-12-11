const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const kit = require("./browser-kit.cjs");
const { toCsv } = require("./fixtures/synthetic-exports");
// Smart koll som helsida och Din träffsäkerhet, med påhittade gator.
const HEADER = ["Serienummer", "Adress", "Område", "Senaste avläsning", "Senaste värde", "Genomsnittsvärde", "Maxvärde", "Infokod", "Aktiva händelser", "Stängda händelser", "Mätare av intresse"];
const DAYS = 60;
const stampOf = (back) => { const d = new Date(); d.setHours(6, 30, 0, 0); d.setDate(d.getDate() - back); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
function exportsFor() {
  const w = (d) => [0, 0.4, -0.3, 0.2, -0.4, 0.3, 0][d % 7];
  const age = (d) => DAYS - 1 - d;
  const meters = [
    { serial: "78000001", address: "STIGVÄGEN 1 TUMBA 14730", v: (d) => (age(d) > 30 ? 8 : 8 + (30 - age(d)) * 1.1) + w(d) },
    { serial: "78000002", address: "STIGVÄGEN 3 TUMBA 14730", v: (d) => (age(d) > 28 ? 8 : 8 + (28 - age(d)) * 1.2) + w(d) },
    { serial: "78000003", address: "STIGVÄGEN 5 TUMBA 14730", v: (d) => (age(d) > 26 ? 8 : 8 + (26 - age(d)) * 1.3) + w(d) },
    ...Array.from({ length: 14 }, (_, i) => ({ serial: String(78000100 + i), address: `LUGNA ALLÉN ${i + 1} TULLINGE 14640`, v: (d) => 9 + ((i * 3) % 7) + w(d) })),
  ];
  return Array.from({ length: DAYS }, (_, d) => {
    const rows = [HEADER], stamp = stampOf(age(d));
    for (const m of meters) rows.push([m.serial, m.address, "", `${stamp} 04:00`, Math.round(m.v(d) * 10) / 10, 10, 12, "", "", "", ""]);
    return { name: `Filtrerade mätare ${stamp} 06-30.csv`, text: toCsv(rows) };
  });
}
(async () => {
  const server = await kit.startServer(4199), browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } }), errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await kit.routeExternal(page);
    await page.goto("http://127.0.0.1:4199/"); await kit.unlock(page, "Helsida");
    await kit.importFiles(page, exportsFor());
    await page.waitForFunction(() => state.meters.length === 17, null, { timeout: 180000 });
    await page.waitForSelector("#brief .area-signals");

    // Helsida: panelen täcker fönstret, sidan bakom står still, rubrikraden är fast.
    await page.locator("#brief .area-signals > summary").click();
    await page.waitForFunction(() => document.body.classList.contains("sk-page"));
    const box = await page.locator("#brief .area-signals").boundingBox();
    assert.deepEqual([box.x, box.y, box.width, box.height], [0, 0, 1280, 800]);
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).overflow), "hidden");
    assert.ok(await page.locator("#brief .sk-section").count() >= 1);
    assert.ok(await page.locator("#brief .sk-close").isVisible(), "Stäng syns");
    if (process.env.SMART_PAGE_SHOT) await page.screenshot({ path: process.env.SMART_PAGE_SHOT });
    // Esc stänger.
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => document.body.classList.contains("sk-page")), false);
    assert.equal(await page.locator("#brief .area-signals").evaluate((el) => el.open), false);
    // Ett listval stänger, rubrikraden stänger.
    await page.locator("#brief .area-signals > summary").click();
    await page.waitForFunction(() => document.body.classList.contains("sk-page"));
    await page.locator("#brief .smart-chip, #brief .area-signals button[data-pooled]").first().click();
    assert.equal(await page.evaluate(() => document.body.classList.contains("sk-page")), false);
    await page.locator("#brief .area-signals > summary").click();
    await page.waitForFunction(() => document.body.classList.contains("sk-page"));
    await page.locator("#brief .sk-close").click();
    await page.waitForFunction(() => !document.body.classList.contains("sk-page"));
    assert.equal(await page.evaluate(() => document.body.classList.contains("sk-page")), false);
    // Din träffsäkerhet: tre registrerade läckor spelas upp.
    assert.equal(await page.evaluate(() => state.selfCheck), null, "inget innan läckor är registrerade");
    await page.evaluate((date) => { for (const id of ["78000001", "78000002", "78000003"]) LeakApp.applyDecision([id], "leak", { confirmedDate: date }); }, stampOf(3));
    await page.waitForFunction(() => state.selfCheck?.enough, null, { timeout: 120000 });
    const check = await page.evaluate(() => ({ tested: state.selfCheck.tested, seen: state.selfCheck.seen, share: state.selfCheck.share }));
    assert.equal(check.tested, 3, JSON.stringify(check));
    assert.ok(check.seen >= 1, "minst en av tre stigande mätare syntes i förväg: " + JSON.stringify(check));
    assert.match(await page.locator("#brief .self-check").textContent(), /Din träffsäkerhet: \d av 3/);
    await page.evaluate(() => document.querySelector('[data-info="rules"]').click());
    assert.match(await page.locator("#rulesDialog").textContent(), /Din träffsäkerhet/);
    assert.match(await page.locator("#rulesDialog").textContent(), /av 3 registrerade läckor syntes i förväg/);
    assert.deepEqual(errors, []);
    console.log("Smart page browser PASS");
  } finally { await browser.close(); server.close?.(); }
})().catch((e) => { console.error(e); process.exit(1); });
