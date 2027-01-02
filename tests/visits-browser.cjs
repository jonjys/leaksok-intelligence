const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const kit = require('./browser-kit.cjs');
const { buildDailyExports, toCsv } = require('./fixtures/synthetic-exports');

// Besöksutfall med ett tryck: på Idag i fältläget och i mätarens detaljer på
// datorn. Ingen läcka hörd och Ej åtkomst sparas som eget fält utan att ändra
// beslut eller kategori, överlever omladdning, syns i grafen och i Om analysen.
// Läcka hittad öppnar Läcka…-formuläret med besöksdatumet.
const PORT = 4203, URL_ = `http://127.0.0.1:${PORT}/`;
const files = buildDailyExports({ meters: 220, days: 21, end: '2026-12-30' }).map(f => ({ name: f.name, text: toCsv(f.rows) }));

async function open(browser, options, name) {
  const context = await browser.newContext({ timezoneId: 'Europe/Stockholm', ...options });
  context.setDefaultTimeout(8000);
  const page = await context.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.dismiss());
  await kit.routeExternal(page);
  await page.clock.setFixedTime(new Date('2026-12-30T10:00:00+01:00'));
  await page.goto(URL_);
  await kit.unlock(page, name);
  return { context, page, errors };
}
const labelOf = (page, id) => page.evaluate(id => state.labels[id] ? structuredClone(state.labels[id]) : null, id);
const categoryOf = (page, id) => page.evaluate(id => state.byId.get(id)?.category, id);

