// Samlade områdessignaler: syntetiska Kamstrup-liknande serier, en avläsning per
// dag, egen nivå per mätare och normal dag-till-dag-variation. Inga verkliga data.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../src/pooled-signals.js');
const A = require('../src/area-signals.js');

const ok = (v, m) => assert.ok(v, m || 'förväntade sant');

// Deterministisk slump (mulberry32) och normalfördelning.
function rng(seed) { return function () { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function gauss(r) { const u = 1 - r(), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

const DAYS = 60, END = new Date(2026, 10, 14);
const dateOf = (i) => new Date(END.getFullYear(), END.getMonth(), END.getDate() - (DAYS - 1 - i), 4, 0, 0);
const STREETS = ['Storgatan', 'Kvarnvägen', 'Björkstigen'];
const LAT0 = 59.205, LNG0 = 17.905, M_LAT = 1 / 111320, M_LNG = 1 / (111320 * Math.cos(LAT0 * Math.PI / 180));

// 3 gator × 30 hus, 15 m mellan husen, gatorna 120 m isär.
function network(seed, { noise = 0.8, levels = [5, 25] } = {}) {
  const r = rng(seed), meters = [], coordinates = new Map(), places = new Map();
  STREETS.forEach((street, s) => {
    for (let n = 1; n <= 30; n++) {
      const id = `${s}${String(n).padStart(2, '0')}`, address = `${street} ${n}, Tullinge`;
      const pos = { lat: LAT0 + s * 120 * M_LAT, lng: LNG0 + n * 15 * M_LNG };
      const level = levels[0] + r() * (levels[1] - levels[0]);
      meters.push({ id, address, area: 'TULLINGE', district: 'Tullinge', level, noise, pos,
        series: [], latest: { ageDays: 0 }, codes: {}, category: 'normal', label: null, excel: { E: 1 }, interference: {} });
      coordinates.set(id, pos);
      places.set(address, { streetKey: `${street.toLowerCase()}|tullinge`, number: n, building: `${street}-${n}` });
    }
  });
  return { r, meters, coordinates, placeOf: (address) => places.get(address) || null };
}
function fill(net, effect = () => 0) {
  for (const m of net.meters) {
    m.series = [];
    for (let i = 0; i < DAYS; i++) m.series.push({ date: dateOf(i), value: Math.max(0, m.level + m.noise * gauss(net.r) + effect(m, i)) });
    m.excel.E = m.series[DAYS - 1].value;
  }
  return net;
}
const dist = (a, b) => Math.hypot((a.lat - b.lat) / M_LAT, (a.lng - b.lng) / M_LNG);
const run = (net) => P.build(net.meters, { coordinates: net.coordinates, placeOf: net.placeOf });
const runCurrent = (net) => A.build(net.meters, { coordinates: net.coordinates, placeOf: net.placeOf });

test('huvudledning: punktkälla mellan Storgatan 10 och 11', () => {
  const net = network(11);
  const leak = { lat: LAT0, lng: LNG0 + 10.5 * 15 * M_LNG };
  fill(net, (m, i) => i >= 50 ? 6 * Math.exp(-dist(m.pos, leak) / 70) : 0);
  const res = run(net), main = res.findings.filter(f => f.type === 'main_line');
  ok(main.length >= 1, JSON.stringify(res.findings.map(f => [f.type, f.peak.address])));
  ok(/Storgatan (9|10|11|12),/.test(main[0].peak.address), main[0].peak.address);
  ok(main[0].startBetween.every(a => /Storgatan (8|9|10|11|12|13),/.test(a)), main[0].startBetween.join(' / '));
  ok(Math.abs(new Date(main[0].onset) - dateOf(50).setHours(0)) <= 2 * 86400000, main[0].onset);
  ok(main[0].gradientRho <= -0.3, String(main[0].gradientRho));
  ok(res.findings.every(f => f.type === 'area_change' || f.ids.some(id => id.startsWith('0'))), JSON.stringify(res.findings.map(f => f.ids)));
  ok(main[0].id === 'p1', 'Fynden får stabila id:n i ordning');
});

test('driftändring: alla mätare +3 samtidigt ger inga lokala larm', () => {
  for (const seed of [21, 22, 23]) {
    const res = run(fill(network(seed), (m, i) => i >= 45 ? 3 : 0));
    ok(!res.findings.some(f => ['main_line', 'shared_source', 'single_source'].includes(f.type)), `seed ${seed}: ${JSON.stringify(res.findings.map(f => [f.type, f.peak.address]))}`);
  }
});

test('enskild källa (SV): Björkstigen 5 +8, grannar oförändrade', () => {
  const res = run(fill(network(31), (m, i) => m.id === '205' && i >= 52 ? 8 : 0));
  const single = res.findings.find(f => f.type === 'single_source');
  ok(single && single.peak.id === '205', JSON.stringify(res.findings.map(f => [f.type, f.peak.address])));
  ok(/servisledning \(SV\)/.test(single.explanation));
  ok(!res.findings.some(f => f.type === 'main_line'));
});

test('liten gemensam höjning: Kvarnvägen 12–16 +2,5 på nivå ~20 hittas', () => {
  const net = network(41);
  for (const m of net.meters) if (m.id >= '112' && m.id <= '116') m.level = 19 + (+m.id.slice(1) % 3);
  fill(net, (m, i) => m.id >= '112' && m.id <= '116' && i >= 48 ? 2.5 : 0);
  const res = run(net);
  const hit = res.findings.find(f => f.type !== 'area_change' && f.ids.filter(id => id >= '112' && id <= '116').length >= 3);
  ok(hit, JSON.stringify(res.findings.map(f => [f.type, f.ids])));
  const current = runCurrent(net);
  ok(Array.isArray(current), 'area-signals.js körs fortfarande parallellt');
});

test('växande läcka: Storgatan 20 markeras som växande', () => {
  const net = network(51);
  const leak = { lat: LAT0, lng: LNG0 + 20 * 15 * M_LNG };
  fill(net, (m, i) => i >= 51 ? Math.min(7, (i - 51 + 1) * 0.9) * Math.exp(-dist(m.pos, leak) / 70) : 0);
  const res = run(net), f = res.findings.find(x => x.type === 'main_line' || x.type === 'shared_source');
  ok(f, JSON.stringify(res.findings.map(x => [x.type, x.peak.address])));
  ok(f && f.pattern === 'growing', f && f.pattern);
});

test('exemplet från fält: närmaste mätare går från ca 7 till 13', () => {
  const net = network(61);
  for (const m of net.meters) if (m.id.startsWith('1')) m.level = 6 + net.r() * 3;
  const leak = { lat: LAT0 + 120 * M_LAT, lng: LNG0 + 8 * 15 * M_LNG };
  fill(net, (m, i) => i >= 49 ? 6 * Math.exp(-dist(m.pos, leak) / 60) : 0);
  const res = run(net), f = res.findings.find(x => x.type === 'main_line');
  ok(f, JSON.stringify(res.findings.map(x => [x.type, x.peak.address])));
  ok(f && /Kvarnvägen (7|8|9),/.test(f.peak.address), f && f.peak.address);
});

test('läcka samtidigt som driftändring (+2 överallt) hittas, inga andra gator', () => {
  const net = network(71);
  const leak = { lat: LAT0 + 240 * M_LAT, lng: LNG0 + 15 * 15 * M_LNG };
  fill(net, (m, i) => (i >= 47 ? 2 : 0) + (i >= 50 ? 5 * Math.exp(-dist(m.pos, leak) / 70) : 0));
  const res = run(net), f = res.findings.find(x => x.type === 'main_line');
  ok(f && /Björkstigen (13|14|15|16|17),/.test(f.peak.address), JSON.stringify(res.findings.map(x => [x.type, x.peak.address])));
  ok(res.findings.filter(x => x.type !== 'area_change').every(x => x.ids.some(id => id.startsWith('2'))), JSON.stringify(res.findings.map(x => [x.type, x.ids.slice(0, 4)])));
});

test('läcka på högnivåmätare (nivå 30–45, närmast +4)', () => {
  const net = network(81, { levels: [30, 45], noise: 0.9 });
  const leak = { lat: LAT0, lng: LNG0 + 6 * 15 * M_LNG };
  fill(net, (m, i) => i >= 48 ? 4 * Math.exp(-dist(m.pos, leak) / 80) : 0);
  const res = run(net), f = res.findings.find(x => x.type === 'main_line' || x.type === 'shared_source');
  ok(f && /Storgatan [3-9],/.test(f.peak.address), JSON.stringify(res.findings.map(x => [x.type, x.peak.address])));
});

test('bara normal variation: högst ett falsklarm på 20 nät (1 800 mätare)', () => {
  let total = 0;
  for (let seed = 100; seed < 120; seed++) total += run(fill(network(seed))).findings.filter(f => f.type !== 'area_change').length;
  ok(total <= 1, `falsklarm: ${total}`);
});

test('bara vardagsexporter och störspikar: inga falsklarm, läcka hittas ändå', () => {
  const weekdaysOnly = (net) => { for (const m of net.meters) m.series = m.series.filter(p => p.date.getDay() !== 0 && p.date.getDay() !== 6); return net; };
  let fp = 0;
  for (let seed = 200; seed < 210; seed++) {
    const net = network(seed);
    fill(net, () => (net.r() < 0.02 ? 8 : 0));
    fp += run(weekdaysOnly(net)).findings.filter(f => f.type !== 'area_change').length;
  }
  ok(fp <= 1, `falsklarm: ${fp}`);
  const net = network(211);
  const leak = { lat: LAT0 + 120 * M_LAT, lng: LNG0 + 22 * 15 * M_LNG };
  fill(net, (m, i) => i >= 49 ? 5 * Math.exp(-dist(m.pos, leak) / 70) : 0);
  const res = run(weekdaysOnly(net)), f = res.findings.find(x => x.type === 'main_line');
  ok(f && /Kvarnvägen (20|21|22|23|24),/.test(f.peak.address), JSON.stringify(res.findings.map(x => [x.type, x.peak.address])));
});

test('utan kartpunkter: samma gata och husnummer', () => {
  const net = network(91);
  const leak = { lat: LAT0, lng: LNG0 + 18 * 15 * M_LNG };
  fill(net, (m, i) => i >= 50 ? 6 * Math.exp(-dist(m.pos, leak) / 70) : 0);
  const res = P.build(net.meters, { coordinates: new Map(), placeOf: net.placeOf });
  const f = res.findings.find(x => x.type === 'main_line' || x.type === 'shared_source');
  ok(f && f.basis === 'address' && /Storgatan (16|17|18|19|20),/.test(f.peak.address), JSON.stringify(res.findings.map(x => [x.type, x.basis, x.peak.address])));
});

test('kontrollgrupp längre bort är oförändrad', () => {
  const net = network(11);
  const leak = { lat: LAT0, lng: LNG0 + 10.5 * 15 * M_LNG };
  fill(net, (m, i) => i >= 50 ? 6 * Math.exp(-dist(m.pos, leak) / 70) : 0);
  const f = run(net).findings.find(x => x.type === 'main_line');
  ok(f && f.control && Math.abs(f.control.medianDelta) < 1, JSON.stringify(f && f.control));
});

test('LEAK-kod, ständigt flöde och kundsida räknas inte in i områden', () => {
  const net = network(11);
  const leak = { lat: LAT0, lng: LNG0 + 10.5 * 15 * M_LNG };
  fill(net, (m, i) => i >= 50 ? 6 * Math.exp(-dist(m.pos, leak) / 70) : 0);
  for (const m of net.meters) if (m.id.startsWith('0')) { m.category = 'always_flow'; m.codes = { leak: true, alwaysFlow: true }; }
  ok(!run(net).findings.some(f => f.ids.some(id => id.startsWith('0'))));
});

test('efterhandstest mot bekräftade läckor (facit)', () => {
  const net = network(301);
  const leakAV = { lat: LAT0 + 120 * M_LAT, lng: LNG0 + 12 * 15 * M_LNG };
  fill(net, (m, i) => (i >= 44 ? 5 * Math.exp(-dist(m.pos, leakAV) / 70) : 0) + (m.id === '225' && i >= 46 ? 7 : 0));
  const iso = (i) => { const d = dateOf(i); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const labels = { '112': { type: 'repaired', confirmedDate: iso(52), lineType: 'AV', mapMarks: { leak: leakAV } }, '225': { type: 'leak', confirmedDate: iso(55), lineType: 'SV' } };
  const bt = P.backtest(net.meters, { coordinates: net.coordinates, labels, placeOf: net.placeOf });
  const av = bt.cases.find(c => c.lineType === 'AV'), sv = bt.cases.find(c => c.lineType === 'SV');
  ok(av.detected && av.daysBefore >= 3, JSON.stringify(av));
  ok(av.typeMatches, JSON.stringify(av));
  ok(sv.detected && sv.typeMatches, JSON.stringify(sv));
});

test('stor procent men liten nivåändring sägs ut i klartext', () => {
  assert.match(P.scaleNote(10, 5), /\+50 % mot egen referens \(10\), \+5 i nivå/);
  assert.match(P.scaleNote(150, 20), /Bara \+13 % men \+20 i nivå/);
  assert.equal(P.scaleNote(20, 15), '');
});

test('enhetsfunktioner', () => {
  ok(Math.abs(P._internals.spearman([1, 2, 3, 4], [4, 3, 2, 1]) + 1) < 1e-9);
  ok(Math.abs(P._internals.theilSen([{ day: 1, value: 1 }, { day: 2, value: 2 }, { day: 3, value: 30 }, { day: 4, value: 4 }, { day: 5, value: 5 }]) - 1) < 1e-9);
  ok(P.build([], {}).findings.length === 0);
});
