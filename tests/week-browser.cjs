const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const kit = require('./browser-kit.cjs');
const { buildDailyExports, toCsv } = require('./fixtures/synthetic-exports');

// Veckorapporten i appen: öppnas från Mer på dator och telefon, visar förra
// arbetsveckan med samma siffror som LeakWeekReport räknar, byter vecka,
// sparar Excel som SheetJS kan läsa, skriver bara ut rapporten (PDF) och
// öppnar grafen från en adress.
const PORT = 4202, URL_ = `http://127.0.0.1:${PORT}/`;

(async () => {
  const server = await kit.startServer(PORT), browser = await chromium.launch();
  let guard = null;
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Europe/Stockholm', acceptDownloads: true });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.dismiss());
    await kit.routeExternal(page);
    guard = await kit.watchdog(page, 'week-browser');

    guard.step('tom arbetsyta');
    await page.clock.setFixedTime(new Date('2026-12-23T09:00:00+01:00'));
    await page.goto(URL_);
    await kit.unlock(page, 'Vecka');
    await page.evaluate(() => LeakWeekUI.open());
    await page.locator('#weekDialog').getByText('Importera exporter först').waitFor();
    await page.locator('#weekDialog [data-close]').click();

    guard.step('import och beslut under vecka 52');
    const files = buildDailyExports({ meters: 140, days: 21, end: '2026-12-23' });
    await kit.importFiles(page, files.map(f => ({ name: f.name, text: toCsv(f.rows) })));
    await page.waitForFunction(() => state.meters.length > 100 && !state.importing);
    const picked = await page.evaluate(() => {
      const sorted = [...state.meters].sort((a, b) => (b.priority || 0) - (a.priority || 0));
      return { dispatch: sorted[0].id, leak: sorted[1].id, watch: sorted[2].id, address: sorted[0].address };
    });
    await page.evaluate(p => { LeakApp.applyDecision([p.watch], 'interesting'); LeakApp.applyDecision([p.dispatch], 'manual_dispatch'); }, picked);
    await page.clock.setFixedTime(new Date('2026-12-24T10:00:00+01:00'));
    await page.evaluate(p => LeakApp.applyDecision([p.leak], 'leak', { confirmedDate: '2026-12-22', lineType: 'SV' }), picked);

    guard.step('öppnas från Mer och visar förra arbetsveckan');
    await page.clock.setFixedTime(new Date('2026-12-30T10:00:00+01:00'));
    await page.locator('#infoMenu > summary').click();
    await page.locator('#infoMenu [data-info="week"]').click();
    await page.locator('#weekDialog .week-summary').waitFor();
    assert.equal(await page.locator('#infoMenu').evaluate(d => d.open), false, 'menyn stängs');
    assert.equal(await page.locator('#weekSelect').inputValue(), '2026-V52', 'förra arbetsveckan är förvald');
    const expected = await page.evaluate(() => {
      const week = LeakWeekReport.weeks({ files: state.files, labels: state.labels, now: new Date() }).find(w => w.key === '2026-V52');
      const r = LeakWeekReport.compute({ week, meters: state.meters, labels: state.labels, files: state.files, onsetOf: LeakApp.onsetOf, selfCheck: state.selfCheck, latestExport: state.latestExport, now: new Date() });
      return { summary: LeakWeekReport.summary(r), decisions: r.decisions.length, confirmed: r.confirmed.length, signals: r.signals.length, exportDays: r.exportDays.length };
    });
    assert.equal(await page.locator('#weekDialog .week-summary').textContent(), expected.summary);
    assert.equal(expected.decisions, 3, 'Bevaka, Åk ut och Konstaterad läcka');
    assert.equal(expected.confirmed, 1);
    assert.equal(expected.exportDays, 3, 'mån–ons 21–23 dec');
    const tiles = await page.locator('#weekDialog .week-tile b').allTextContents();
    assert.equal(tiles[0], '3/5');
    assert.equal(tiles[1], String(expected.signals));
    assert.equal(tiles[2], '1', 'ett Åk ut-beslut');
    assert.equal(tiles[3], '1', 'en konstaterad läcka');
    const decisionRows = await page.locator('#weekDialog section:has(h3:text("Beslut")) tbody tr').count();
    assert.equal(decisionRows, 3);
    await page.locator('#weekDialog section:has(h3:text("Beslut"))').getByText(picked.address).first().waitFor();
    assert.match(await page.locator('#weekDialog .week-facts').textContent(), /Läget vid senaste export/);

    guard.step('byt vecka');
    await page.locator('#weekSelect').selectOption('2026-V51');
    await page.locator('#weekDialog .week-summary').getByText('Vecka 51').waitFor();
    assert.match(await page.locator('#weekDialog section:has(h3:text("Beslut"))').textContent(), /Inga beslut den här veckan/);
    await page.locator('#weekSelect').selectOption('2026-V52');
    await page.locator('#weekDialog .week-summary').getByText('Vecka 52').waitFor();

    guard.step('Excel');
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#weekDialog [data-week="excel"]').click()]);
    assert.equal(download.suggestedFilename(), 'Leaksok-Veckorapport-2026-V52.xlsx');
    const book = await page.evaluate(async () => {
      const bytes = await LeakXlsx.write(LeakWeekReport.workbook(LeakWeekUI.report(), { categoryLabel: c => LeakEngine.CATEGORY[c]?.label || c }));
      const wb = XLSX.read(bytes, { type: 'array' });
      const rows = XLSX.utils.sheet_to_json(wb.Sheets['Beslut'], { header: 1 });
      return { sheets: wb.SheetNames, title: wb.Sheets.Vecka.A1.v, decisions: rows.length - 1, header: rows[0] };
    });
    assert.deepEqual(book.sheets, ['Vecka', 'Nya signaler', 'Beslut', 'Läckor och lagningar']);
    assert.match(book.title, /VECKORAPPORT · VECKA 52/);
    assert.equal(book.decisions, 3);
    assert.deepEqual(book.header, ['Tid', 'Adress', 'Serienummer', 'Beslut']);

    guard.step('utskrift visar bara rapporten');
    await page.evaluate(() => { window.__printed = []; window.print = () => window.__printed.push({ cls: document.body.classList.contains('print-week'), title: document.title }); });
    const title = await page.title();
    await page.locator('#weekDialog [data-week="print"]').click();
    const printed = await page.evaluate(() => window.__printed);
    assert.deepEqual(printed, [{ cls: true, title: 'LeakSök veckorapport 2026-V52' }]);
    await page.evaluate(() => dispatchEvent(new Event('afterprint')));
    assert.equal(await page.title(), title, 'titeln återställs');
    assert.equal(await page.evaluate(() => document.body.classList.contains('print-week')), false);
    await page.evaluate(() => LeakWeekUI.printMode(true));
    assert.equal(await page.evaluate(() => document.getElementById('weekDialog').open), true, 'dialogen är kvar under utskrift');
    await page.emulateMedia({ media: 'print' });
    const printView = await page.evaluate(() => ({
      topbar: getComputedStyle(document.querySelector('.topbar')).display,
      actions: getComputedStyle(document.querySelector('#weekDialog .week-actions')).display,
      report: getComputedStyle(document.querySelector('#weekDialog .week-report')).display,
      position: getComputedStyle(document.getElementById('weekDialog')).position,
    }));
    assert.deepEqual(printView, { topbar: 'none', actions: 'none', report: 'grid', position: 'static' });
    const pdf = await page.pdf({ format: 'A4', printBackground: true });
    if (process.env.WEEK_PDF) require('node:fs').writeFileSync(process.env.WEEK_PDF, pdf);
    assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
    assert.ok(pdf.length > 8000, `PDF ${pdf.length} byte`);
    // En lång rapport delas på flera sidor.
    await page.evaluate(() => { const body = document.querySelector('#weekDialog section:last-of-type tbody'); const rows = body.innerHTML; body.innerHTML = rows.repeat(60); });
    const long = await page.pdf({ format: 'A4', printBackground: true });
    const pages = (long.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length;
    assert.ok(pages >= 3, `lång rapport på flera sidor (${pages})`);
    await page.emulateMedia({ media: 'screen' });
    await page.evaluate(() => LeakWeekUI.printMode(false));
    assert.equal(await page.evaluate(() => document.getElementById('weekDialog').matches(':modal')), true, 'modal igen efter utskrift');
    await page.evaluate(() => LeakWeekUI.open());

    guard.step('adressen öppnar grafen');
    await page.locator('#weekDialog section:has(h3:text("Beslut")) [data-week-meter]').first().click();
    await page.waitForFunction(() => document.getElementById('chartDialog').open);
    await page.locator('#chartDialog [data-close]').first().click();
    await page.locator('#weekDialog [data-close]').click();

    guard.step('telefon: Mer → Veckorapport fyller skärmen');
    const phoneContext = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, timezoneId: 'Europe/Stockholm' });
    const phone = await phoneContext.newPage();
    phone.on('pageerror', e => errors.push(e.message));
    await kit.routeExternal(phone);
    await phone.clock.setFixedTime(new Date('2026-12-23T09:00:00+01:00'));
    await phone.goto(URL_);
    await kit.unlock(phone, 'Telefon');
    // Bara vecka 52 (pågår): den är då den enda och förvald.
    await kit.importFiles(phone, files.slice(-3).map(f => ({ name: f.name, text: toCsv(f.rows) })));
    await phone.waitForFunction(() => state.meters.length > 100 && !state.importing && state.files.length === 3);
    await phone.locator('#fieldNav [data-tab="more"]').tap();
    await phone.locator('#fieldMore [data-more="week"]').tap();
    await phone.locator('#weekDialog .week-summary').waitFor();
    assert.equal(await phone.locator('#weekSelect').inputValue(), '2026-V52', 'pågående vecka förvald när ingen annan finns');
    assert.match(await phone.locator('#weekSelect option:checked').textContent(), /pågår/);
    const layout = await phone.evaluate(() => {
      const d = document.getElementById('weekDialog'), r = d.getBoundingClientRect();
      const tiles = [...d.querySelectorAll('.week-tile')].map(t => t.getBoundingClientRect());
      const buttons = [...d.querySelectorAll('.week-actions button')].map(b => b.getBoundingClientRect().height);
      return { width: Math.round(r.width), overflow: d.scrollWidth - d.clientWidth, cols: new Set(tiles.map(t => Math.round(t.left))).size, minButton: Math.min(...buttons) };
    });
    assert.equal(layout.width, 390);
    assert.ok(layout.overflow <= 1, `ingen sidledsrullning (${layout.overflow})`);
    assert.equal(layout.cols, 2, 'två block i bredd');
    assert.ok(layout.minButton >= 44, `knappar minst 44 px (${layout.minButton})`);
    await phoneContext.close();

    assert.deepEqual(errors, []);
    console.log('week browser test passed');
  } finally {
    guard?.stop();
    await browser.close();
    server.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
