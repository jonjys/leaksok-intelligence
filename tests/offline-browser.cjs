const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const kit = require('./browser-kit.cjs');
const { buildDailyExports, toCsv } = require('./fixtures/synthetic-exports');

// Installera och offline på riktigt: service workern sparar appen och
// biblioteken, appen startar och importerar Excel utan nät, Offline syns,
// Installera erbjuds en gång på telefon, en ny version sägs till i stället
// för att ladda om, och en export som delas till appen importeras.
const PORT = 4201, URL_ = `http://127.0.0.1:${PORT}/`;
const index = fs.readFileSync(path.join(kit.root, 'index.html'), 'utf8');
const stamp = index.match(/src\/offline\.js\?v=([^"']+)/)[1];
let published = index;

(async () => {
  const server = await kit.startServer(PORT, {
    // Sidan som "publicerad": byts mot en ny version mitt i testet.
    '/': (req, res) => { res.setHeader('Content-Type', 'text/html'); res.end(published); },
  });
  const browser = await chromium.launch();
  let guard = null;
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Europe/Stockholm' });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.dismiss());
    await kit.routeExternal(page);
    guard = await kit.watchdog(page, 'offline-browser');
    // Efter upplåsning analyseras historiken ett ögonblick senare.
    const reopen = async (meters) => {
      await kit.unlock(page, null);
      await page.waitForFunction((n) => state.meters.length === n && !state.importing, meters, { timeout: 30000 });
    };

    guard.step('service worker och manifest');
    await page.goto(URL_);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(async () => {
      const cache = await caches.open('leaksok-app-v1');
      const keys = (await cache.keys()).map(r => r.url);
      return keys.some(u => u.endsWith('/')) && keys.some(u => /src\/app\.js\?v=/.test(u)) && keys.some(u => u.includes('cdn.sheetjs.com')) && keys.some(u => u.includes('leaflet.js'));
    }, null, { timeout: 30000, polling: 250 });
    const cdp = await context.newCDPSession(page);
    const manifest = await cdp.send('Page.getAppManifest');
    assert.deepEqual(manifest.errors, [], 'manifestet läses utan fel');
    const installability = (await cdp.send('Page.getInstallabilityErrors')).installabilityErrors.map(e => e.errorId);
    assert.deepEqual(installability.filter(id => id !== 'in-incognito'), [], `installerbar: ${installability}`);
    assert.equal(await page.locator('#netChip').isHidden(), true, 'uppkopplad: ingen Offline-skylt');

    guard.step('importera med nät');
    await kit.unlock(page, 'Offline');
    const days = buildDailyExports({ meters: 60, days: 4, end: '2026-12-20' });
    await kit.importFiles(page, days.slice(0, 3).map(f => ({ name: f.name, text: toCsv(f.rows) })));
    const before = await page.evaluate(() => ({ files: state.files.length, meters: state.meters.length }));
    assert.equal(before.files, 3);

    guard.step('installera erbjuds en gång på telefon');
    assert.equal(await page.evaluate(() => document.body.classList.contains('can-install')), false);
    const offerInstall = () => page.evaluate(() => {
      const event = new Event('beforeinstallprompt', { cancelable: true });
      event.prompt = () => { window.__prompted = (window.__prompted || 0) + 1; return Promise.resolve(); };
      event.userChoice = Promise.resolve({ outcome: 'accepted' });
      dispatchEvent(event);
      return event.defaultPrevented;
    });
    assert.equal(await offerInstall(), true, 'webbläsarens egen ruta ersätts av appens');
    await page.locator('#appNotice').getByText('Lägg LeakSök på hemskärmen').waitFor();
    await page.locator('#appNotice [data-notice="install"]').click();
    await page.waitForFunction(() => window.__prompted === 1);
    assert.equal(await page.evaluate(() => document.body.classList.contains('can-install')), false, 'en prompt kan bara visas en gång');
    await offerInstall();
    assert.equal(await page.locator('#appNotice').isHidden(), true, 'tipset visas bara en gång per enhet');
    await page.locator('#fieldNav [data-tab="more"]').click();
    await page.locator('#fieldMore [data-more="install"]').click();
    await page.waitForFunction(() => window.__prompted === 2);
    assert.equal(await page.locator('#fieldMore').isHidden(), true);

    guard.step('ny sidladdning går genom service workern');
    await page.reload();
    assert.equal(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), true);
    await reopen(before.meters);
    assert.deepEqual(await page.evaluate(() => ({ files: state.files.length, meters: state.meters.length })), before);

    guard.step('utan nät: appen startar, data finns kvar, Excel kan importeras');
    await context.setOffline(true);
    await page.reload();
    await reopen(before.meters);
    assert.deepEqual(await page.evaluate(() => ({ files: state.files.length, meters: state.meters.length })), before, 'samma data utan nät');
    // Webbläsaren kan säga "uppkopplad" fast inget svarar (svag täckning):
    // appen frågar själv och visar Offline ändå.
    await page.locator('#netChip').waitFor({ state: 'visible', timeout: 15000 });
    await page.locator('#appNotice').getByText('Kartbilder, adressök, rutt och AI väntar på nät').waitFor();
    assert.equal(await page.evaluate(() => typeof XLSX === 'object' && typeof L === 'object'), true, 'Excel-läsaren och kartan från cachen');
    const offlineImport = await page.evaluate(async (rows) => {
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'Export');
      const bytes = XLSX.write(book, { type: 'array', bookType: 'xlsx' });
      const file = new File([bytes], 'Leak Detector 2026-12-20.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      return LeakApp.handleFiles([file]);
    }, days[3].rows);
    assert.equal(offlineImport.added, 1, 'Excel importeras utan nät');
    assert.equal(await page.evaluate(() => state.files.length), 4);

    guard.step('nätet tillbaka');
    await context.setOffline(false);
    // "online" kommer inte alltid; appen frågar då själv var 15:e sekund.
    await page.evaluate(() => LeakOffline.recheck());
    await page.locator('#appNotice').getByText('Ansluten igen').waitFor();
    assert.equal(await page.locator('#netChip').isHidden(), true);
    assert.equal(await page.evaluate(() => document.body.classList.contains('is-offline')), false);

    guard.step('ny version: säg till, ladda inte om mitt i en import');
    published = index.replaceAll(`?v=${stamp}`, '?v=ny-version');
    await page.evaluate(() => LeakOffline.check(true));
    await page.locator('#appNotice').getByText('En ny version av LeakSök finns').waitFor();
    await page.evaluate(() => { state.importing = true; });
    await page.locator('#appNotice [data-notice="reload"]').click();
    await page.locator('#appNotice').getByText('Vänta tills importen är klar').waitFor();
    assert.equal(await page.evaluate(() => LeakOffline.version), stamp, 'ingen omladdning under import');
    await page.evaluate(() => { state.importing = false; });
    await Promise.all([page.waitForEvent('load'), page.locator('#appNotice [data-notice="reload"]').click()]);
    assert.equal(await page.evaluate(() => LeakOffline.version), 'ny-version');
    await reopen(before.meters);
    assert.equal(await page.evaluate(() => state.files.length), 4, 'data kvar efter uppdatering');
    // Cachen har nya versionens filer och behåller den förra (en sida som
    // laddas från cachen under bytet får sina egna filer).
    await page.waitForFunction(async (old) => {
      const keys = (await (await caches.open('leaksok-app-v1')).keys()).map(r => r.url);
      return keys.some(u => u.endsWith('src/app.js?v=ny-version')) && keys.some(u => u.endsWith(`src/app.js?v=${old}`));
    }, stamp, { timeout: 20000, polling: 250 });
    const cached = await page.evaluate(async () => (await (await caches.open('leaksok-app-v1')).keys()).map(r => r.url));
    assert.equal(cached.some(u => u.includes('/api/')), false, 'API-svar sparas aldrig');

    guard.step('Dela → LeakSök');
    const shared = days[3].rows.map(r => r.slice());
    for (const row of shared.slice(1)) row[3] = String(row[3]).replace('2026-12-20', '2026-12-21');
    await page.evaluate(() => {
      const form = document.createElement('form');
      form.method = 'post'; form.enctype = 'multipart/form-data'; form.action = './?share-target';
      form.innerHTML = '<input type="file" name="exports" multiple>';
      form.id = 'shareForm';
      document.body.append(form);
    });
    await page.locator('#shareForm input').setInputFiles({ name: 'Leak Detector 2026-12-21', mimeType: 'text/csv', buffer: Buffer.from(toCsv(shared)) });
    await Promise.all([page.waitForURL(/shared=1/), page.evaluate(() => document.getElementById('shareForm').submit())]);
    await page.waitForFunction(() => !location.search.includes('shared'), null, { timeout: 10000 });
    await kit.unlock(page, null);
    await page.waitForFunction(() => state.files.length === 5 && !state.importing, null, { timeout: 30000 });
    await page.locator('#appNotice').getByText('1 export togs emot via Dela').waitFor();
    const left = await page.evaluate(async () => (await (await caches.open('leaksok-share')).keys()).length);
    assert.equal(left, 0, 'delade filer tas bort efter import');

    assert.deepEqual(errors, []);
    console.log('offline browser test passed');
  } finally {
    guard?.stop();
    await browser.close();
    server.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
