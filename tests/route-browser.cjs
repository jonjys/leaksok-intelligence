const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const kit = require("./browser-kit.cjs");
const { buildDailyExports, toCsv } = require("./fixtures/synthetic-exports");
// Sök bland alla mätare, markera tre, se bara dem, planera rutt, ladda ner Excel,
// och göm med tid (1 vecka) via högerklicksmenyn.
(async () => {
  const server = await kit.startServer(4199), browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true }), errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await kit.routeExternal(page);
    await page.goto("http://127.0.0.1:4199/"); await kit.unlock(page, "Rutt");
    await kit.importFiles(page, buildDailyExports({ meters: 300, days: 20 }).map((f) => ({ name: f.name, text: toCsv(f.rows) })));
    await page.waitForFunction(() => state.meters.length === 300, null, { timeout: 180000 });

    // Markera tre mätare och visa bara dem, även när sökningen inte matchar.
    const ids = await page.evaluate(() => state.meters.filter((m) => !state.excluded.has(m.category) && m.category !== "confirmed").slice(10, 13).map((m) => m.id));
    await page.evaluate((ids) => { LeakApp.setList("all", null, "list"); ids.forEach((id) => state.marked.add(id)); LeakApp.render(); }, ids);
    await page.locator('#selectionBar button.wide-only[data-sel="only"]').click();
    assert.deepEqual((await page.locator("#rows tr.row").evaluateAll((t) => t.map((r) => r.dataset.id))).sort(), [...ids].sort(), "Bara de markerade syns");
    await page.locator('#selectionBar button.wide-only[data-sel="only"]').click();
    assert.ok(await page.locator("#rows tr.row").count() > 3, "Visa alla återställer listan");
    await page.locator('#selectionBar button.wide-only[data-sel="only"]').click();

    // Bekräfta att koordinater skickas först efter aktivt vägval.
    const roads=[];
    await page.route("https://routing.openstreetmap.de/**",route=>{
      const url = new URL(route.request().url());
      roads.push(url.href);
      const points=url.pathname.split("/").pop().split(";").map(pair=>pair.split(",").map(Number));
      return route.fulfill({json:{code:"Ok",waypoints:points.map(()=>({distance:5})),routes:[{
        geometry:{coordinates:points},legs:points.slice(1).map(()=>({distance:1650,duration:240}))}]}});
    });
    // Rutt-dialogen.
    await page.locator('#selectionBar [data-sel="route"]').first().click();
    await page.locator("#routeDialog .route-map .route-pin.first").waitFor({ timeout: 60000 });
    const info = await page.evaluate(() => ({ stops: document.querySelectorAll("#routeDialog .route-stops li").length, nums: [...document.querySelectorAll("#routeDialog .route-map .route-pin")].map((t) => t.textContent).filter((t) => /^\d+$/.test(t)) }));
    assert.equal(info.stops, 3);
    assert.deepEqual(info.nums, ["1", "2", "3"]);
    const links = await page.locator("#routeDialog .route-links a").evaluateAll((a) => a.map((x) => x.href));
    assert.ok(links.length >= 1 && links.every((h) => h.startsWith("https://www.google.com/maps/dir/")));

    assert.equal(roads.length,0);
    await page.locator('#routeDialog [data-stop="2"] button').click();
    assert.ok(await page.locator("#routeDialog .leaflet-popup").isVisible());
    await page.locator('#routeDialog [data-fit]').click();
    await page.locator('#routeDialog [data-route="road"]').click();
    await page.waitForFunction(()=>document.querySelector("#roadNote")?.textContent.includes("Blå linje"));
    assert.equal(roads.length,1);
    assert.match(await page.locator(".route-stats").innerText(),/3,3 km/);
    assert.ok(await page.locator('#routeDialog .leaflet-overlay-pane path[stroke="#155ed4"]').count());
    // Excel med bild och länkar laddas ner.
    const [download] = await Promise.all([page.waitForEvent("download"), page.locator('#routeDialog [data-route="excel"]').click()]);
    assert.match(download.suggestedFilename(), /^Leaksok-Rutt-.*-3-matare\.xlsx$/);
    const path = await download.path();
    const zip = require("node:fs").readFileSync(path);
    assert.equal(zip.slice(0, 2).toString(), "PK");
    assert.ok(zip.includes(Buffer.from("xl/media/image1.png")), "kartbilden ligger i Excel-filen");
    await page.locator('#routeDialog [data-route="close"]').click();

    // Högerklicksmeny: Spara i, Flytta till, Göm.
    await page.evaluate(() => { state.marked.clear(); state.onlyMarked = false; LeakApp.render(); });
    const row = page.locator(`#rows tr[data-id="${ids[0]}"]`);
    await row.click({ button: "right" });
    const heads = await page.locator("#contextMenu .menu-sub").allInnerTexts();
    assert.deepEqual(heads.map((h) => h.split("\n")[0].trim().toLowerCase()), ["spara i", "flytta till", "göm"]);
    await page.locator('#contextMenu [data-menu="hide-7"]').click();
    const label = await page.evaluate((id) => state.labels[id], ids[0]);
    assert.equal(label.hidden, true);
    assert.match(label.hiddenUntil, /^\d{4}-\d{2}-\d{2}$/);
    const days = Math.round((new Date(`${label.hiddenUntil}T12:00:00`) - Date.now()) / 864e5);
    assert.ok(days >= 6 && days <= 7, `1 vecka: ${days} dagar`);
    // Gömd mätare syns inte i Alla men finns under Gömda.
    assert.equal(await page.evaluate((id) => LeakApp.inList(state.byId.get(id), "all"), ids[0]), false);
    assert.equal(await page.evaluate((id) => LeakApp.inList(state.byId.get(id), "hidden"), ids[0]), true);
    // Utgången gömning visas igen vid nästa analys.
    await page.evaluate((id) => { state.labels[id].hiddenUntil = "2020-01-01"; LeakApp.reanalyze(); }, ids[0]);
    assert.equal(await page.evaluate((id) => LeakApp.inList(state.byId.get(id), "hidden"), ids[0]), false);
    assert.equal(await page.evaluate((id) => state.labels[id].hidden ?? null, ids[0]), null);
    // Göm tills nivån ändras: kommer tillbaka när senaste värdet skilt sig tillräckligt från nivån vid gömningen.
    await row.click({ button: "right" });
    await page.locator('#contextMenu [data-menu="hide-change"]').click();
    const kept = await page.evaluate((id) => ({ ...state.labels[id].hiddenUntilChange, hidden: state.labels[id].hidden }), ids[0]);
    assert.equal(kept.hidden, true);
    assert.ok(Number.isFinite(kept.level));
    await page.evaluate((id) => LeakApp.reanalyze(), ids[0]);
    assert.equal(await page.evaluate((id) => state.labels[id].hidden, ids[0]), true, "oförändrad nivå: förblir gömd");
    await page.evaluate((id) => { state.labels[id].hiddenUntilChange.level = 9999; LeakApp.reanalyze(); }, ids[0]);
    assert.equal(await page.evaluate((id) => state.labels[id].hidden ?? null, ids[0]), null, "ändrad nivå: visas igen");
    // Gammal mätare utan signal: markeras från högerklicksmenyn och syns som tagg.
    await page.evaluate(() => { state.marked.clear(); LeakApp.setList("all", null, "list"); });
    await page.locator(`#rows tr[data-id="${ids[2]}"]`).click({ button: "right" });
    await page.locator('#contextMenu [data-menu="old"]').click();
    assert.equal(await page.evaluate((id) => state.labels[id].oldMeter, ids[2]), true);
    assert.ok(await page.locator(`#rows tr[data-id="${ids[2]}"] .smart-tag`, { hasText: "Gammal mätare" }).first().isVisible(), "taggen syns i listan");
    // Bästa passet utgår från rundan och rör inte markeringarna.
    await page.locator("#startRound").click();
    const stops = await page.locator("#roundDialog .stop-card:not(.wait)").count();
    assert.ok(stops > 0);
    await page.locator("#roundDialog [data-round-save]").click();
    assert.equal(await page.evaluate(()=>state.tripList.length),stops);
    await page.locator("#roundDialog [data-round-near]").click();
    await page.locator("#routeDialog .route-map .route-pin.first").waitFor({ timeout: 60000 });
    assert.match(await page.locator("#routeTitle").innerText(), /^Bästa passet · \d+ mätare/);
    assert.equal(await page.evaluate(() => state.marked.size),0);
    await page.context().grantPermissions(['geolocation']);
    await page.context().setGeolocation({latitude:59.2,longitude:17.8});
    await page.locator('#routeDialog [data-route="near-me"]').click();
    await page.locator('#routeDialog [data-route="near-me"][aria-pressed=true]').waitFor();
    assert.equal(roads.length,1);
    await page.setViewportSize({width:390,height:844});
    assert.ok(await page.locator("#routeDialog").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await page.route("https://routing.openstreetmap.de/**",route=>route.fulfill({status:503,body:""}));
    await page.waitForTimeout(1150);
    await page.locator('#routeDialog [data-route="road"]').click();
    await page.waitForFunction(()=>document.querySelector("#roadNote")?.textContent.includes("Körväg saknas"));
    assert.ok(await page.locator("#routeDialog .route-pin.first").isVisible());
    assert.deepEqual(errors, []);
    console.log("route-browser: ok");
  } finally { await browser.close(); server.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
