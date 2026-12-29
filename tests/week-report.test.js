// Veckorapporten: veckor, räkning och Excel. Allt i enhetens lokala tid, så
// testerna körs i tre tidszoner i CI.
const test = require('node:test');
const assert = require('node:assert/strict');
const W = require('../src/week-report.js');
const X = require('../src/xlsx-writer.js');

const local = (s) => new Date(s); // "2026-12-21T08:00:00" utan zon = lokal tid
const day = (s) => new Date(`${s}T00:00:00`);

test('weekOf: måndag till måndag, ISO-veckonummer och etikett', () => {
  const w = W.weekOf(local('2026-12-23T15:00:00'));
  assert.equal(+w.start, +day('2026-12-21'));
  assert.equal(+w.friday, +day('2026-12-25'));
  assert.equal(+w.end, +day('2026-12-28'));
  assert.equal(w.week, 52);
  assert.equal(w.key, '2026-V52');
  assert.equal(w.label, 'Vecka 52 · 21–25 dec 2026');
  assert.equal(W.weekOf(local('2026-12-27T23:30:00')).key, '2026-V52', 'söndag hör till veckan');
  assert.equal(W.weekOf(local('2026-12-28T00:00:00')).key, '2026-V53', 'måndag börjar ny vecka');
  assert.equal(W.weekOf(day('2027-01-01')).label, 'Vecka 53 · 28 dec 2026 – 1 jan 2027');
  assert.equal(W.weekOf(day('2027-01-04')).key, '2027-V01');
  assert.equal(W.weekOf(day('2026-03-31')).label, 'Vecka 14 · 30 mar – 3 apr 2026');
  assert.equal(W.isoWeek(day('2021-01-03')).week, 53, 'söndag 3 jan 2021 tillhör vecka 53 2020');
});

test('weeks: veckor med exporter eller beslut, nyast först, pågående vecka markerad', () => {
  const files = [{ exportDate: local('2026-12-14T06:00:00') }, { exportDate: local('2026-12-22T06:00:00') }, { exportDate: local('2026-12-29T06:00:00') }];
  const labels = {
    a: { type: 'manual_dispatch', at: '2026-12-02T09:00:00', source: 'fältbeslut' },
    facit: { type: 'leak', at: '2025-01-01T09:00:00', confirmedDate: '2025-01-01', source: 'inbyggt facit' },
  };
  const list = W.weeks({ files, labels, now: local('2026-12-30T10:00:00') });
  assert.deepEqual(list.map((w) => w.key), ['2026-V53', '2026-V52', '2026-V51', '2026-V49']);
  assert.deepEqual(list.map((w) => w.ongoing), [true, false, false, false]);
  assert.equal(W.defaultWeek(list).key, '2026-V52', 'förra arbetsveckan');
  // På lördagen är veckan inte längre pågående.
  assert.equal(W.defaultWeek(W.weeks({ files, labels, now: local('2027-01-02T10:00:00') })).key, '2026-V53');
  assert.equal(W.defaultWeek([]), null);
});

const meters = [
  { id: '1', address: 'TESTVÄGEN 1', serial: 'S1', category: 'dispatch', priority: 80, latest: { value: 120 }, summary: 'Ny nivå', onset: local('2026-12-22T04:00:00') },
  { id: '2', address: 'TESTVÄGEN 2', serial: 'S2', category: 'suspect_auto', priority: 60, latest: { value: 40 }, onset: local('2026-12-24T04:00:00') },
  { id: '3', address: 'TESTVÄGEN 3', serial: 'S3', category: 'suspect_auto', priority: 90, onset: local('2026-12-17T04:00:00') }, // förra veckan
  { id: '4', address: 'TESTVÄGEN 4', serial: 'S4', category: 'normal', priority: 10, onset: local('2026-12-22T04:00:00') }, // ingen signal
  { id: '5', address: 'TESTVÄGEN 5', serial: 'S5', category: 'dispatch', priority: 95, onset: local('2026-12-27T04:00:00') }, // söndag
];
const onsetOf = (m) => m.onset || null;