(async () => {
  const server = await kit.startServer(PORT), browser = await chromium.launch();
  let guard = null;
  try {
    // ---------- telefon: Idag ----------
    const phone = await open(browser, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, 'Besok');
    let page = phone.page;
    guard = await kit.watchdog(page, 'visits-browser');
    guard.step('import på telefon');
    await kit.importFiles(page, files);
    await page.waitForFunction(() => state.meters.length > 100);
    const card = page.locator('#today .today-card[data-meter]').first();
    await card.locator('.visit-box').waitFor();
    const id = await card.getAttribute('data-meter');
    const before = await labelOf(page, id), category = await categoryOf(page, id);
    assert.equal(await card.locator('.visit-last').textContent(), 'Inget besök registrerat');

    guard.step('Ingen läcka hörd med ett tryck');
    await card.locator('[data-visit="no_leak"]').tap();
    let label = await labelOf(page, id);
    assert.deepEqual(label.visits.map(v => [v.date, v.outcome]), [['2026-12-30', 'no_leak']]);
    assert.equal(label.type, before?.type, 'beslutet ändras inte');
    assert.equal(await categoryOf(page, id), category, 'kategorin ändras inte');
    await page.locator('#toast').getByText('Ingen läcka hörd').waitFor();
    const again = page.locator(`#today .today-card[data-meter="${id}"]`);
    assert.match(await again.locator('.visit-last').textContent(), /Senaste besök 30 dec\.? · Ingen läcka hörd/);

    guard.step('Ej åtkomst med annat datum');
    await again.locator('[data-visit-date]').fill('2026-12-28');
    await again.locator('[data-visit="no_access"]').tap();
    label = await labelOf(page, id);
    assert.deepEqual(label.visits.map(v => [v.date, v.outcome]), [['2026-12-28', 'no_access'], ['2026-12-30', 'no_leak']]);
    assert.match(await page.locator(`#today .today-card[data-meter="${id}"] .visit-last`).textContent(), /Ingen läcka hörd · 2 besök/);

    guard.step('framtida datum avvisas');
    await page.locator(`#today .today-card[data-meter="${id}"] [data-visit-date]`).evaluate(el => { el.removeAttribute('max'); el.value = '2027-01-05'; });
    await page.locator(`#today .today-card[data-meter="${id}"] [data-visit="no_leak"]`).tap();
    await page.locator('#toast').getByText('framtiden').waitFor();
    assert.equal((await labelOf(page, id)).visits.length, 2);

    guard.step('ångra med toasten');
    await page.locator(`#today .today-card[data-meter="${id}"] [data-visit-date]`).fill('2026-12-29');
    await page.locator(`#today .today-card[data-meter="${id}"] [data-visit="no_access"]`).tap();
    assert.equal((await labelOf(page, id)).visits.length, 3);
    await page.locator('#toast [data-undo]').tap();
    await page.waitForFunction(id => state.labels[id].visits.length === 2, id);

    guard.step('sparas över omladdning');
    await page.waitForTimeout(400);
    await page.reload();
    await kit.unlock(page, null);
    await page.waitForFunction(() => state.meters.length > 100 && !state.importing);
    assert.equal((await labelOf(page, id)).visits.length, 2, 'besöken finns kvar efter omladdning');

    guard.step('grafen visar besöken');
    await page.evaluate(id => LeakApp.openChart(id), id);
    await page.locator('#chartDialogChart .ch-visit').first().waitFor();
    assert.equal(await page.locator('#chartDialogChart .ch-visit').count(), 2);
    assert.equal(await page.locator('#chartDialogDetail .visit-box').count(), 1, 'besöksrutan finns i detaljerna');
    await page.locator('#chartDialog [data-close]').first().click();

    guard.step('Läcka hittad öppnar Läcka… med besöksdatumet');
    const second = await page.locator('#today .today-card[data-meter]').nth(1).getAttribute('data-meter');
    const box2 = page.locator(`#today .today-card[data-meter="${second}"] .visit-box`);
    await box2.locator('[data-visit-date]').fill('2026-12-29');
    await box2.locator('[data-visit="leak_found"]').tap();
    await page.locator('#decisionDialog[open]').waitFor();
    assert.equal(await page.locator('#decisionTitle').textContent(), 'Konstaterad läcka');
    assert.equal(await page.locator('#decisionFields input[name="confirmedDate"]').inputValue(), '2026-12-29');
    assert.deepEqual((await labelOf(page, second)).visits.map(v => v.outcome), ['leak_found'], 'besöket sparas direkt');
    await page.locator('#decisionFields input[name="lineType"][value="SV"]').check({ force: true });
    await page.locator('#decisionSave').click();
    await page.waitForFunction(id => state.labels[id]?.type === 'leak', second);
    const leak = await labelOf(page, second);
    assert.equal(leak.confirmedDate, '2026-12-29');
    assert.deepEqual(leak.visits.map(v => v.outcome), ['leak_found'], 'beslutet behåller besöket');
    assert.deepEqual(phone.errors, []);
    guard.stop();
    await phone.context.close();

    // ---------- dator: detaljer, graf, Om analysen ----------
    const desk = await open(browser, { viewport: { width: 1280, height: 900 } }, 'Kontor');
    page = desk.page;
    guard = await kit.watchdog(page, 'visits-browser dator');
    guard.step('import på dator');
    await kit.importFiles(page, files);
    await page.waitForFunction(() => state.meters.length > 100);
    const did = await page.evaluate(() => [...state.meters].sort((a, b) => b.priority - a.priority)[0].id);
    const dcat = await categoryOf(page, did);
    await page.evaluate(id => LeakApp.openChart(id), did);
    const dbox = page.locator('#chartDialogDetail .visit-box');
    await dbox.waitFor();
    assert.equal(await page.locator('#chartDialogChart .ch-visit').count(), 0);
    await dbox.locator('[data-visit="no_leak"]').click();
    await page.locator('#chartDialogChart .ch-visit.v-no_leak').waitFor();
    assert.match(await page.locator('#chartDialogChart .ch-visit text').textContent(), /Ingen läcka hörd/);
    assert.match(await page.locator('#chartDialogDetail .visit-last').textContent(), /Ingen läcka hörd/);
    assert.equal(await categoryOf(page, did), dcat);

    guard.step('Om analysen sammanfattar besöken');
    await page.locator('#chartDialog [data-close]').first().click();
    await page.evaluate(() => document.querySelector('#infoMenu [data-info="rules"]').click());
    await page.locator('#rulesDialog .visit-summary').waitFor();
    assert.match(await page.locator('#rulesDialog .visit-summary').textContent(), /1 besök på 1 mätare: 0 Läcka hittad · 1 Ingen läcka hörd · 0 Ej åtkomst/);
    await page.locator('#rulesDialog [data-close]').click();

    guard.step('ta bort senaste besöket');
    await page.evaluate(id => LeakApp.openChart(id), did);
    await page.locator('#chartDialogDetail [data-visit-undo]').click();
    await page.waitForFunction(id => !state.labels[id]?.visits, did);
    assert.equal(await page.locator('#chartDialogChart .ch-visit').count(), 0);
    assert.equal(await page.locator('#chartDialogDetail .visit-last').textContent(), 'Inget besök registrerat');
    assert.deepEqual(desk.errors, []);
    guard.stop();
    console.log('visits-browser: ok');
  } finally {
    guard?.stop();
    await browser.close();
    server.close();
  }
})().catch((error) => { console.error(error); process.exit(1); });
