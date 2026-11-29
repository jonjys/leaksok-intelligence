const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const kit = require('./browser-kit.cjs');
const { buildDailyExports, toCsv } = require('./fixtures/synthetic-exports');
const Session = require('../server/ai-session');
const { createHandler } = require('../api/ai-review');

// Dagens betalda granskning på datorn: Lås väntar in ett pågående svar, en ny
// dag erbjuder dagens granskning utan gårdagens varning, en gammal plan ger
// ingen knapp till arbetslistan, Rensa startar ingen andra betald granskning
// samma dag, och ett anrop som aldrig svarar eller saknar nät slutar med ett
// begripligt fel i stället för att hänga.
const code = 'a-long-synthetic-daily-code-1234567';
const responseFor = input => ({
  summary: 'Tre nya ökningar först.',
  order: input.cases.map(c => c.caseId).reverse(),
  sharedChecks: ['Kontrollera driftlogg.'],
  cases: input.cases.map(c => ({
    caseId: c.caseId, summary: 'En förändring att undersöka.', evidenceIds: [c.evidence[0].id],
    hypotheses: [{ explanation: 'En hypotes.', support: [c.evidence[0].id], against: [], check: 'Kontrollera på plats.' }],
    nextChecks: [`Lyssna vid ${c.caseId}.`], limitations: ['Ingen bekräftad läcka.'],
  })),
});
const exportsFor = end => {
  const files = buildDailyExports({ meters: 42, days: 20, end });
  for (const [index, file] of files.entries()) {
    const date = file.name.match(/20\d\d-\d\d-\d\d/)[0];
    for (const row of file.rows.slice(1)) if (+row[0] >= 20000000 && +row[0] < 30000000) {
      row[3] = date + ' 04:00'; row[4] = index === files.length - 1 ? 25 : 5; row[5] = 5;
    }
  }
  return files.map(f => ({ name: f.name, rows: f.rows, text: toCsv(f.rows) }));
};
const nextDay = (last, day) => {
  const previous = last.name.match(/20\d\d-\d\d-\d\d/)[0];
  return { name: last.name.replace(previous, day), text: toCsv(last.rows.map((row, i) => i ? row.map((v, j) => j === 3 ? `${day} 04:00` : v) : row)) };
};

