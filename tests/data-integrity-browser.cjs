const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const kit = require('./browser-kit.cjs');
const { buildDailyExports, toCsv } = require('./fixtures/synthetic-exports.js');

// Data som inte får gå förlorad eller dubbleras: återställning till automatisk
// bedömning, säkerhetskopia mot kompletterad export, LeakSöks egen Excel,
// Windows-1252-CSV och oläsbara filer i exportmappen.
(async () => {
  const server = await kit.startServer(4196);
  const browser = await chromium.launch();
  const restore = async (page, text) => {
    await page.locator('#backupInput').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(text) });
    await page.waitForSelector('#restoreDialog[open]'); await page.locator('#restoreApply').click();
    await page.waitForFunction(() => !state.importing && !document.getElementById('restoreDialog').open);
  };
  const spy = page => page.evaluate(() => {
    window.__calls = { prepare: 0, parseTable: 0 };
    for (const [object, key] of [[LeakEngine, 'prepare'], [LeakParse, 'parseTable']]) {
      const original = object[key];
      object[key] = (...args) => { window.__calls[key]++; return original(...args); };
    }
  });
  const calls = page => page.evaluate(() => ({ ...window.__calls }));
  try {
    const exports = buildDailyExports({ meters: 60, days: 6 });
    const csv = exports.map(f => ({ name: f.name, text: toCsv(f.rows) }));
    let backupAfterReset, olderCopy;
    const resetId = '20000002';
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

      // 3. Ett beslut som återställts till automatisk bedömning kommer inte
      // tillbaka vid upplåsning, även när webbläsarens kopia av besluten är
      // äldre (som efter en krasch mellan sparningarna).
      await page.evaluate(id => LeakApp.applyDecision([id], 'repaired', { repairedDate: '2026-09-28' }), resetId);
      await page.evaluate(async () => LeakStorage.load(state.profileId));
      olderCopy = await page.evaluate(() => localStorage.getItem('leaksok-intelligence-labels'));
      assert.equal(JSON.parse(olderCopy)[resetId].type, 'repaired');
      await page.waitForTimeout(5);
      await page.evaluate(id => LeakApp.applyDecision([id], 'auto'), resetId);
      // load väntar tills sparningen är klar.
      assert.ok(await page.evaluate(async id => (await LeakStorage.load(state.profileId)).labels[id].at, resetId));
      backupAfterReset = await page.evaluate(() => LeakBackup.stringify(state));
      await page.evaluate(copy => localStorage.setItem('leaksok-intelligence-labels', copy), olderCopy);
      await page.reload(); await kit.unlock(page, null, '1234');
      // Upplåsningen analyserar historiken efter att dialogen stängts.
      await page.waitForFunction(() => state.files.length === 6 && state.byId.has('20000001'));
      assert.equal(await page.evaluate(id => state.labels[id].type, resetId), undefined, 'Upplåsningen behåller automatisk bedömning');
      assert.equal(await page.evaluate(() => state.files.length), 6);
      assert.equal(await page.evaluate(() => state.byId.get('20000001').category), 'customer_side');

      // 4. LeakSöks egen arbetslista (Excel och kopierad text) är ingen export.
      await spy(page);
      const status = await page.locator('#importStatus').innerText();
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
      // Inget nytt: ingen ny analys. En import du själv valt svarar ändå.
      assert.equal((await calls(page)).prepare, 0, 'Ingen ny analys när inget lagts till');
      assert.match(await page.locator('#importStatus').innerText(), /Inga exporter kunde läsas/);
      assert.notEqual(status, await page.locator('#importStatus').innerText());

      // 5. CSV sparad i Excel på svensk Windows (Windows-1252).
      const ansi = buildDailyExports({ meters: 60, days: 7, end: '2026-09-30' }).at(-1);
      await page.locator('#fileInput').setInputFiles({ name: ansi.name, mimeType: 'text/csv', buffer: Buffer.from(toCsv(ansi.rows), 'latin1') });
      await page.waitForFunction(() => !state.importing);
      assert.equal(await page.evaluate(() => state.files.length), 7, 'Windows-1252-CSV importeras');
      assert.equal(await page.evaluate(() => state.meters.filter(m => m.address.includes('\uFFFD')).length), 0);
      assert.deepEqual(errors, []);
      await context.close();
    }

    // 6. En ny profil på en enhet med en äldre beslutskopia: nollställningen
    // i säkerhetskopian vinner över det äldre beslutet.
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await context.addInitScript(copy => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('leaksok-intelligence-labels', copy); sessionStorage.setItem('seeded', '1'); } }, olderCopy);
      const page = await context.newPage(), errors = [];
      page.on('pageerror', e => errors.push(e.message)); await kit.routeExternal(page);
      await page.goto('http://127.0.0.1:4196/'); await kit.unlock(page, 'Ny', '1234');
      assert.equal(await page.evaluate(id => state.labels[id].type, resetId), 'repaired');
      await restore(page, backupAfterReset);
      assert.equal(await page.evaluate(id => state.labels[id].type, resetId), undefined, 'Säkerhetskopians automatiska bedömning vinner över ett äldre beslut');
      assert.deepEqual(errors, []);
      await context.close();
    }

    // 7. Exportmappen: LeakSöks egna filer hoppas över och en oläsbar fil läses
    // inte om varje minut. Statusraden och analysen lämnas orörda.
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', e => errors.push(e.message)); await kit.routeExternal(page);
      await page.addInitScript(() => { window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('Exporter', { create: true }); });
      await page.goto('http://127.0.0.1:4196/'); await kit.unlock(page, 'Mapp', '1234');
      const write = (name, text) => page.evaluate(async ({ name, text }) => {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('Exporter', { create: true });
        const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
        await writable.write(text); await writable.close();
      }, { name, text });
      for (const file of csv.slice(0, 3)) await write(file.name, file.text);
      await page.locator('#infoMenu > summary').click();
      await page.locator('#folderButton').click(); await page.locator('#sourceConnect').click();
      await page.waitForFunction(() => state.files.length === 3 && !LeakApp.folderImport.isBusy());
      await page.locator('#sourceDialog [data-close]').click();
      await page.evaluate(async () => {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('Exporter');
        const bytes = await LeakXlsx.write(LeakFieldExport.buildWorkbook(state.meters.slice(0, 3), { labels: state.labels, exportedAt: new Date(2026, 8, 30), sort: 'priority' }));
        const writable = await (await dir.getFileHandle(LeakFieldExport.fileName(new Date(2026, 8, 30), 3), { create: true })).createWritable();
        await writable.write(bytes); await writable.close();
      });
      await write('Budget 2027.csv', 'Konto;Belopp\n3010;1200\n');
      const status = await page.locator('#importStatus').innerText();
      await spy(page);
      await page.evaluate(() => LeakApp.folderImport.scan());
      assert.equal(await page.evaluate(() => state.files.length), 3, 'Arbetslistan i mappen importeras inte');
      assert.deepEqual(await calls(page), { prepare: 0, parseTable: 1 }, 'Bara budgetfilen läses; ingen ny analys');
      assert.equal(await page.locator('#importStatus').innerText(), status, 'Statusraden skrivs inte över');
      assert.equal(await page.evaluate(() => LeakApp.folderImport.getStatus().phase), 'error');
      assert.match(await page.locator('#importLogEntries').textContent(), /Budget 2027\.csv/);
      // Nästa kontroll läser inte om den oförändrade filen.
      await page.evaluate(() => LeakApp.folderImport.scan());
      assert.deepEqual(await calls(page), { prepare: 0, parseTable: 1 }, 'Oläsbar fil läses inte om');
      assert.equal(await page.evaluate(() => LeakApp.folderImport.getStatus().phase), 'connected');
      assert.equal(await page.locator('#importStatus').innerText(), status);
      // Ändras filen läses den igen.
      await write('Budget 2027.csv', 'Konto;Belopp\n3010;1200\n3020;800\n');
      await page.evaluate(() => LeakApp.folderImport.scan());
      assert.equal((await calls(page)).parseTable, 2, 'Ändrad fil läses igen');
      // En ny export i mappen importeras som vanligt.
      await write(csv[3].name, csv[3].text);
      await page.evaluate(() => LeakApp.folderImport.scan());
      assert.equal(await page.evaluate(() => state.files.length), 4);
      assert.equal((await calls(page)).prepare, 1);
      assert.match(await page.locator('#importStatus').innerText(), /1 nya exporter/);
      assert.deepEqual(errors, []);
      await context.close();
    }
    // 8. Full lagring på enheten: beskedet är på svenska, inte webbläsarens engelska.
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', e => errors.push(e.message)); await kit.routeExternal(page);
      await page.goto('http://127.0.0.1:4196/'); await kit.unlock(page, 'Full', '1234');
      await page.evaluate(() => { LeakStorage.saveAll = () => Promise.reject(new DOMException('The quota has been exceeded.', 'QuotaExceededError')); });
      await kit.importFiles(page, csv.slice(0, 2));
      await page.waitForFunction(() => !state.importing && /lagringsutrymmet/.test(document.getElementById('importStatus').textContent));
      const text = await page.locator('#importStatus').innerText();
      assert.match(text, /Kunde inte spara lokalt: lagringsutrymmet på enheten är fullt/);
      assert.doesNotMatch(text, /quota/i);
      assert.deepEqual(errors, []);
      await context.close();
    }
    console.log('Data integrity PASS: reset to automatic survives backup, unlock and a new profile; stale export copies are not restored; own Excel is rejected; Windows-1252 CSV imports; unreadable folder files are read once; a full device is reported in Swedish.');
  } finally { await browser.close(); server.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
