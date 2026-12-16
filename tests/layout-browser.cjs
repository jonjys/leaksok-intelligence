// Workspace layout: compact navigation, independent list scroll, responsive map
// and chart, preserved selection, and a keyboard/drag divider on wide screens.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium } = require("playwright");
const kit = require("./browser-kit.cjs");
const { buildDailyExports, toCsv } = require("./fixtures/synthetic-exports.js");

(async () => {
  fs.mkdirSync("test-results", { recursive: true });
  const server = await kit.startServer(4178);
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, timezoneId: "Europe/Stockholm" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await kit.routeExternal(page);
  // Testet har hängt i CI utan att gå att återskapa lokalt; vakten visar var.
  const guard = await kit.watchdog(page, "layout-browser");
  const measure = () => page.evaluate(() => {
    const layout = document.querySelector(".layout").getBoundingClientRect();
    const table = document.querySelector(".table-wrap").getBoundingClientRect();
    const rail = document.querySelector(".rail").getBoundingClientRect();
    const grid = document.querySelector(".focus-grid").getBoundingClientRect();
    const svg = document.querySelector("#focusChart .ch-stage svg")?.getBoundingClientRect();
    const map = document.getElementById("map").getBoundingClientRect();
    const rows = [...document.querySelectorAll("#rows tr.row")];
    const visible = rows.filter((r) => { const b = r.getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight; }).length;
    return {
      overflow: document.documentElement.scrollWidth - innerWidth, layoutW: layout.width, tableW: table.width, railW: rail.width,
      listX: table.x, listRight: table.right, focusX: document.getElementById("focus").getBoundingClientRect().x, listH: table.height, listScroll: document.querySelector(".table-wrap").scrollTop, gridH: grid.height, chartW: svg ? svg.width : 0, mapW: map.width, visible,
      font: getComputedStyle(document.querySelector("#rows .addr")).fontSize, zoom: getComputedStyle(document.body).zoom, transform: getComputedStyle(document.body).transform,
      marked: state.marked.size, focusId: state.focusId, scrollY: window.scrollY,
    };
  });
  try {
    guard.step("sidan laddas");
    await page.goto("http://127.0.0.1:4178/", { waitUntil: "load" });
    await page.evaluate(() => {
      const fly = L.Map.prototype.flyTo;
      L.Map.prototype.flyTo = function (...args) { window.testMap = this; return fly.apply(this, args); };
    });
    guard.step("import av 3000 mätare");
    await kit.unlock(page, "Layout", "1234");
    await kit.importFiles(page, buildDailyExports({ meters: 3000, days: 30 }).map((f) => ({ name: f.name, text: toCsv(f.rows) })));
    await page.waitForFunction(() => state.meters.length === 3000);
    await page.locator('button[data-view="map"]').click();

    guard.step("laptop: markera och fokusera");
    // Laptop: compact layout, select a meter, mark two, scroll down.
    await page.locator("#rows tr.row").nth(0).locator("[data-mark]").check();
    await page.locator("#rows tr.row").nth(1).locator("[data-mark]").check();
    const checkedId = await page.locator("#rows tr.row").nth(1).getAttribute("data-id");
    await page.waitForFunction((id) => {
      const pos = LeakMap.coordinates([...state.prepared.histories.values()]).get(id);
      const center = window.testMap?.getCenter();
      const pixel = pos && window.testMap?.latLngToContainerPoint([pos.lat, pos.lng]);
      const size = window.testMap?.getSize();
      // At a wider zoom Leaflet rounds the pixel origin: centring is a screen
      // property, not sub-metre coordinate precision.
      return state.focusId === id && pos && center && testMap.getZoom() <= 17 && pixel.distanceTo(L.point(size.x / 2, size.y / 2)) <= 3
        && [...state.marked].every(id => { const p = LeakMap.cachedPosition(state.byId.get(id)); return !p || testMap.getBounds().contains([p.lat, p.lng]); });
    }, checkedId).catch(async error => {
      console.log('Marked focus diagnostics', await page.evaluate(() => ({
        focus: state.focusId, marked: [...state.marked], center: window.testMap?.getCenter(), zoom: window.testMap?.getZoom(), bounds: window.testMap?.getBounds(),
        chosen: [...state.marked].map(id => ({ id, address: state.byId.get(id)?.address, pos: LeakMap.cachedPosition(state.byId.get(id)) })), status: document.querySelector('#mapStatus').textContent,
      })));
      throw error;
    });
    const chosenId = await page.locator("#rows tr.row").nth(2).getAttribute("data-id");
    await page.locator("#rows tr.row").nth(2).locator(".addr").click();
    await page.waitForFunction((id) => state.focusId === id, chosenId);
    await page.waitForSelector("#focusChart .ch-stage svg");
    const focusId = await page.evaluate(() => state.focusId);
    await page.waitForFunction((id) => {
      const pos = LeakMap.cachedPosition(state.byId.get(id));
      const pixel = pos && testMap.latLngToContainerPoint([pos.lat, pos.lng]);
      const size = testMap.getSize();
      return pos && pixel.distanceTo(L.point(size.x / 2, size.y / 2)) <= 3;
    }, focusId);
    await page.evaluate(() => testMap.setView([59.18, 17.8], 12));
    await page.locator(`#rows tr[data-id="${focusId}"] .addr`).click();
    await page.waitForFunction((id) => {
      const pos = LeakMap.cachedPosition(state.byId.get(id));
      const pixel = testMap.latLngToContainerPoint([pos.lat, pos.lng]), size = testMap.getSize();
      return testMap.getZoom() <= 17 && pixel.distanceTo(L.point(size.x / 2, size.y / 2)) <= 3
        && [...state.marked].every(id => { const p = LeakMap.cachedPosition(state.byId.get(id)); return !p || testMap.getBounds().contains([p.lat, p.lng]); });
    }, focusId);
    await page.evaluate(() => { document.querySelector(".table-wrap").scrollTop = 500; });
    const laptop = await measure();
    assert.equal(laptop.overflow, 0, "No horizontal scroll at 1366×768");
    assert.ok(laptop.listRight <= laptop.focusX, "List sits to the left of the map, without overlap");
    assert.ok(laptop.listScroll > 0, "Meter list scrolls in its own container");
    assert.equal(laptop.scrollY, 0, "Scrolling the list leaves the map and page in place");
    assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), "Laptop workspace fits the viewport after marking meters");

    guard.step("sidofält och sortering");
    // Navigation keeps labels visible and never shifts or covers the work area.
    const listBeforeHover = await page.locator(".table-wrap").boundingBox();
    await page.locator("#rail").hover();
    await page.waitForTimeout(200);
    assert.ok((await page.locator("#rail").boundingBox()).width >= 140);
    assert.equal(await page.locator('#rail [data-list="dispatch"] span').isVisible(), true);
    assert.deepEqual(await page.locator(".table-wrap").boundingBox(), listBeforeHover, "Navigation opens without moving the list");
    await page.locator("#search").hover();
    await page.waitForTimeout(200);
    assert.ok((await page.locator("#rail").boundingBox()).width <= 180);

    // Right-click sort links act immediately, including with several rows marked.
    await page.locator("#rows tr.row").first().locator(".addr").click({ button: "right" });
    await page.locator("#contextMenu .menu-sort:not(.menu-decisions) summary").click();
    await page.locator('#contextMenu [data-menu-sort="address"]').click();
    assert.equal(await page.locator("#sort").inputValue(), "address");
    assert.equal(await page.locator("#contextMenu").isVisible(), false);
    assert.equal(await page.evaluate(() => state.marked.size), 2);
    await kit.chooseSort(page, 'suspicion');
    assert.equal(await page.locator('#sortLabel').textContent(), 'Mest misstänkt');
    await kit.chooseSort(page, 'neighbors');
    assert.equal(await page.locator('#sortLabel').textContent(), 'Flera adresser');
    await kit.chooseSort(page, 'kamstrup');
    assert.equal(await page.locator('#sortLabel').textContent(), 'Kamstrups rang');
    assert.equal(await page.locator('#sortMenu').getAttribute('open'), null, 'Choosing a sort closes the menu');
    assert.equal(await page.locator('#selectionBar [data-sort]').count(), 3, 'The map list has three direct numeric sort controls');
    await page.locator('#sortMenu > summary').focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#sortLabel').textContent(), 'Adress', 'Keyboard can choose the last sorting option');
    await kit.chooseSort(page, 'suspicion');
    await page.evaluate(() => document.querySelector(".table-wrap").scrollTop = 500);

    guard.step("breda skärmar");
    // Wide office screens: no max-width, table fills the width, panel bounded.
    const sizes = {};
    for (const [w, h] of [[1920, 1080], [2560, 1440], [3440, 1440]]) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(400);
      const m = sizes[w] = await measure();
      assert.equal(m.overflow, 0, `No horizontal scroll at ${w}×${h}`);
      assert.ok(m.layoutW >= w - 1, `Work area fills ${w}px (no max-width)`);
      assert.ok(m.tableW >= w*.21 && m.tableW <= w*.33, "Office list scales while leaving most space for map and chart");
      assert.ok(m.listRight <= m.focusX, "List never passes underneath map");
      assert.ok(m.railW <= 240, "Rail keeps a reasonable width");
      assert.ok(m.gridH <= h, "Map and chart stay within workspace height");
      assert.equal(m.font, laptop.font, "Text keeps its normal size");
      assert.ok((m.zoom === "1" || m.zoom === "normal") && m.transform === "none", "No zoom or CSS scaling");
      if (w === 1920) await page.screenshot({ path: "test-results/layout-focus-1920.png" });
      assert.equal(m.marked, 2, "Marked meters survive resize");
      assert.equal(m.focusId, focusId, "Selected meter survives resize");
      assert.ok(m.listScroll > 0, "List scroll position is kept");
    }
    assert.ok(sizes[2560].chartW > laptop.chartW, "Chart redraws wider");
    assert.ok(sizes[2560].mapW > laptop.mapW, "Map follows its container");
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator("#focusClose").click();
    await page.waitForTimeout(200);
    const tall = await measure();
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(300);
    const mid = await measure();
    assert.ok(tall.visible > mid.visible, "Taller window shows more meter rows");
    await page.screenshot({ path: "test-results/layout-1920.png" });

    guard.step("kartöversikt");
    // Overview: list scroll must not shift map.
    await page.locator("button[data-view=map]").click();
    assert.ok(await page.locator(".trend-preview svg.spark").first().isVisible(), "Map list shows trend previews");
    await page.locator("#wideList").click();
    const wide = await measure();
    assert.ok(wide.tableW > mid.tableW + 100 && wide.listRight <= wide.focusX && wide.overflow === 0, "Wide list shares the window with the map");
    await page.locator("#wideList").click();
    assert.equal((await measure()).tableW, mid.tableW);
    const overview = await page.locator("#map").boundingBox();
    await page.evaluate(() => document.querySelector(".table-wrap").scrollTop = 800);
    assert.deepEqual(await page.locator("#map").boundingBox(), overview, "Map stays put while list scrolls");
    await page.screenshot({ path: "test-results/layout-map-1920.png" });
    await page.evaluate(() => document.querySelector(".table-wrap").scrollTop = 0);

    // Chart stays a small strip beneath the map on office screens.
    await page.locator("#rows tr.row").nth(0).locator(".addr").click();
    await page.waitForSelector("#focusChart .ch-stage svg");
    const chartBox = await page.locator("#focusChart").boundingBox();
    const mapBox = await page.locator("#map").boundingBox();
    assert.ok(chartBox.height <= 261, "Chart never grows beyond 260px");
    assert.ok(chartBox.x >= mapBox.x + mapBox.width, "Compact inspector sits to the right of the map");
    assert.ok(mapBox.height > chartBox.height, "Map gets most of the workspace");
    await page.locator('#focusChart .ch-stage').click();
    assert.equal(await page.locator('#chartDialog').isVisible(), true, "Compact graph can still be enlarged");
    await page.locator('#chartDialog [data-close]').click();
    await page.locator('[data-chart-action="close"]').click();
    assert.equal(await page.locator('#focusChart').isVisible(), false, "X closes just the compact graph");
    assert.equal(await page.locator('#map').isVisible(), true, "Map remains visible");
    await page.locator('#showFocusChart').click();
    assert.equal(await page.locator('#focusChart').isVisible(), true, "Graph can be restored");

    // 761–1199 px: the compact graph sits beneath the map, and a selected meter
    // never squeezes the map into a strip. The right pane scrolls to the graph.
    for (const [w, h] of [[1024, 768], [1100, 800], [1100, 700], [900, 800]]) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(300);
      await page.evaluate(() => { document.getElementById("focus").scrollTop = 0; });
      const map = await page.locator("#map").boundingBox(), chart = await page.locator("#focusChart").boundingBox();
      const pane = await page.locator("#focus").boundingBox();
      assert.ok(map.height >= 200, `Map keeps a usable height at ${w}×${h} (${Math.round(map.height)} px)`);
      assert.ok(map.y + map.height <= pane.y + pane.height + 1 && pane.y + pane.height <= h + 1, `Whole map is visible without scrolling at ${w}×${h}`);
      assert.ok(chart.y >= map.y + map.height, `Graph sits beneath the map at ${w}×${h}`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, `No horizontal scroll at ${w}×${h}`);
      if (w === 1024) await page.screenshot({ path: "test-results/layout-focus-1024x768.png" });
      await page.locator("#focusChart .ch-stage").scrollIntoViewIfNeeded();
      const stage = await page.locator("#focusChart .ch-stage").boundingBox();
      assert.ok(stage.y >= 0 && stage.y + Math.min(stage.height, 100) <= h, `Graph can be scrolled into view at ${w}×${h}`);
    }
    await page.evaluate(() => { document.getElementById("focus").scrollTop = 0; window.scrollTo(0, 0); });

    guard.step("smalt fönster och telefon");
    // Narrow browser window on a big screen, and phone.
    for (const [w, h] of [[1100, 1440], [390, 844]]) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(300);
      if (w <= 760) await page.evaluate(() => window.LeakField?.setTab("list"));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, `No horizontal scroll at ${w}×${h}`);
      if (w <= 760) assert.ok((await page.locator('#sortMenu > summary').boundingBox()).width >= 180, 'Selected sort remains readable on a phone');
      await page.locator('#sortMenu > summary').click();
      const menu = await page.locator('#sortOptions').boundingBox();
      assert.ok(menu.x >= 0 && menu.x + menu.width <= w && menu.y + menu.height <= h, 'Grouped sort menu fits the viewport');
      await page.locator('#sortMenu > summary').click();
    }
    await page.evaluate(() => LeakApp.setFocus(state.visible[0].id, { scroll: false }));
    await page.waitForSelector("#focusChart .ch-stage svg");
    await page.screenshot({ path: "test-results/layout-phone.png", fullPage: true });
    assert.equal(await page.locator("#focusSplit").count(), 0, "No split divider");
    assert.deepEqual(errors, []);
    console.log(`Layout PASS: rows visible 1920×1080 ${mid.visible}, 2560×1440 ${tall.visible}; table ${Math.round(sizes[3440].tableW)} px at 3440; resize keeps selection and scroll; compact chart below map.`);
  } catch (error) {
    await page.screenshot({ path: "test-results/failure-layout.png", fullPage: true }).catch(() => {});
    throw error;
  } finally {
    guard.step("stänger webbläsaren");
    await browser.close();
    server.close();
    guard.stop();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });


