const test = require("node:test");
const assert = require("node:assert/strict");
const Route = require("../src/route.js");

// Rutnät av punkter längs en linje; oordnade så att naiv ordning är dålig.
const stop = (id, lat, lng) => ({ id, address: `GATAN ${id}`, serial: `S${id}`, lat, lng });
const line = [stop(1, 59.20, 17.80), stop(2, 59.21, 17.80), stop(3, 59.22, 17.80), stop(4, 59.23, 17.80), stop(5, 59.24, 17.80)];

test("rutten blir den korta vägen längs en rak linje, oavsett markeringsordning", () => {
  const shuffled = [line[2], line[0], line[4], line[1], line[3]];
  const p = Route.plan(shuffled);
  const ids = p.order.map((s) => s.id);
  assert.ok(JSON.stringify(ids) === "[1,2,3,4,5]" || JSON.stringify(ids) === "[5,4,3,2,1]", ids.join());
  assert.equal(p.order[0].stop, 1);
  assert.equal(p.order[0].legMeters, 0);
  assert.ok(p.totalMeters > 4 * 1000 * 1.2 && p.totalMeters < 4 * 1200 * 1.4, `total ${p.totalMeters}`);
  assert.ok(p.savedMeters > 0, "bättre än markeringsordningen");
});

test("start nära en plats: rutten börjar vid närmaste stopp", () => {
  const p = Route.plan(line, { start: { lat: 59.2395, lng: 17.80 } });
  assert.equal(p.order[0].id, 5);
  assert.equal(p.order.at(-1).id, 1);
  assert.match(p.links[0].url, /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=/, "första länken utan origin = från min plats");
  assert.doesNotMatch(p.links[0].url, /origin=/);
});

test("mätare utan position hamnar sist och påverkar inte rutten", () => {
  const p = Route.plan([...line, { id: 9, address: "OKÄND 1" }]);
  assert.equal(p.order.length, 5);
  assert.deepEqual(p.unlocated.map((s) => s.id), [9]);
});

test("Google Maps-länkar delas upp med högst 9 mellanstopp och sista stoppet återanvänds", () => {
  const many = Array.from({ length: 25 }, (_, i) => stop(i + 1, 59.2 + i * 0.001, 17.8));
  const p = Route.plan(many);
  assert.ok(p.links.length >= 3);
  for (const l of p.links) {
    const via = decodeURIComponent((l.url.match(/waypoints=([^&]*)/) || [, ""])[1]).split("|").filter(Boolean);
    assert.ok(via.length <= Route.MAX_WAYPOINTS, `${via.length} waypoints`);
  }
  assert.equal(p.links[0].from, 1);
  assert.equal(p.links[1].from, p.links[0].to, "nästa länk börjar där förra slutade");
  assert.equal(p.links.at(-1).to, 25);
});

test("en enda mätare och inga mätare ger giltig plan och SVG", () => {
  const one = Route.plan([line[0]]);
  assert.equal(one.order.length, 1);
  assert.equal(one.links.length, 1);
  assert.match(Route.svg(one), /<svg[^>]*>.*<\/svg>$/s);
  const none = Route.plan([]);
  assert.equal(none.links.length, 0);
  assert.match(Route.svg(none), /Inga mätare med känd position/);
});

test("SVG innehåller numrerade stopp och skalstock utan NaN", () => {
  const svg = Route.svg(Route.plan(line));
  for (const n of [1, 2, 3, 4, 5]) assert.match(svg, new RegExp(`>${n}</text>`));
  assert.doesNotMatch(svg, /NaN|Infinity|undefined/);
  assert.match(svg, /\d+ m|\d,\d km/);
});

test("alla stopp på samma punkt ger ingen NaN", () => {
  const p = Route.plan([stop(1, 59.2, 17.8), stop(2, 59.2, 17.8), stop(3, 59.2, 17.8)]);
  assert.equal(p.totalMeters, 0);
  assert.doesNotMatch(Route.svg(p), /NaN|Infinity/);
});

test("Excel-arbetsbok med Rutt och Ruttkarta: bild, hyperlänkar och giltig zip", async () => {
  const Engine = require("../src/engine.js");
  const FieldExport = require("../src/field-export.js");
  const Xlsx = require("../src/xlsx-writer.js");
  const day = (d) => new Date(2026, 8, d, 6, 30);
  const files = [1, 2, 3, 4].map((d) => ({ name: `f${d}.csv`, exportDate: day(d), rows: line.map((s, i) => ({ id: `m${i}`, serial: `m${i}`, address: `GATAN ${i + 1} TUMBA`, area: "TUMBA", readAt: new Date(2026, 8, d, 4), current: 5 + i })) }));
  const meters = Engine.analyzeAll(files, {}).meters;
  const stops = meters.map((m, i) => ({ id: m.id, address: m.address, serial: m.serial, lat: line[i].lat, lng: line[i].lng }));
  // Liten giltig 1×1 PNG.
  const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
  const wb = FieldExport.buildWorkbook(meters, { labels: {}, exportedAt: day(5), route: { plan: Route.plan(stops), image: { bytes: png, width: 760, height: 520 } } });
  assert.deepEqual(wb.sheets.slice(0, 2).map((s) => s.name), ["Ruttkarta", "Rutt"]);
  const parts = new Map(Xlsx.buildParts(wb));
  assert.ok(parts.has("xl/media/image1.png") && parts.has("xl/drawings/drawing1.xml"));
  const sheet1 = parts.get("xl/worksheets/sheet1.xml"), rels1 = parts.get("xl/worksheets/_rels/sheet1.xml.rels");
  assert.match(sheet1, /<hyperlinks>.*<\/hyperlinks>/s);
  assert.match(sheet1, /<drawing r:id="rId\d+"\/>/);
  assert.match(rels1, /TargetMode="External"/);
  assert.match(rels1, /relationships\/drawing/);
  const rutt = parts.get("xl/worksheets/sheet2.xml");
  assert.match(rutt, /<hyperlinks>/);
  assert.match(rutt, /<tableParts count="1"><tablePart r:id="rId1"\/>/);
  assert.match(parts.get("[Content_Types].xml"), /Extension="png"/);
  const bytes = await Xlsx.write(wb);
  assert.equal(String.fromCharCode(bytes[0], bytes[1]), "PK");
  // Utan rutt är arbetsboken oförändrad (inga nya blad).
  const plain = FieldExport.buildWorkbook(meters, { labels: {}, exportedAt: day(5) });
  assert.equal(plain.sheets[0].name, "Läget");
});

test("Läcksökarpass: tar de bästa kandidaterna som ligger nära varandra, inte en avlägsen med nästan samma poäng", () => {
  const near = [1, 2, 3].map((i) => ({ id: `n${i}`, score: 80 - i, lat: 59.2 + i * 0.002, lng: 17.8 }));
  const top = { id: "top", score: 90, lat: 59.2, lng: 17.8 };
  const far = { id: "far", score: 85, lat: 59.6, lng: 18.4 };
  const weak = { id: "weak", score: 10, lat: 59.2005, lng: 17.8 };
  const picked = Route.pickPass([far, ...near, top, weak], { max: 5 }).map((c) => c.id);
  assert.deepEqual(picked.slice(0, 4), ["top", "n1", "n2", "n3"]);
  assert.ok(!picked.includes("far"), "avlägsen kandidat tas inte med");
  assert.ok(!picked.includes("weak"), "svag kandidat tas inte med");
});

test("Läcksökarpass utan positioner ger de högsta poängen, och tom lista ger tomt pass", () => {
  assert.deepEqual(Route.pickPass([{ id: "a", score: 3 }, { id: "b", score: 9 }, { id: "c", score: 5 }], { max: 2 }).map((c) => c.id), ["b", "c"]);
  assert.deepEqual(Route.pickPass([]), []);
});

test("Körväg följer stoppordningen, med eller utan GPS, och avvisar ofullständiga svar",()=>{
  for (const start of [null, {lat:59.19,lng:17.81}]) {
    const plan=Route.plan(line.slice(0,3),{start});
    const points=start?[start,...plan.order]:plan.order;
    const url=Route.roadUrl(plan);
    assert.ok(url.includes(points.map(p=>p.lng.toFixed(5)+","+p.lat.toFixed(5)).join(";")));
    assert.ok(!url.includes("GATAN"));
    const data={code:"Ok",waypoints:points.map(()=>({distance:12})),routes:[{
      geometry:{coordinates:points.map(p=>[p.lng,p.lat])},legs:points.slice(1).map(()=>({distance:1200,duration:180}))}]};
    const result=Route.withRoad(plan,data);
    assert.deepEqual(result.order.map(s=>s.id),plan.order.map(s=>s.id));
    assert.equal(result.order[0].legMeters,start?1200:0);
    assert.equal(result.totalMeters,start?3600:2400);
    assert.equal(result.driveMinutes,start?21:18);
    assert.match(Route.svg(result),/OSRM/);
    data.waypoints[1].distance=400;
    assert.equal(Route.withRoad(plan,data),null);
    data.waypoints[1].distance=2;
    data.routes[0].legs.pop();
    assert.equal(Route.withRoad(plan,data),null);
  }
  assert.equal(Route.roadUrl(Route.plan(line.slice(0,1))),null);
});