function report(extra = {}) {
  const week = W.weekOf(day('2026-12-21'));
  const files = ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-26'].map((d) => ({ exportDate: local(`${d}T06:00:00`) }));
  const labels = {
    1: { type: 'manual_dispatch', at: local('2026-12-23T09:00:00').toISOString(), source: 'fältbeslut', address: 'TESTVÄGEN 1',
      previous: { type: 'interesting', at: local('2026-12-22T09:00:00').toISOString() } },
    2: { type: 'leak', at: local('2026-12-26T10:00:00').toISOString(), source: 'fältbeslut', confirmedDate: '2026-12-24', lineType: 'SV' },
    3: { type: 'repaired', at: local('2026-12-18T10:00:00').toISOString(), source: 'fältbeslut', confirmedDate: '2026-12-10', repairedDate: '2026-12-22', lineType: 'AV',
      leakCases: [{ confirmedDate: '2026-12-21', confirmedDateUncertain: true, repairedDate: '2026-12-29' }, { confirmedDate: '2026-12-10', repairedDate: '2026-12-22' }] }, // samma fall två gånger räknas en gång
    9: { type: 'known_noise', at: local('2026-12-22T11:00:00').toISOString(), source: 'fältbeslut', address: 'BORTA 9', serial: 'S9' },
    10: { type: 'leak', at: local('2026-12-22T11:00:00').toISOString(), source: 'inbyggt facit', confirmedDate: '2026-12-22' },
    11: { at: local('2026-12-22T11:00:00').toISOString(), source: 'fältbeslut' }, // automatisk bedömning: inget beslut
  };
  const selfCheck = { enough: true, seen: 4, tested: 5, share: 80, cases: [
    { id: '2', date: '2026-12-24', status: 'seen', firstSeen: { leadDays: 2 } },
    { id: '3', date: '2026-12-10', status: 'seen', firstSeen: { leadDays: 9 } },
  ] };
  return W.compute({ week, meters, labels, files, onsetOf, selfCheck, latestExport: local('2026-12-26T06:00:00'), now: local('2026-12-30T10:00:00'), ...extra });
}

test('compute: exportdagar räknas mot vardagar', () => {
  const r = report();
  assert.deepEqual(r.exportDays, ['2026-12-21', '2026-12-22', '2026-12-23'], 'lördagens export är ingen vardag');
  assert.equal(r.workdays.length, 5);
  assert.deepEqual(r.missing, ['2026-12-24', '2026-12-25']);
  // Pågående vecka: bara vardagar fram till i dag räknas.
  const ongoing = report({ now: local('2026-12-23T12:00:00') });
  assert.deepEqual(ongoing.workdays, ['2026-12-21', '2026-12-22', '2026-12-23']);
  assert.deepEqual(ongoing.missing, []);
});

test('compute: nya signaler är Misstänk och Åk ut som började under veckan', () => {
  const r = report();
  assert.deepEqual(r.signals.map((s) => s.id), ['5', '1', '2'], 'efter prioritet; söndagen räknas, förra veckan och normal inte');
  assert.equal(r.signals[1].decision, 'Åk ut');
  assert.equal(r.signals[1].value, 120);
});

test('compute: beslut under veckan, även ersatta, utan facit och automatik', () => {
  const r = report();
  assert.deepEqual(r.decisions.map((d) => `${d.id}:${d.type}`), ['1:interesting', '9:known_noise', '1:manual_dispatch', '2:leak']);
  assert.deepEqual(r.byType, { interesting: 1, known_noise: 1, manual_dispatch: 1, leak: 1 });
  assert.equal(r.decisions.find((d) => d.id === '9').address, 'BORTA 9', 'mätare som inte längre finns: adress från beslutet');
});

