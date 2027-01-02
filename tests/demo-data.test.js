const test = require('node:test');
const assert = require('node:assert/strict');
const Demo = require('../src/demo-data.js');
const Parse = require('../src/parse.js');
const Engine = require('../src/engine.js');
const Index = require('../src/address-index.js');
const K = require('../src/kamstrup-compare.js');

const NOW = new Date('2027-01-05T09:00:00'); // tisdag
const data = Demo.build(NOW);
const parsed = data.files.map((f) => ({ name: f.name, ...Parse.parseTable(Parse.parseCsvRows(f.text), { name: f.name }, { now: NOW }) }));
const result = Engine.analyzeAll(parsed.map((p) => ({ name: p.name, exportDate: p.exportDate, rows: p.rows })), data.labels);
const byStreet = (key) => result.meters.find((m) => m.address.startsWith(`${key} `));

test('visningsdata är påhittad: egna serienummer, postnummer 999 och uppdiktade gatunamn', () => {
  assert.equal(data.exportDays, 80);
  assert.ok(data.meters > 250);
  for (const m of result.meters) {
    assert.match(m.serial || m.id, /^77\d{6}$/);
    assert.match(m.address, / 9990[123]$/);
  }
  assert.deepEqual([...new Set(Demo.STREETS.map((s) => s.road))].length, Demo.STREETS.length);
  assert.ok(Demo.STREETS.every((s) => /^(VISNINGS|PROV|EXEMPEL|MÖNSTER|SKISS|UTKAST|MODELL|TEST|RITNINGS|SKAL)/.test(s.road)));
});

test('samma dag ger samma data; senaste export är i dag och övriga på vardagar', () => {
  assert.deepEqual(Demo.build(NOW).files.map((f) => f.text), data.files.map((f) => f.text));
  const dates = parsed.map((p) => p.exportDate);
  assert.equal(dates.at(-1).getDate(), 5);
  assert.ok(dates.slice(0, -1).every((d) => ![0, 6].includes(d.getDay())));
  const saturday = Demo.build(new Date('2027-01-02T10:00:00'));
  assert.match(saturday.files.at(-1).name, /2027-01-02 06-30/, 'visningen är färsk även en lördag');
  assert.match(Demo.build(new Date('2027-01-05T05:00:00')).files.at(-1).name, /2027-01-04 06-30/, 'före 06:30: gårdagens export');
});

test('scenarierna ger det som visas: Åk ut, Misstänk, lagade, konstaterad läcka och Kamstrup-grupper', () => {
  const count = (c) => result.meters.filter((m) => m.category === c).length;
  assert.ok(count('dispatch') >= 3, `Åk ut ${count('dispatch')}`);
  assert.ok(count('suspect_auto') >= 4);
  assert.equal(count('repaired'), 3);
  assert.equal(count('confirmed'), 1);
  assert.equal(byStreet('SKISSGATAN 11').category, 'customer_side');
  assert.equal(byStreet('EXEMPELGRÄND 1').category, 'always_flow');
  const has = (key, code) => byStreet(key).insights.some((i) => i.code === code);
  assert.ok(has('VISNINGSVÄGEN 12', 'kamstrup_agree'));
  assert.ok(result.meters.some((m) => m.insights.some((i) => i.code === 'we_first')), 'minst ett fall som bara LeakSök ser');
  assert.ok(has('RITNINGSVÄGEN 14', 'kamstrup_only'));
  assert.ok(has('SKALVÄGEN 19', 'acoustic_only'));
  const r = K.compare({ meters: result.meters, files: parsed, onsetOf: (m) => m.upFinding?.onset?.at || m.upFinding?.now?.from || null });
  assert.ok(r.both.length >= 3 && r.onlyLeakSok.length >= 2 && r.onlyKamstrup.length >= 2);
});

test('adressregistret placerar varje mätare; beslut och arbetslista pekar på påhittade mätare', () => {
  const index = Index.build(data.addresses);
  assert.ok(result.meters.every((m) => index.match(m)), 'alla mätare har en kartpunkt');
  const ids = new Set(result.meters.map((m) => m.id));
  assert.ok(Object.keys(data.labels).every((id) => ids.has(id)));
  assert.ok(data.tripList.every((e) => ids.has(e.id)));
  assert.ok(Object.values(data.labels).filter((l) => ['leak', 'repaired'].includes(l.type)).length >= 3, 'räcker för Din träffsäkerhet');
});

test('visningsläget väljs bara med ?visning', () => {
  assert.equal(Demo.active, false);
  const fs = require('node:fs'), path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  assert.ok(html.indexOf('src/demo-data.js') < html.indexOf('src/storage.js'), 'flaggan sätts före övriga skript');
  assert.ok(html.indexOf('src/demo-data.js') < html.indexOf('src/ai-review.js'));
});
