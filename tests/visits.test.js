const test = require('node:test');
const assert = require('node:assert/strict');
const Visits = require('../src/visits.js');
const Backup = require('../src/backup.js');

test('besök läggs till som eget fält utan att röra beslutet', () => {
  const label = { type: 'interesting', at: '2026-12-01T10:00:00Z', comment: 'Lyssna vid grinden', notedDate: '2026-12-01' };
  const next = Visits.add(label, { date: '2026-12-29', outcome: 'no_leak', at: '2026-12-29T09:00:00Z' }, '2026-12-30');
  assert.equal(next.type, 'interesting'); assert.equal(next.at, label.at); assert.equal(next.comment, label.comment);
  assert.deepEqual(next.visits, [{ date: '2026-12-29', outcome: 'no_leak', at: '2026-12-29T09:00:00Z' }]);
  assert.equal(label.visits, undefined, 'originalet ändras inte');
});

test('besök utan tidigare beslut skapar inget beslut', () => {
  const next = Visits.add(undefined, { date: '2026-12-29', outcome: 'no_access' }, '2026-12-30');
  assert.equal(next.type, undefined);
  assert.equal(Visits.last(next).outcome, 'no_access');
  assert.equal(Visits.text(Visits.last(next)), 'Ej åtkomst');
});

test('samma dag och utfall ersätts, olika utfall och dagar sorteras', () => {
  let l = Visits.add({}, { date: '2026-12-20', outcome: 'no_leak', at: 'a' }, '2026-12-30');
  l = Visits.add(l, { date: '2026-12-10', outcome: 'no_access', at: 'b' }, '2026-12-30');
  l = Visits.add(l, { date: '2026-12-20', outcome: 'no_leak', at: 'c' }, '2026-12-30');
  l = Visits.add(l, { date: '2026-12-20', outcome: 'leak_found', at: 'd' }, '2026-12-30');
  assert.deepEqual(l.visits.map(v => `${v.date} ${v.outcome}`), ['2026-12-10 no_access', '2026-12-20 no_leak', '2026-12-20 leak_found']);
  assert.equal(l.visits[1].at, 'c');
});

test('ogiltiga besök avvisas: okänt utfall, saknat eller framtida datum', () => {
  assert.throws(() => Visits.add({}, { date: '2026-12-29', outcome: 'maybe' }, '2026-12-30'), /Okänt/);
  assert.throws(() => Visits.add({}, { date: '', outcome: 'no_leak' }, '2026-12-30'), /datum/);
  assert.throws(() => Visits.add({}, { date: '2026-12-31', outcome: 'no_leak' }, '2026-12-30'), /framtiden/);
});

test('äldre och trasiga fält läses utan fel', () => {
  assert.deepEqual(Visits.of(undefined), []);
  assert.deepEqual(Visits.of({ type: 'leak' }), []);
  assert.deepEqual(Visits.of({ visits: 'x' }), []);
  assert.deepEqual(Visits.of({ visits: [null, { date: 'igår', outcome: 'no_leak' }, { date: '2026-12-01', outcome: 'okänt' }, { date: '2026-12-02', outcome: 'no_leak' }] }).map(v => v.date), ['2026-12-02']);
});

test('ta bort ett besök; tom lista tas bort helt', () => {
  const l = Visits.add({ type: 'interesting' }, { date: '2026-12-20', outcome: 'no_leak', at: 'a' }, '2026-12-30');
  const back = Visits.remove(l, l.visits[0]);
  assert.equal(back.visits, undefined); assert.equal(back.type, 'interesting');
});

test('grafmarkeringar har datum mitt på dagen och svensk etikett', () => {
  const m = Visits.marks({ visits: [{ date: '2026-12-20', outcome: 'no_leak' }] });
  assert.equal(m[0].label, 'Ingen läcka hörd'); assert.equal(m[0].date.getDate(), 20); assert.equal(m[0].date.getHours(), 12);
});

test('sammanställning: antal per utfall och "Ingen läcka hörd" före en senare registrerad läcka', () => {
  const labels = {
    a: { type: 'leak', confirmedDate: '2026-12-15', address: 'Exempelgatan 1', visits: [{ date: '2026-12-01', outcome: 'no_leak' }, { date: '2026-12-15', outcome: 'leak_found' }] },
    b: { type: 'interesting', visits: [{ date: '2026-12-02', outcome: 'no_leak' }, { date: '2026-12-03', outcome: 'no_access' }] },
    c: { type: 'repaired', confirmedDate: '2026-11-01', leakCases: [{ confirmedDate: '2026-12-20' }], visits: [{ date: '2026-11-15', outcome: 'no_leak' }] },
    d: { type: 'leak', confirmedDate: '2026-12-01' },
  };
  const s = Visits.summary(labels);
  assert.equal(s.total, 5); assert.equal(s.meters, 3);
  assert.deepEqual(s.counts, { leak_found: 1, no_leak: 3, no_access: 1 });
  assert.deepEqual(s.heardThenLeak.map(x => `${x.id} ${x.visit}→${x.leak}`), ['c 2026-11-15→2026-12-20', 'a 2026-12-01→2026-12-15']);
  assert.equal(Visits.summary({}).total, 0);
});

test('säkerhetskopia: besök från båda enheterna behålls oavsett vilket beslut som vinner', () => {
  const at = (d) => `${d}T08:00:00Z`;
  const snap = (labels) => ({ files: [], labels, tripList: [] });
  const current = snap({ '1': { type: 'interesting', at: '2026-12-01', visits: [{ date: '2026-12-10', outcome: 'no_leak', at: at('2026-12-10') }] } });
  const incoming = snap({ '1': { type: 'manual_dispatch', at: '2026-12-05', visits: [{ date: '2026-12-10', outcome: 'no_leak', at: at('2026-12-10') }, { date: '2026-12-12', outcome: 'no_access', at: at('2026-12-12') }] } });
  const merged = Backup.merge(current, incoming).labels['1'];
  assert.equal(merged.type, 'manual_dispatch');
  assert.deepEqual(merged.visits.map(v => v.outcome), ['no_leak', 'no_access']);
  const again = Backup.merge({ ...current, labels: { '1': merged } }, incoming).labels['1'];
  assert.equal(again.visits.length, 2, 'idempotent');
  const roundTrip = Backup.parse(Backup.stringify({ files: [], labels: { '1': merged }, tripList: [] }));
  assert.equal(roundTrip.labels['1'].visits.length, 2);
  const old = Backup.merge(snap({ '1': { type: 'leak', at: '2026-12-01' } }), snap({ '1': { type: 'repaired', at: '2026-12-02' } })).labels['1'];
  assert.equal(Object.hasOwn(old, 'visits'), false, 'äldre beslut utan besök får inget nytt fält');
});

test('besöksfältet påverkar inte AI-underlagets beslutsnyckel', () => {
  const fs = require('node:fs'), path = require('node:path');
  const plan = fs.readFileSync(path.join(__dirname, '../src/review-plan.js'), 'utf8');
  const ai = fs.readFileSync(path.join(__dirname, '../src/ai-review.js'), 'utf8');
  assert.doesNotMatch(plan, /visits/); assert.doesNotMatch(ai, /visits/);
});