test('compute: konstaterade och lagade, även tidigare fall, med flaggad i förväg', () => {
  const r = report();
  assert.deepEqual(r.confirmed.map((c) => `${c.id}:${c.address}:${c.lineType}:${c.uncertain}`), ['3:TESTVÄGEN 3::true', '2:TESTVÄGEN 2:SV:false']);
  assert.equal(r.confirmed.find((c) => c.id === '2').leadDays, 2);
  assert.deepEqual(r.repaired.map((c) => `${c.id}:${c.lineType}`), ['3:AV'], 'fallet lagat 29 dec hör till nästa vecka');
  assert.equal(r.repaired[0].leadDays, 9, 'lagningen pekar på läckan 10 dec');
});

test('compute: reaktionstid från ökningens start till första åtgärd', () => {
  const r = report();
  // 1: ökning 22 dec, Åk ut 23 dec = 1 dag. 2: ökning 24 dec, läcka 26 dec = 2 dagar.
  assert.deepEqual(r.reactions.map((x) => `${x.id}:${x.days}`).sort(), ['1:1', '2:2']);
  assert.equal(r.reactionMedian, 1.5);
  assert.equal(W.fmtDays(r.reactionMedian), '1,5 dagar');
  assert.equal(W.fmtDays(1), '1 dag');
});

test('compute: läget nu bara när veckan innehåller senaste exporten', () => {
  assert.deepEqual(report().current, { dispatch: 2, suspect: 2, activeLeaks: 1 });
  assert.equal(report({ latestExport: local('2026-12-29T06:00:00') }).current, null);
  assert.deepEqual(report().selfCheck, { seen: 4, tested: 5, share: 80 });
  assert.equal(report({ selfCheck: { enough: false, cases: [] } }).selfCheck, null);
});

test('compute: tom vecka och saknad vecka', () => {
  const empty = W.compute({ week: W.weekOf(day('2026-06-01')), now: local('2026-06-08T10:00:00') });
  assert.equal(empty.signals.length + empty.decisions.length + empty.confirmed.length + empty.repaired.length, 0);
  assert.equal(empty.reactionMedian, null);
  assert.equal(W.summary(empty), 'Vecka 23 · 1–5 jun 2026: 0 av 5 vardagar med export, 0 nya signaler, 0 konstaterade läckor, 0 lagade.');
  assert.throws(() => W.compute({}), /Ingen vecka/);
});

test('summary: en mening för ledningen', () => {
  assert.equal(W.summary(report()), 'Vecka 52 · 21–25 dec 2026: 3 av 5 vardagar med export, 3 nya signaler, 1 Åk ut, 2 konstaterade läckor, 1 lagad, reaktionstid 1,5 dagar (median).');
});

test('workbook: giltig Excel med lägesblad och tre tabeller', async () => {
  const r = report();
  const wb = W.workbook(r, { categoryLabel: (c) => ({ dispatch: 'Åk ut', suspect_auto: 'Misstänk' })[c] || c });
  assert.deepEqual(wb.sheets.map((s) => s.name), ['Vecka', 'Nya signaler', 'Beslut', 'Läckor och lagningar']);
  assert.equal(wb.sheets[1].rows[0].status, 'Åk ut');
  assert.equal(wb.sheets[3].rows.length, 3);
  assert.equal(W.fileName(r), 'Leaksok-Veckorapport-2026-V52.xlsx');
  const bytes = await X.write(wb);
  assert.ok(bytes.length > 2000);
  assert.equal(Buffer.from(bytes.slice(0, 2)).toString(), 'PK', 'zip');
  const names = Buffer.from(bytes).toString('latin1');
  for (const n of [1, 2, 3, 4]) assert.ok(names.includes(`xl/worksheets/sheet${n}.xml`), `blad ${n}`);
  // Tom vecka går också att spara.
  await X.write(W.workbook(W.compute({ week: W.weekOf(day('2026-06-01')), now: local('2026-06-08T10:00:00') })));
});
