const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const kit = require("./browser-kit.cjs");
const { toCsv } = require("./fixtures/synthetic-exports");
// Rörelse, graf och släpp-var-som-helst med påhittade data. Måndag–fredag-rytmen
// testas med en export som hoppar över en vardag och en helg.
const HEADER = ["Serienummer", "Adress", "Område", "Senaste avläsning", "Senaste värde", "Genomsnittsvärde", "Maxvärde", "Infokod", "Aktiva händelser", "Stängda händelser", "Mätare av intresse"];
const stamp = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
function csv(date, bump) {
  const at = new Date(date); at.setHours(6, 30, 0, 0);
  const rows = [HEADER];
  for (let i = 0; i < 6; i++) rows.push([String(75000001 + i), `RYTMVÄGEN ${i + 1} TUMBA 14730`, "", `${stamp(date)} 04:00`, 8 + (i === 0 ? bump : 0) + (i % 3), 10, 12, "", "", "", ""]);
  return { name: `Filtrerade mätare ${stamp(date)} 06-30.csv`, text: toCsv(rows) };
}
(async () => {
  const server = await kit.startServer(4198), browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } }), errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await kit.routeExternal(page);
    await page.goto("http://127.0.0.1:4198/"); await kit.unlock(page, "Polish");
    // Måndag 2026-05-04 till måndag 2026-05-11; ons 2026-05-06 saknas, helgen ska inte nämnas.
    const days = [[2026, 4, 4], [2026, 4, 5], [2026, 4, 7], [2026, 4, 8], [2026, 4, 11]].map(([y, m, d]) => new Date(y, m, d, 12));
    await kit.importFiles(page, days.map((d, i) => csv(d, i)));
    await page.waitForFunction(() => state.files.length === 5, null, { timeout: 60000 });
    const status = await page.locator("#importStatus").textContent();
    assert.match(status, /Ingen export för vardagen ons 6 maj/, status);
    assert.ok(!/lör|sön|9 maj|10 maj/.test(status), "helgen nämns inte");
    // Måndagens jämförelse är mot fredagen.
    assert.match(await page.locator(".brief-date").textContent(), /Sedan fredag/);
    // Grafen: färgfält, senaste punktens ring och uppritning bara första gången.
    await page.evaluate(() => LeakApp.setFocus(state.meters[0].id));
    await page.waitForSelector("#focusChart .ch-stage svg");
    const first = await page.evaluate(() => ({ animate: document.querySelector("#focusChart svg").classList.contains("ch-animate"), ring: Boolean(document.querySelector("#focusChart .ch-ring")), line: Boolean(document.querySelector("#focusChart .ch-line[pathLength]")) }));
    assert.deepEqual(first, { animate: true, ring: true, line: true });
    const anim = await page.evaluate(() => getComputedStyle(document.querySelector("#focusChart .ch-line")).animationName);
    assert.equal(anim, "ch-draw");
    await page.evaluate(() => { window.__svg = document.querySelector("#focusChart svg"); });
    await page.setViewportSize({ width: 1100, height: 760 }); // storleksändring ritar om grafen, men utan ny uppritning
    await page.waitForFunction(() => document.querySelector("#focusChart svg") !== window.__svg, null, { timeout: 5000 });
    assert.equal(await page.evaluate(() => document.querySelector("#focusChart svg").classList.contains("ch-animate")), false, "ingen ny uppritning vid storleksändring");
    // Släpp var som helst: täckskiktet visas och en släppt fil importeras.
    const before = await page.evaluate(() => state.files.length);
    const next = csv(new Date(2026, 4, 12, 12), 3);
    await page.evaluate(async ({ name, text }) => {
      const dt = new DataTransfer(); dt.items.add(new File([text], name, { type: "text/csv" }));
      const target = document.querySelector(".brief");
      target.dispatchEvent(new DragEvent("dragenter", { dataTransfer: dt, bubbles: true }));
      window.__veil = !document.querySelector(".drop-veil").hidden;
      target.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, next);
    assert.equal(await page.evaluate(() => window.__veil), true, "täckskikt vid dragenter");
    await page.waitForFunction((n) => state.files.length === n + 1 && !state.importing, before, { timeout: 60000 });
    await page.waitForFunction(() => document.querySelector(".drop-veil").hidden);
    // Minskad rörelse stänger av all rörelse.
    const calm = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    await kit.routeExternal(calm);
    await calm.goto("http://127.0.0.1:4198/"); await kit.unlock(calm, "Calm");
    await kit.importFiles(calm, days.map((d, i) => csv(d, i)));
    await calm.evaluate(() => LeakApp.setFocus(state.meters[0].id));
    await calm.waitForSelector("#focusChart .ch-stage svg");
    assert.equal(await calm.evaluate(() => getComputedStyle(document.querySelector("#focusChart .ch-line")).animationName), "none");
    assert.deepEqual(errors, []);
    console.log("Polish browser PASS");
  } finally { await browser.close(); server.close?.(); }
})().catch((e) => { console.error(e); process.exit(1); });
