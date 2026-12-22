/* Rutt mellan markerade mätare.

   Ren logik utan webbläsarberoenden (förutom toPng): ordnar stoppen som en
   öppen slinga med närmaste-granne från flera startpunkter och 2-opt, räknar
   sträckor, delar upp i Google Maps-länkar (max 9 mellanstopp per länk) och
   ritar en schematisk karta som SVG. Sträckorna är fågelväg × 1,3 – en
   uppskattning av körsträcka, inte en navigeringsberäkning. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.LeakRoute = factory();
}(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const ROAD_FACTOR = 1.3;
  const MAX_WAYPOINTS = 9; // Googles gräns för waypoints i en länk
  const R = 6371000;
  const rad = (d) => (d * Math.PI) / 180;
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  function haversine(a, b) {
    const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  const hasPos = (s) => Number.isFinite(s.lat) && Number.isFinite(s.lng);

  function pathLength(order, pts, start) {
    let sum = start ? haversine(start, pts[order[0]]) : 0;
    for (let i = 1; i < order.length; i++) sum += haversine(pts[order[i - 1]], pts[order[i]]);
    return sum;
  }
  function nearestNeighbour(first, pts) {
    const left = new Set(pts.map((_, i) => i)); left.delete(first);
    const order = [first];
    while (left.size) {
      const last = pts[order.at(-1)];
      let best = -1, bd = Infinity;
      for (const i of left) { const d = haversine(last, pts[i]); if (d < bd) { bd = d; best = i; } }
      order.push(best); left.delete(best);
    }
    return order;
  }
  /* 2-opt för öppen väg. Med start (fast första punkt) vänds aldrig den. */
  function twoOpt(order, pts, start) {
    const n = order.length;
    const d = (a, b) => haversine(pts[a], pts[b]);
    let improved = true, guard = 0;
    while (improved && guard++ < 60) {
      improved = false;
      for (let i = 0; i < n - 1; i++) {
        for (let j = i + 1; j < n; j++) {
          const before = i === 0 ? (start ? haversine(start, pts[order[0]]) : 0) : d(order[i - 1], order[i]);
          const after = j === n - 1 ? 0 : d(order[j], order[j + 1]);
          const nBefore = i === 0 ? (start ? haversine(start, pts[order[j]]) : 0) : d(order[i - 1], order[j]);
          const nAfter = j === n - 1 ? 0 : d(order[i], order[j + 1]);
          if (nBefore + nAfter + 1e-6 < before + after) {
            order = [...order.slice(0, i), ...order.slice(i, j + 1).reverse(), ...order.slice(j + 1)];
            improved = true;
          }
        }
      }
    }
    return order;
  }

  /* Bästa ordning över punkter. Med start: börjar nära den (öppen väg från start). */
  function optimise(pts, start = null) {
    const n = pts.length;
    if (n <= 1) return pts.map((_, i) => i);
    if (n === 2) return start && haversine(start, pts[1]) < haversine(start, pts[0]) ? [1, 0] : [0, 1];
    let starts;
    if (start) {
      let near = 0, nd = Infinity;
      pts.forEach((p, i) => { const d = haversine(start, p); if (d < nd) { nd = d; near = i; } });
      starts = [near];
    } else if (n <= 80) starts = pts.map((_, i) => i);
    else {
      // Många stopp: prova ytterpunkterna (norr, söder, öster, väster).
      const pick = (f) => pts.reduce((b, p, i) => (f(p) < f(pts[b]) ? i : b), 0);
      starts = [...new Set([pick((p) => -p.lat), pick((p) => p.lat), pick((p) => -p.lng), pick((p) => p.lng)])];
    }
    let best = null, bestLen = Infinity;
    for (const s of starts) {
      let order = nearestNeighbour(s, pts);
      order = twoOpt(order, pts, start);
      const len = pathLength(order, pts, start);
      if (len < bestLen) { bestLen = len; best = order; }
    }
    return best;
  }

  const point = (s) => `${s.lat.toFixed(6)},${s.lng.toFixed(6)}`;
  function mapsLink(stops, fromHere = false) {
    // Utan origin startar Google Maps från användarens plats.
    const rest = fromHere ? stops : stops.slice(1);
    const dest = rest.at(-1), via = rest.slice(0, -1);
    const q = (s) => encodeURIComponent(s.lat != null && Number.isFinite(s.lat) ? point(s) : s.address || "");
    const params = [`api=1`, ...(fromHere ? [] : [`origin=${q(stops[0])}`]), `destination=${q(dest)}`];
    if (via.length) params.push(`waypoints=${via.map(q).join(encodeURIComponent("|"))}`);
    params.push("travelmode=driving");
    return `https://www.google.com/maps/dir/?${params.join("&")}`;
  }
  /* Delar rutten i länkar som Google Maps klarar: startpunkt + 9 mellanstopp + mål. */
  function mapsLinks(order, fromHere = false) {
    if (order.length < 2) return order.length ? [{ from: 1, to: 1, url: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(order[0].lat != null ? point(order[0]) : order[0].address || "")}` }] : [];
    const links = [], size = MAX_WAYPOINTS + 2;
    if (fromHere) {
      // Första länken startar på användarens plats: upp till 10 stopp (9 mellan + mål).
      const first = order.slice(0, MAX_WAYPOINTS + 1);
      links.push({ from: 1, to: first.length, url: mapsLink(first, true) });
      for (let i = first.length - 1; i < order.length - 1; i += size - 1) {
        const chunk = order.slice(i, i + size);
        if (chunk.length < 2) break;
        links.push({ from: i + 1, to: i + chunk.length, url: mapsLink(chunk) });
      }
      return links;
    }
    for (let i = 0; i < order.length - 1; i += size - 1) {
      const chunk = order.slice(i, i + size);
      if (chunk.length < 2) break;
      links.push({ from: i + 1, to: i + chunk.length, url: mapsLink(chunk) });
    }
    return links;
  }

  /* stops: [{ id, address, serial?, lat?, lng? }]. options.start: { lat, lng } valfri startplats. */
  function plan(stops, { start = null } = {}) {
    const located = stops.filter(hasPos), unlocated = stops.filter((s) => !hasPos(s));
    const idx = optimise(located, start && hasPos(start) ? start : null);
    let cumulative = 0, prev = start && hasPos(start) ? start : null;
    const order = idx.map((i, k) => {
      const s = located[i];
      const leg = prev ? Math.round(haversine(prev, s) * ROAD_FACTOR) : 0;
      cumulative += leg;
      prev = s;
      return { ...s, stop: k + 1, legMeters: leg, cumulativeMeters: cumulative };
    });
    const straight = order.length > 1 ? order.slice(1).reduce((sum, s, k) => sum + haversine(order[k], s), 0) : 0;
    // Jämförelse: samma stopp i den ordning användaren markerade dem.
    let asMarked = 0;
    for (let i = 1; i < located.length; i++) asMarked += haversine(located[i - 1], located[i]);
    const totalMeters = Math.round(order.reduce((sum, s) => sum + s.legMeters, 0));
    const naiveMeters = Math.round(asMarked * ROAD_FACTOR);
    return {
      order, unlocated, totalMeters, straightMeters: Math.round(straight),
      savedMeters: Math.max(0, naiveMeters - (start ? totalMeters : Math.round(straight * ROAD_FACTOR))),
      driveMinutes: Math.round((totalMeters / 1000) / 25 * 60 + order.length * 4), // 25 km/h i bostadsområde + 4 min per stopp
      links: mapsLinks(order, Boolean(start && hasPos(start))),
      start: start && hasPos(start) ? { lat: start.lat, lng: start.lng } : null,
    };
  }

  // Håll mätarna lokala. Endast ordnade koordinater används vid en aktiv begäran.
  const roadPoints = plan => plan.start ? [plan.start,...plan.order] : plan.order;
  function roadUrl(plan) {
    const points = roadPoints(plan);
    if (points.length < 2 || points.length > 50 || !points.every(p=>hasPos(p) && Math.abs(p.lat)<=90 && Math.abs(p.lng)<=180)) return null;
    const coords = points.map(p=>`${p.lng.toFixed(5)},${p.lat.toFixed(5)}`).join(";");
    return `https://routing.openstreetmap.de/routed-car/route/v1/driving/${coords}?overview=full&geometries=geojson&steps=false`;
  }

  // Kontrollera att varje vägavsnitt hör till ett känt stopp. Behåll lokal
  // körordning och faktiska mätarpositioner även om vägen ligger en bit från huset.
  function withRoad(plan, response) {
    const points = roadPoints(plan);
    const route = response?.routes?.[0], coords = route?.geometry?.coordinates;
    const metric = v=>Number.isFinite(v) && v>=0;
    if (response?.code!=="Ok" || !Array.isArray(coords) || coords.length<2 || coords.length>150000
        || !coords.every(p=>Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0])<=180 && Math.abs(p[1])<=90)
        || !Array.isArray(route.legs) || route.legs.length!==points.length-1
        || !route.legs.every(l=>metric(l?.distance) && metric(l?.duration))
        || !Array.isArray(response.waypoints) || response.waypoints.length!==points.length
        || !response.waypoints.every(w=>metric(w?.distance) && w.distance<=300)) return null;
    let meters=0, seconds=0;
    const order = plan.order.map((s,i)=>{
      const leg = route.legs[plan.start ? i : i-1];
      const legMeters = leg ? Math.round(leg.distance) : 0;
      meters += legMeters;
      seconds += leg?.duration || 0;
      return {...s, legMeters, cumulativeMeters:meters};
    });
    return {...plan, order, totalMeters:meters, savedMeters:0, driveMinutes: Math.round(seconds/60)+order.length*4,
      road:coords.map(([lng,lat])=>[lat,lng])};
  }

  /* Läcksökarpass: välj de bästa kandidaterna som också ligger nära varandra.
     candidates: [{ id, score, lat?, lng? }]. Börjar med högsta poäng och lägger till
     det som ger mest poäng per omväg. Utan positioner blir det bara de högsta poängen. */
  function pickPass(candidates, { max = 8, spreadMeters = 1500, floor = 0.4 } = {}) {
    const pool = candidates.filter((c) => Number.isFinite(c.score)).sort((a, b) => b.score - a.score);
    if (!pool.length) return [];
    const seed = pool[0], chosen = [seed];
    if (!hasPos(seed)) return pool.slice(0, max);
    const rest = pool.slice(1).filter(hasPos);
    while (chosen.length < max && rest.length) {
      let best = -1, bestValue = -Infinity;
      rest.forEach((c, i) => {
        const near = Math.min(...chosen.map((x) => haversine(x, c)));
        const value = c.score * Math.exp(-near / spreadMeters);
        if (value > bestValue) { bestValue = value; best = i; }
      });
      if (bestValue < seed.score * floor * Math.exp(-1)) break;
      chosen.push(rest.splice(best, 1)[0]);
    }
    return chosen;
  }

  function fmtMeters(m) { return m >= 1000 ? `${(m / 1000).toFixed(1).replace(".", ",")} km` : `${Math.round(m)} m`; }
  function fmtMinutes(min) { return min >= 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")} min` : `${min} min`; }

  /* Schematisk karta: ingen bakgrundskarta, bara stoppens inbördes läge. */
  function svg(planned, { width = 760, height = 520 } = {}) {
    const pts = planned.order;
    if (!pts.length) return `<svg viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg"><rect width="${width}" height="${height}" fill="#fff"/><text x="${width / 2}" y="${height / 2}" text-anchor="middle" font-family="sans-serif" font-size="16" fill="#667">Inga mätare med känd position</text></svg>`;
    const pad = 46;
    const lat0 = pts.reduce((s, p) => s + p.lat, 0) / pts.length;
    const kx = Math.cos(rad(lat0));
    const X = pts.map((p) => p.lng * kx), Y = pts.map((p) => -p.lat);
    if (planned.start) { X.push(planned.start.lng * kx); Y.push(-planned.start.lat); }
    let minX = Math.min(...X), maxX = Math.max(...X), minY = Math.min(...Y), maxY = Math.max(...Y);
    for (const [lat,lng] of planned.road || []) {
      minX=Math.min(minX,lng*kx); maxX=Math.max(maxX,lng*kx);
      minY=Math.min(minY,-lat); maxY=Math.max(maxY,-lat);
    }
    const spanX = Math.max(maxX - minX, 1e-6), spanY = Math.max(maxY - minY, 1e-6);
    const scale = Math.min((width - 2 * pad) / spanX, (height - 2 * pad - 24) / spanY);
    const ox = (width - spanX * scale) / 2, oy = (height - 24 - spanY * scale) / 2;
    const px = (i) => ox + (X[i] - minX) * scale, py = (i) => oy + (Y[i] - minY) * scale;
    // Skalstock: avrundad längd som motsvarar ca 1/4 av bredden.
    const metersPerPx = (1 / scale) * (Math.PI / 180) * R; // lng-grader (redan × cos) till meter
    const target = (width / 4) * metersPerPx;
    const nice = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000].reduce((b, v) => (Math.abs(v - target) < Math.abs(b - target) ? v : b), 10);
    const barPx = nice / metersPerPx;
    const parts = [`<rect width="${width}" height="${height}" fill="#f7f9fb"/>`];
    for (let g = 1; g < 6; g++) parts.push(`<line x1="${(g * width) / 6}" y1="0" x2="${(g * width) / 6}" y2="${height}" stroke="#e6ebf0"/>`, `<line x1="0" y1="${(g * height) / 6}" x2="${width}" y2="${(g * height) / 6}" stroke="#e6ebf0"/>`);
    let d = planned.start ? `M${(ox + (planned.start.lng * kx - minX) * scale).toFixed(1)},${(oy + (-planned.start.lat - minY) * scale).toFixed(1)}` : "";
    pts.forEach((_, i) => { d += `${d ? "L" : "M"}${px(i).toFixed(1)},${py(i).toFixed(1)}`; });
    if (planned.road) {
      d = planned.road.map(([lat,lng],i)=>`${i?"L":"M"}${(ox+(lng*kx-minX)*scale).toFixed(1)},${(oy+(-lat-minY)*scale).toFixed(1)}`).join("");
      parts.push(`<path d="${d}" fill="none" stroke="#1469cc" stroke-width="3" stroke-linejoin="round"/>`);
    } else if (pts.length > 1 || planned.start) parts.push(`<path d="${d}" fill="none" stroke="#1b6f8a" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" stroke-dasharray="9 6" opacity=".85"/>`);
    // Riktningspilar bara på raka översiktslinjer.
    if (!planned.road) for (let i = 1; i < pts.length; i++) {
      const ax = px(i - 1), ay = py(i - 1), bx = px(i), by = py(i);
      if (Math.hypot(bx - ax, by - ay) < 40) continue;
      const mx = (ax + bx) / 2, my = (ay + by) / 2, a = Math.atan2(by - ay, bx - ax) * (180 / Math.PI);
      parts.push(`<path transform="translate(${mx.toFixed(1)},${my.toFixed(1)}) rotate(${a.toFixed(0)})" d="M-5,-5L6,0L-5,5Z" fill="#1b6f8a"/>`);
    }
    if (planned.start) parts.push(`<circle cx="${(ox + (planned.start.lng * kx - minX) * scale).toFixed(1)}" cy="${(oy + (-planned.start.lat - minY) * scale).toFixed(1)}" r="7" fill="#fff" stroke="#14627d" stroke-width="3"/>`);
    pts.forEach((p, i) => {
      const x = px(i).toFixed(1), y = py(i).toFixed(1);
      const fill = i === 0 ? "#1f7a3d" : i === pts.length - 1 ? "#b3261e" : "#14627d";
      parts.push(`<g><circle cx="${x}" cy="${y}" r="13" fill="${fill}" stroke="#fff" stroke-width="2.5"/><text x="${x}" y="${(+y + 4.5).toFixed(1)}" text-anchor="middle" font-family="sans-serif" font-size="13" font-weight="700" fill="#fff">${p.stop}</text></g>`);
    });
    parts.push(`<g font-family="sans-serif" font-size="12" fill="#3b4a58"><line x1="${pad}" y1="${height - 20}" x2="${(pad + barPx).toFixed(1)}" y2="${height - 20}" stroke="#3b4a58" stroke-width="3"/><text x="${pad}" y="${height - 28}">${fmtMeters(nice)}</text><text x="${width - pad}" y="${height - 14}" text-anchor="end">${planned.road ? "N ↑ · OSRM · © OpenStreetMap contributors" : "N ↑ · schematisk karta, ej skalenlig bakgrund"}</text></g>`);
    return `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Rutt mellan ${pts.length} mätare">${parts.join("")}</svg>`;
  }

  /* Webbläsare: SVG → PNG-bytes (för Excel). Returnerar null om det inte går. */
  async function toPng(planned, { width = 760, height = 520 } = {}) {
    if (typeof document === "undefined" || typeof Image === "undefined") return null;
    try {
      const markup = svg(planned, { width, height });
      const img = new Image();
      const loaded = new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; });
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
      await loaded;
      const canvas = document.createElement("canvas");
      canvas.width = width * 2; canvas.height = height * 2;
      const ctx = canvas.getContext("2d");
      ctx.scale(2, 2);
      ctx.drawImage(img, 0, 0, width, height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      return blob ? { bytes: new Uint8Array(await blob.arrayBuffer()), width, height } : null;
    } catch { return null; }
  }

  return { plan, roadUrl, withRoad, svg, toPng, pickPass, haversine, optimise, mapsLinks, fmtMeters, fmtMinutes, ROAD_FACTOR, MAX_WAYPOINTS, esc };
}));
