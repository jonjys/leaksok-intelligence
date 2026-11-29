const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const kit = require('./browser-kit.cjs');
const { buildDailyExports, toCsv } = require('./fixtures/synthetic-exports.js');

// Data som inte får gå förlorad eller dubbleras: återställning till automatisk
// bedömning, säkerhetskopia mot kompletterad export, LeakSöks egen Excel och
// Windows-1252-CSV.
(async () => {
  const server = await kit.startServer(4196);
  const browser = await chromium.launch();
  const restore = async (page, text) => {
    await page.locator('#backupInput').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(text) });
    await page.waitForSelector('#restoreDialog[open]'); await page.locator('#restoreApply').click();
    await page.waitForFunction(() => !state.importing && !document.getElementById('restoreDialog').open);
  };
  try {
    const exports = buildDailyExports({ meters: 60, days: 6 });
    const csv = exports.map(f => ({ name: f.name, text: toCsv(f.rows) }));
    let backupAfterReset;
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', e => errors.push(e.message)); await kit.routeExternal(page);
      await page.goto('http://127.0.0.1:4196/'); await kit.unlock(page, 'Data', '1234');
      await kit.importFiles(page, csv);
      assert.equal(await page.evaluate(() => state.files.length), 6);

      // 1. Automatisk bedömning efter ett beslut står sig mot en äldre säkerhetskopia.
      const id = '20000000';
      await page.evaluate(id => LeakApp.applyDecision([id], 'leak', { confirmedDate: '2026-09-28' }), id);
      const withLeak = await page.evaluate(() => LeakBackup.stringify(state));
      await page.evaluate(id => LeakApp.applyDecision([id], 'auto'), id);
      assert.notEqual(await page.evaluate(id => state.byId.get(id).category, id), 'confirmed');
      await restore(page, withLeak);
      assert.equal(await page.evaluate(id => state.labels[id].type, id), undefined, 'Återställningen behåller automatisk bedömning');
      assert.notEqual(await page.evaluate(id => state.byId.get(id).category, id), 'confirmed');

      // 2. En export som kompletterats med infokod efter säkerhetskopian får
      // inte en gammal kopia bredvid sig när kopian återställs.
      const beforeLeak = await page.evaluate(() => LeakBackup.stringify(state));
      const rows = exports.at(-1).rows.map(r => [...r]);
      const leakRow = rows.findIndex(r => r[0] === '20000001');
      rows[leakRow][7] = 'LEAK';
      await kit.importFiles(page, [{ name: exports.at(-1).name, text: toCsv(rows) }]);
      assert.match(await page.locator('#importStatus').innerText(), /1 uppdaterade exporter/);
      assert.equal(await page.evaluate(() => state.byId.get('20000001').category), 'customer_side');
      await restore(page, beforeLeak);
      assert.equal(await page.evaluate(() => state.files.length), 6, 'Ingen gammal kopia läggs till');
      assert.equal(await page.evaluate(() => state.byId.get('20000001').category), 'customer_side');
      assert.equal(await page.evaluate(() => state.byId.get('20000001').codes.leak), true);

      // 3. Ett inbyggt facit som återställts till automatisk bedömning kommer
      // inte tillbaka vid upplåsning, även om webbläsarens kopia saknas.
      await page.evaluate(() => LeakApp.applyDecision(['53843859'], 'auto'));
      // load väntar tills sparningen är klar.
      assert.ok(await page.evaluate(async () => (await LeakStorage.load(state.profileId)).labels['53843859'].at));
      backupAfterReset = await page.evaluate(() => LeakBackup.stringify(state));
      await page.evaluate(() => localStorage.removeItem('leaksok-intelligence-labels'));
      await page.reload(); await kit.unlock(page, null, '1234');
      assert.equal(await page.evaluate(() => state.labels['53843859'].type), undefined, 'Upplåsningen behåller automatisk bedömning');
      assert.equal(await page.evaluate(() => state.files.length), 6);
      assert.equal(await page.evaluate(() => state.byId.get('20000001').category), 'customer_side');

      // 4. LeakSöks egen arbetslista (Excel och kopierad text) är ingen export.
      const own = await page.evaluate(async () => {
        const meters = state.meters.slice(0, 3), exportedAt = new Date(2026, 8, 30);
        const bytes = await LeakXlsx.write(LeakFieldExport.buildWorkbook(meters, { labels: state.labels, exportedAt, sort: 'priority' }));
        const copied = ['Adress\tSerienummer\tStatus\tSenast avläst\tSenaste värde\tHuvudorsak\tRekommenderad kontroll\tKommentar',
          ...meters.map(m => [m.address, m.serial, m.status, '30 sep 2026', m.latest.value, m.summary, m.action, ''].join('\t'))].join('\n');
        const result = await LeakApp.handleFiles([
          new File([bytes], LeakFieldExport.fileName(exportedAt, 3)),
          new File([bytes], 'arbetslista till Kalle.xlsx'),
          new File([copied], 'kopierad arbetslista 2026-09-30.csv'),
        ]);
        return { files: state.files.length, errors: result.errors, log: document.getElementById('importLogEntries').textContent };
      });
      assert.equal(own.files, 6, 'LeakSöks egen Excel läggs inte till som export');
      assert.equal(own.errors.length, 3);
      for (const error of own.errors) assert.match(error, /LeakSöks egen arbetslista/);

      // 5. CSV sparad i Excel på svensk Windows (Windows-1252).
      const ansi = buildDailyExports({ meters: 60, days: 7, end: '2026-09-30' }).at(-1);
      await page.locator('#fileInput').setInputFiles({ name: ansi.name, mimeType: 'text/csv', buffer: Buffer.from(toCsv(ansi.rows), 'latin1') });
      await page.waitForFunction(() => !state.importing);
      assert.equal(await page.evaluate(() => state.files.length), 7, 'Windows-1252-CSV importeras');
      assert.equal(await page.evaluate(() => state.meters.filter(m => m.address.includes('\uFFFD')).length), 0);
      assert.deepEqual(errors, []);
      await context.close();
    }

    // 6. En ny profil: facit som återställts till automatisk
    // bedömning följer med säkerhetskopian.
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', e => errors.push(e.message)); await kit.routeExternal(page);
      await page.goto('http://127.0.0.1:4196/'); await kit.unlock(page, 'Ny', '1234');
      assert.equal(await page.evaluate(() => state.labels['53843859'].type), 'repaired');
      await restore(page, backupAfterReset);
      assert.equal(await page.evaluate(() => state.labels['53843859'].type), undefined, 'Säkerhetskopians automatiska bedömning vinner över facit');
      assert.deepEqual(errors, []);
      await context.close();
    }

    console.log('Data integrity PASS: reset to automatic survives backup, unlock and a new profile; stale export copies are not restored; own Excel is rejected; Windows-1252 CSV imports.');
  } finally { await browser.close(); server.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