(async () => {
  let now = Date.parse('2026-11-09T07:00:00Z'), gate = null;
  const provider = [], wire = [], errors = [];
  const env = { NODE_ENV: 'test', LEAKSOK_AI_ACCESS_CODE: code, ANTHROPIC_API_KEY: 'synthetic-server-only-provider-key' };
  const handlers = {
    '/api/ai-session': Session.createHandler({ env, now: () => now }),
    '/api/ai-review': createHandler({ env, now: () => now, fetcher: async (url, options) => {
      const body = JSON.parse(options.body), input = JSON.parse(body.messages[0].content);
      provider.push(input); now += 11000;
      if (gate) await gate.promise;
      return { ok: true, json: async () => ({ stop_reason: 'end_turn', model: 'test-model',
        usage: { input_tokens: 100, output_tokens: 100 }, content: [{ type: 'text', text: JSON.stringify(responseFor(input)) }] }) };
    } }),
  };
  const browser = await chromium.launch(), server = await kit.startServer(4197, handlers);
  const watch = page => {
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.accept());
    page.on('request', req => { if (req.url().endsWith('/api/ai-review') && req.method() === 'POST') wire.push(req.url()); });
  };
  const journal = page => page.evaluate(async () => {
    const r = await LeakStorage.loadDailyReview(state.profileId);
    return { auto: r.auto, day: r.report?.day, result: !!r.report?.result, attempt: r.attempt?.status, message: r.attempt?.message || '' };
  });
  const until = async (fn, label, ms = 20000) => {
    const start = Date.now();
    for (;;) { const v = await fn(); if (v) return v; if (Date.now() - start > ms) assert.fail(label); await new Promise(r => setTimeout(r, 120)); }
  };
  const menu = async (page, item) => {
    await page.locator('#infoMenu > summary').click();
    await page.locator(`#infoMenu [data-info="${item}"]`).click();
  };
  const close = page => page.locator('#aiDialog [data-close]').click();
  const dialogState = page => page.evaluate(() => ({
    status: document.getElementById('aiStatus').textContent,
    run: document.getElementById('aiRun').hidden ? null : document.getElementById('aiRun').textContent,
    runDisabled: document.getElementById('aiRun').disabled,
    data: !document.getElementById('aiData').hidden,
    add: [...document.querySelectorAll('#aiResult .ai-brief-strip button')].map(b => b.textContent),
  }));
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: 'Europe/Stockholm' });
    const page = await context.newPage();
    watch(page);
    await page.clock.setFixedTime(new Date(now));
    await kit.routeExternal(page);
    await page.goto('http://127.0.0.1:4197/');
    await kit.unlock(page, 'Dag AI');
    const files = exportsFor('2026-11-09');
    await kit.importFiles(page, files);
    await page.waitForFunction(() => state.meters.length === 42);

    // 1. Aktivering med automatik startar dagens granskning. Medan Claude
    //    svarar går det inte att låsa eller rensa: svaret är redan betalt.
    let release; gate = { promise: new Promise(r => { release = r; }) };
    await page.locator('#dailyButton').click();
    await page.waitForSelector('#aiDialog[open] #aiLoginForm:not([hidden])');
    assert.equal(await page.locator('#aiAuto').isChecked(), true);
    await page.locator('#aiAccessCode').fill(code);
    await page.locator('#aiLogin').click();
    await until(() => provider.length === 1, 'Den automatiska granskningen nådde inte Claude');
    assert.equal(await page.evaluate(() => LeakAI.status().phase), 'running');
    await close(page);
    await menu(page, 'lock');
    await page.waitForSelector('#toast:not([hidden])');
    assert.match(await page.locator('#toast').textContent(), /AI-granskningen är klar/);
    assert.equal(await page.locator('#profileDialog').evaluate(d => d.open), false, 'Lås väntar på den pågående granskningen');
    await menu(page, 'clear');
    assert.match(await page.locator('#toast').textContent(), /AI-granskningen är klar/);
    assert.equal(await page.evaluate(() => state.files.length), files.length, 'Rensa väntar på den pågående granskningen');
    release(); gate = null;
    await until(async () => (await journal(page)).result, 'Planen sparades inte efter svaret');
    assert.equal(await page.evaluate(() => LeakAI.status().phase), 'ranked');
    await menu(page, 'lock');
    await page.waitForSelector('#profileDialog[open]');
    await kit.unlock(page, null);
    await page.waitForFunction(() => LeakAI.status()?.phase === 'ranked');
    assert.equal(wire.length, 1);

    // 2. Eftermiddagens export samma dag: planen visas men gäller inte längre,
    //    så dialogen erbjuder ingen knapp som lägger Claudes gamla urval i listan.
    const afternoon = { name: files.at(-1).name.replace(/(\.\w+)?$/, ' eftermiddag.csv'),
      text: toCsv(files.at(-1).rows.map((row, i) => i && +row[0] >= 20000000 && +row[0] < 20000004 ? row.map((v, j) => j === 4 ? 31 : v) : row)) };
    await kit.importFiles(page, [afternoon]);
    await page.waitForFunction(() => document.getElementById('dailyStatusLine').textContent.includes('Underlaget har ändrats'));
    await page.locator('#dailyButton').click();
    await page.waitForSelector('#aiResult .ai-summary');
    let dialog = await dialogState(page);
    assert.match(dialog.status, /Underlaget har ändrats/);
    assert.equal(dialog.run, null);
    assert.deepEqual(dialog.add, [], 'Ingen knapp för en plan som gjordes på en tidigare export');
    await page.locator('#aiAuto').uncheck();
    await until(async () => (await journal(page)).auto === false, 'Automatiken stängdes inte av');
    await close(page);

    // 3. Nästa dag med dagens export: gårdagens plan är ingen anledning att
    //    vänta till i morgon. Underlaget kan granskas före körningen.
    await page.clock.setFixedTime(new Date('2026-11-10T06:30:00Z'));
    await kit.importFiles(page, [nextDay(files.at(-1), '2026-11-10')]);
    await page.waitForTimeout(1200);
    assert.equal(wire.length, 1, 'Ingen automatisk granskning när automatiken är av');
    await page.locator('#dailyButton').click();
    await page.waitForFunction(() => !document.getElementById('aiRun').hidden && !document.getElementById('aiRun').disabled);
    await page.waitForTimeout(300);
    dialog = await dialogState(page);
    assert.equal(dialog.run, 'Kör dagens granskning');
    assert.doesNotMatch(dialog.status, /Nästa dags granskning|Underlaget har ändrats/, 'Ingen uppmaning att vänta till i morgon bredvid en aktiv knapp');
    assert.match(dialog.status, /gjordes 2026-11-09 .*inte körd/);
    assert.equal(dialog.data, true, 'Visa anonymiserat underlag finns före dagens betalda körning');
    assert.deepEqual(dialog.add, [], 'Gårdagens urval läggs inte i arbetslistan härifrån');
    await page.locator('#aiRun').click();
    await until(async () => (await journal(page)).day === '2026-11-10', 'Dagens plan sparades inte');
    await page.waitForFunction(() => document.querySelector('#aiResult .ai-brief-strip button'));
    dialog = await dialogState(page);
    assert.match(dialog.add[0], /^Lägg \d+ första med belägg i arbetslistan$/, 'Dagens aktuella plan kan läggas i listan');
    assert.equal(wire.length, 2);

    // 4. Rensa importerade filer och importera samma exporter igen samma dag:
    //    dagens plan är redan betald, så ingen andra granskning startar.
    await page.locator('#aiAuto').check();
    await until(async () => (await journal(page)).auto === true, 'Automatiken slogs inte på');
    await close(page);
    await menu(page, 'clear');
    await page.waitForFunction(() => state.files.length === 0);
    await kit.importFiles(page, [...files, afternoon, nextDay(files.at(-1), '2026-11-10')]);
    await page.waitForFunction(() => state.meters.length === 42);
    await page.waitForTimeout(1500);
    assert.equal(wire.length, 2, 'Ingen andra betald dagsgranskning efter Rensa');
    assert.equal(provider.length, 2);
    assert.equal((await journal(page)).day, undefined, 'Planen rensades med filerna');
    assert.match(await page.locator('#dailyStatusLine').textContent(), /redan gjord/);
    await page.locator('#dailyButton').click();
    await page.waitForFunction(() => document.getElementById('aiStatus').textContent.includes('rensades'));
    dialog = await dialogState(page);
    assert.equal(dialog.run, null, 'Ingen knapp som startar en andra plan samma dag');
    assert.equal(dialog.data, false);
    await close(page);
    // Samma besked på telefonens Idag, utan knapp till en plan som inte finns.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForSelector('.today-ai[data-ai="stale"]');
    assert.match(await page.locator('.today-ai h3').textContent(), /Dagens AI-plan är redan gjord/);
    assert.equal(await page.locator('.today-ai button').count(), 0);
    await context.close();

    // 5. Ett anrop som aldrig svarar avbryts efter klientens tidsgräns och kan
    //    göras om; utan nät visas ett svenskt fel, inte webbläsarens.
    const offline = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: 'Europe/Stockholm' });
    const tab = await offline.newPage();
    watch(tab);
    await tab.clock.install({ time: new Date('2026-11-09T12:00:00Z') });
    await kit.routeExternal(tab);
    let network = 'hang';
    const held = [];
    await tab.route('**/api/ai-review', route => {
      if (route.request().method() !== 'POST') return route.continue();
      if (network === 'hang') { held.push(route); return undefined; }
      return route.abort('internetdisconnected');
    });
    await tab.goto('http://127.0.0.1:4197/');
    await kit.unlock(tab, 'Utan nat');
    await kit.importFiles(tab, files);
    await tab.waitForFunction(() => state.meters.length === 42);
    const posts = wire.length;
    await tab.locator('#dailyButton').click();
    await tab.waitForSelector('#aiDialog[open] #aiLoginForm:not([hidden])');
    await tab.locator('#aiAccessCode').fill(code);
    await tab.locator('#aiLogin').click();
    await until(() => held.length === 1, 'Granskningen skickades inte');
    assert.equal(await tab.evaluate(() => LeakAI.status().phase), 'running');
    await tab.clock.fastForward(155000);
    await tab.waitForTimeout(300);
    assert.equal(await tab.evaluate(() => LeakAI.status().phase), 'running', 'Inom serverns 150 s väntar klienten');
    dialog = await dialogState(tab);
    assert.equal(dialog.run, 'Kör dagens granskning', 'Ingen Försök igen medan anropet fortfarande pågår');
    assert.equal(dialog.runDisabled, true);
    await tab.clock.fastForward(7000);
    await tab.waitForFunction(() => LeakAI.status().phase === 'failed');
    dialog = await dialogState(tab);
    assert.match(dialog.status, /svarade inte i tid/);
    assert.equal(dialog.run, 'Försök igen');
    assert.equal(dialog.runDisabled, false);
    network = 'offline';
    await tab.locator('#aiRun').click();
    await tab.waitForFunction(() => /anslutning/.test(document.getElementById('aiStatus').textContent));
    const failed = await journal(tab);
    assert.equal(failed.attempt, 'failed');
    assert.match(failed.message, /^Ingen anslutning till AI-tjänsten/);
    assert.doesNotMatch((await dialogState(tab)).status, /Failed to fetch/);
    assert.equal(wire.length, posts + 2);
    await Promise.all(held.map(route => route.abort().catch(() => {})));
    await offline.close();

    assert.deepEqual(errors, []);
    console.log('AI daily PASS: lock and clear wait for a paid review, stale plan offers no worklist button, next day offers today\'s run with its payload, clearing files keeps the day\'s spend, timeout and offline end in Swedish errors.');
  } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
