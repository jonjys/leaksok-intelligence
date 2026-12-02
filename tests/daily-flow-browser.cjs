const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const kit = require('./browser-kit.cjs');
const { buildDailyExports, toCsv } = require('./fixtures/synthetic-exports');

// Det dagliga flödet: varje morgon importeras den senast nedladdade exporten.
// Filen heter ofta likadant varje dag (utan datum, ibland med webbläsarens "(1)"),
// så exportdatumet kommer från nedladdningstiden. Varje dag ska bli en ny export
// som jämförs med historiken, och samma fil två gånger ska inte räknas dubbelt.
(async () => {
  const server = await kit.startServer(4198), browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await kit.routeExternal(page);
    await page.goto('http://127.0.0.1:4198/'); await kit.unlock(page, 'Daglig');
    const days = buildDailyExports({ meters: 200, days: 8, end: '2026-11-30' });
    const dayOf = f => f.name.match(/20\d\d-\d\d-\d\d/)[0];
    const importAs = (name, file) => page.evaluate(async ({ name, text, at }) =>
      LeakApp.handleFiles([new File([text], name, { type: 'text/csv', lastModified: Date.parse(at) })]),
      { name, text: toCsv(file.rows), at: `${dayOf(file)}T06:30:00+01:00` });
    const names = ['Leak Detector export.csv', 'Leak Detector export.csv', 'Leak Detector export (1).csv', 'Leak Detector export.csv',
      'Leak Detector export.csv', 'Leak Detector export (2).csv', 'Leak Detector export.csv', 'Leak Detector export.csv'];
    for (const [i, file] of days.entries()) {
      await page.clock.setFixedTime(new Date(`${dayOf(file)}T07:00:00+01:00`));
      const result = await importAs(names[i], file);
      assert.equal(result.added, 1, `${dayOf(file)} blir en ny export`);
      const s = await page.evaluate(() => ({ files: state.files.length, latest: state.latestExport.toISOString().slice(0, 10) }));
      assert.equal(s.files, i + 1);
      assert.equal(s.latest, dayOf(file), 'Dagens fil är senaste export');
    }
    // Samma dags fil nedladdad igen: ingen ny export.
    const again = await importAs('Leak Detector export (3).csv', days.at(-1));
    assert.equal(again.added, 0); assert.equal(again.duplicates, 1);
    assert.equal(await page.evaluate(() => state.files.length), 8);
    // Jämförelsen: varje mätare har alla dagars avläsningar, och dagens nya signaler syns.
    const view = await page.evaluate(() => ({
      // Testdatan har några mätare med avsiktligt glest underlag; övriga har alla dagar.
      fullWeek: state.meters.filter(m => m.history.readings === 8).length / state.meters.length,
      newToday: state.meters.filter(m => m.isNewToday).length,
      example: (state.meters.find(m => m.isNewToday) || {}).summary || '',
    }));
    assert.ok(view.fullWeek >= 0.9, `Alla åtta dagar ingår i mätarnas historik (${Math.round(view.fullWeek * 100)} %)`);
    assert.ok(view.newToday > 0, 'Nytt i dag visar dagens förändringar');
    assert.match(view.example, /→/, 'Förändringen visas mot tidigare nivå');
    assert.deepEqual(errors, []);
    console.log(`Daily flow PASS: 8 daily downloads with the same name become 8 exports, a repeat download is a duplicate, ${view.newToday} new today, e.g. "${view.example}".`);
  } finally { await browser.close(); server.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
