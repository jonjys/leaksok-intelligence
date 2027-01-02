const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const kit = require('./browser-kit.cjs');
const { buildDailyExports, toCsv } = require('./fixtures/synthetic-exports');

// Visningsläget (?visning) och LeakSök × Kamstrup. Visningen startar utan
// profil, importerar påhittade exporter, visar kartan från ett påhittat
// adressregister, frågar varken adressregistret eller AI och rör aldrig den
// riktiga profilens beslut i localStorage. LeakSök × Kamstrup visar samma
// grupper som listorna, på dator och telefon.
const PORT = 4204, URL_ = `http://127.0.0.1:${PORT}/`;

(async () => {
  const server = await kit.startServer(PORT), browser = await chromium.launch();
  let guard = null;
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Stockholm' });
    context.setDefaultTimeout(10000);
    const page = await context.newPage(), errors = [], calls = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => d.dismiss());
    await kit.routeExternal(page);
    await page.route('**/api/addresses', (route) => { calls.push('addresses'); return route.fulfill({ status: 500, body: '' }); });
    await page.route('**/api/ai-review', (route) => { calls.push('ai'); return route.fulfill({ status: 500, body: '' }); });
    guard = await kit.watchdog(page, 'demo-browser');

    guard.step('riktig profil med ett beslut finns på enheten');
    await page.clock.setFixedTime(new Date('2027-01-05T10:00:00+01:00'));
    await page.goto(URL_);
    await page.evaluate(() => localStorage.setItem('leaksok-intelligence-labels', JSON.stringify({ '123': { type: 'interesting', at: '2027-01-01T10:00:00Z' } })));
    assert.equal(await page.locator('#profileDialog .demo-link').getAttribute('href'), './?visning', 'länk från inloggningen');
    const before = await page.evaluate(() => JSON.stringify(Object.entries(localStorage).sort()));

    guard.step('visningsläget startar utan profil');
    await page.goto(`${URL_}?visning`);
    await page.waitForFunction(() => document.body.dataset.demoReady === '1', null, { timeout: 60000 });
    assert.equal(await page.locator('#profileDialog').evaluate((d) => d.open), false);
    assert.match(await page.locator('.demo-banner').textContent(), /Visningsläge.*Påhittad stad.*Inget sparas/);
    const s = await page.evaluate(() => ({ meters: state.meters.length, files: state.files.length, labels: Object.keys(state.labels), trip: state.tripList.length, dispatch: state.meters.filter((m) => m.category === 'dispatch').length }));
    assert.equal(s.files, 80); assert.ok(s.meters > 250); assert.ok(s.dispatch >= 3); assert.equal(s.trip, 3);
    assert.ok(!s.labels.includes('123'), 'den riktiga profilens beslut läses inte in');
    assert.match(await page.locator('#importStatus').textContent(), /Visningsläge · 80 påhittade exporter/);

    guard.step('kartan visar alla påhittade mätare utan kommunens adressregister');
    await page.locator('.view-toggle button[data-view="map"]').click();
    await page.waitForFunction(() => /271 av 271 på kartan|(\d+) av \1 på kartan/.test(document.getElementById('mapStatus')?.textContent || ''), null, { timeout: 20000 });
    assert.ok(await page.locator('#map .leaflet-interactive').count() > 100, 'punkter på kartan');

    guard.step('beslut i visningen sparas inte');
    const id = await page.evaluate(() => state.meters.find((m) => m.category === 'suspect_auto').id);
    await page.evaluate((id) => LeakApp.applyDecision([id], 'interesting'), id);
    await page.evaluate(() => document.querySelector('#infoMenu [data-info="backup"]').click());
    await page.locator('#toast').getByText('Visningsläge: inget sparas').waitFor();
    assert.equal(await page.evaluate(() => JSON.stringify(Object.entries(localStorage).filter(([k]) => !/view|wide|list/i.test(k)).sort())),
      JSON.stringify(JSON.parse(before).filter(([k]) => !/view|wide|list/i.test(k))), 'localStorage är oförändrat');
    assert.deepEqual(calls, [], 'varken adressregister eller AI anropades');

    guard.step('LeakSök × Kamstrup från Mer');
    await page.locator('#infoMenu > summary').click();
    assert.equal(await page.locator('#infoMenu [data-info="demo"]').textContent(), 'Avsluta visningsläge');
    await page.locator('#infoMenu [data-info="kamstrup"]').click();
    await page.locator('#kamstrupDialog .kx-groups').waitFor();
    const expected = await page.evaluate(() => {
      const r = LeakKamstrupCompare.compare({ meters: state.meters, files: state.files, onsetOf: LeakApp.onsetOf, inScope: LeakApp.inArea });
      return { both: r.both.length, onlyL: r.onlyLeakSok.length, onlyK: r.onlyKamstrup.length, leads: r.leads.length, headline: LeakKamstrupCompare.headline(r),
        lists: { k_both: state.meters.filter((m) => LeakApp.inList(m, 'k_both')).length, k_leaksok: state.meters.filter((m) => LeakApp.inList(m, 'k_leaksok')).length } };
    });
    assert.ok(expected.both >= 3 && expected.onlyL >= 2 && expected.onlyK >= 2 && expected.leads >= 3, JSON.stringify(expected));
    assert.equal(await page.locator('#kamstrupDialog .kx-headline').textContent(), expected.headline);
    assert.deepEqual(await page.locator('#kamstrupDialog .kx-group b').allTextContents(), [String(expected.onlyL), String(expected.both), String(expected.onlyK)]);
    assert.equal(await page.locator('#kamstrupDialog .kx-lead tbody tr').count(), Math.min(12, expected.leads));
    assert.equal(expected.lists.k_both, expected.both, 'listan Båda ser har samma antal');
    assert.equal(expected.lists.k_leaksok, expected.onlyL);

    guard.step('en grupp öppnar sin lista');
    await page.locator('#kamstrupDialog [data-kx-list="k_both"]').click();
    await page.waitForFunction(() => state.list === 'k_both');
    assert.equal(await page.locator('#kamstrupDialog').evaluate((d) => d.open), false);
    assert.equal(await page.evaluate(() => state.visible.length), expected.both);

    guard.step('adressen i försprångstabellen öppnar grafen');
    await page.evaluate(() => LeakKamstrupUI.open());
    await page.locator('#kamstrupDialog [data-kx-meter]').first().click();
    await page.locator('#chartDialog[open]').waitFor();
    await page.locator('#chartDialog [data-close]').first().click();
    assert.equal(await page.locator('#kamstrupDialog').evaluate((d) => d.open), true, 'jämförelsen ligger kvar under grafen');
    await page.locator('#kamstrupDialog [data-close]').click();

    guard.step('Avsluta går tillbaka till den riktiga arbetsytan');
    await page.locator('.demo-banner [data-info="demo"]').click();
    await page.waitForURL((u) => !u.search.includes('visning'));
    await page.locator('#profileDialog[open]').waitFor();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('leaksok-intelligence-labels'))['123'].type), 'interesting');
    assert.deepEqual(errors, []);
    guard.stop();
    await context.close();

    // ---------- telefon: Mer och kartan ----------
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: 'Europe/Stockholm' });
    phone.setDefaultTimeout(10000);
    const p = await phone.newPage(), perr = [];
    p.on('pageerror', (e) => perr.push(e.message));
    await kit.routeExternal(p);
    guard = await kit.watchdog(p, 'demo-browser telefon');
    guard.step('telefon: visning och karta');
    await p.goto(`${URL_}?visning`);
    await p.waitForFunction(() => document.body.dataset.demoReady === '1', null, { timeout: 60000 });
    await p.locator('#fieldNav [data-tab="map"]').tap();
    await p.waitForTimeout(600);
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 390, 'ingen vågrät rullning');
    const mapHeight = await p.locator('#map').evaluate((el) => el.getBoundingClientRect().height);
    assert.ok(mapHeight >= 420, `kartan är hög på telefon (${mapHeight})`);
    guard.step('telefon: LeakSök × Kamstrup från Mer');
    await p.locator('#fieldNav [data-tab="more"]').tap();
    assert.equal(await p.locator('[data-more="demo"]').textContent(), 'Avsluta visningsläge');
    await p.locator('[data-more="kamstrup"]').tap();
    await p.locator('#kamstrupDialog .kx-groups').waitFor();
    await p.locator('#kamstrupDialog [data-kx-list="k_leaksok"]').tap();
    await p.waitForFunction(() => state.list === 'k_leaksok' && LeakField.tab === 'list');
    assert.deepEqual(perr, []);
    guard.stop();
    await phone.close();
    console.log('demo-browser: ok');
  } finally {
    guard?.stop();
    await browser.close();
    server.close();
  }
})().catch((error) => { console.error(error); process.exit(1); });
