const test = require('node:test');
const assert = require('node:assert/strict');
const K = require('../src/kamstrup-compare.js');

const day = (d) => new Date(`2026-12-${String(d).padStart(2, '0')}T06:30:00`);
const meter = (id, codes, priority = 10) => ({ id, address: `Exempelvägen ${id}`, priority, insights: codes.map((code) => ({ code })) });

test('Kamstrup flaggar med rang eller ljudhändelse Läckage, inte annat brus', () => {
  assert.equal(K.flagged({ interestRank: 3 }), true);
  assert.equal(K.flagged({ activeEvents: 'Läckage' }), true);
  assert.equal(K.flagged({ activeEvents: 'Annat brus' }), false);
  assert.equal(K.flagged({ interestRank: null, activeEvents: '' }), false);
});

test('pågående flaggning räknas från första exporten i den senaste obrutna följden', () => {
  const files = [1, 2, 3, 4, 5, 6].map((d) => ({ exportDate: day(d), rows: [{ id: 'a', interestRank: [1, 2].includes(d) || d >= 4 ? 1 : null }] }));
  const since = K.kamstrupSince(files, ['a', 'b']);
  assert.equal(since.get('a').getDate(), 4, 'flaggan den 1–2 bröts den 3');
  assert.equal(since.has('b'), false);
});

test('grupper från Smart koll och försprång mot kurvans startdag', () => {
  const meters = [
    meter('a', ['kamstrup_agree'], 50), meter('b', ['kamstrup_agree'], 40), meter('c', ['kamstrup_agree'], 30),
    meter('d', ['we_first'], 20), meter('e', ['kamstrup_only']), meter('f', ['acoustic_only']), meter('g', []),
  ];
  const files = [5, 6, 7, 8, 9, 10].map((d) => ({ exportDate: day(d), rows: [
    { id: 'a', interestRank: d >= 9 ? 2 : null }, // kurvan 5 dec, Kamstrup 9 dec: 4 dagar före
    { id: 'b', activeEvents: d >= 6 ? 'Läckage' : '' }, // kurvan 6 dec, Kamstrup 6 dec: samma dag
    { id: 'c', interestRank: 1 }, // Kamstrup redan 5 dec, kurvan 8 dec: efter
  ] }));
  const onset = { a: day(5), b: day(6), c: day(8) };
  const r = K.compare({ meters, files, onsetOf: (m) => onset[m.id] || null });
  assert.deepEqual(r.both, ['a', 'b', 'c']); assert.deepEqual(r.onlyLeakSok, ['d']); assert.deepEqual(r.onlyKamstrup, ['e', 'f']);
  assert.deepEqual(r.leads.map((l) => [l.id, l.days]), [['a', 4], ['b', 0], ['c', -3]]);
  assert.equal(r.ahead, 1); assert.equal(r.sameDay, 1); assert.equal(r.behind, 1); assert.equal(r.medianAhead, 4);
  assert.equal(r.total, 6);
  assert.match(K.headline(r), /3 ser båda · 1 bara LeakSök · 2 bara Kamstrup\. I 1 av 3 gemensamma fall steg kurvan före Kamstrups flagga, median 4 dagar\./);
});

test('filter och tomt läge', () => {
  const r = K.compare({ meters: [meter('a', ['we_first']), meter('b', ['we_first'])], inScope: (m) => m.id === 'b' });
  assert.deepEqual(r.onlyLeakSok, ['b']); assert.equal(r.leads.length, 0); assert.equal(r.medianAhead, null);
  assert.match(K.headline(K.compare({})), /Varken LeakSök eller Kamstrup/);
});
