/* Visningsläge: påhittad stad med påhittade mätare, adresser, värden och beslut.

   Används bara i visningsläget (index.html?visning) för att visa appen på
   kontoret eller för en leverantör utan riktiga serienummer, adresser eller
   utfall. Inget här kommer från en riktig export. Gatunamnen är uppdiktade
   (Visningsvägen, Provstigen …), postnumren 999 xx finns inte och serienumren
   börjar på 77.

   build(now) ger:
   - files: CSV-text i Kamstrups exportformat, en per vardag i 16 veckor, som
     importeras precis som riktiga filer (samma parser och samma analys);
   - addresses: ett adressregister i samma format som /api/addresses, så att
     kartan visar mätarna utan att fråga kommunens karta;
   - labels: några registrerade läckor, lagningar och besök, så att Din
     träffsäkerhet, Lagade och besöksutfall har innehåll.
   Samma datum ger alltid samma data. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.LeakDemo = api;
}(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const DAY = 86400000;
  const WEEKS = 16;
  const HEADER = ["Mätare av intresse", "Serienummer", "Adress", "Område", "Senaste avläsning", "Senaste värde", "Genomsnittsvärde", "Maxvärde", "Infokod", "Aktiva händelser", "Stängda händelser"];
  const pad = (n) => String(n).padStart(2, "0");
  const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const stamp = (d) => `${dayKey(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const fileStamp = (d) => `${dayKey(d)} ${pad(d.getHours())}-${pad(d.getMinutes())}`;

  function rng(seed) {
    let s = Math.imul((seed >>> 0) ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Påhittade gator: startpunkt (SWEREF 99 18 00), riktning i grader och antal hus.
  const TOWNS = { NORRBY: "99901", MITTBY: "99902", SÖDERBY: "99903" };
  const STREETS = [
    { road: "VISNINGSVÄGEN", town: "MITTBY", n: 6565204, e: 141276, dir: 80, houses: 36 },
    { road: "PROVSTIGEN", town: "MITTBY", n: 6564952, e: 141384, dir: 350, houses: 24 },
    { road: "EXEMPELGRÄND", town: "MITTBY", n: 6565474, e: 141780, dir: 100, houses: 20 },
    { road: "MÖNSTERVÄGEN", town: "NORRBY", n: 6565708, e: 141096, dir: 70, houses: 34 },
    { road: "SKISSGATAN", town: "NORRBY", n: 6565996, e: 141492, dir: 160, houses: 22 },
    { road: "UTKASTVÄGEN", town: "NORRBY", n: 6566212, e: 140988, dir: 95, houses: 28 },
    { road: "MODELLVÄGEN", town: "SÖDERBY", n: 6564628, e: 141060, dir: 85, houses: 32 },
    { road: "TESTBACKEN", town: "SÖDERBY", n: 6564340, e: 141528, dir: 20, houses: 22 },
    { road: "RITNINGSVÄGEN", town: "SÖDERBY", n: 6564088, e: 141024, dir: 75, houses: 30 },
    { road: "SKALVÄGEN", town: "MITTBY", n: 6565330, e: 142536, dir: 190, houses: 26 },
  ];
  const houseSpacing = 38, sideOffset = 16;
  function position(street, house) {
    const along = Math.floor((house - 1) / 2) * houseSpacing;
    const side = house % 2 ? 1 : -1;
    const a = (street.dir * Math.PI) / 180;
    // dir i grader från norr medurs.
    const dn = Math.cos(a) * along - Math.sin(a) * side * sideOffset;
    const de = Math.sin(a) * along + Math.cos(a) * side * sideOffset;
    return [Math.round(street.n + dn), Math.round(street.e + de)];
  }

  // Senaste export i dag 06:30 (i går om klockan inte hunnit dit), övriga
  // exporter på vardagar bakåt. Då ser visningen alltid färsk ut.
  function workdays(now) {
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 6, 30);
    if (now < end) end.setDate(end.getDate() - 1);
    const out = [new Date(end)];
    for (const d = new Date(end); out.length < WEEKS * 5;) {
      d.setDate(d.getDate() - 1);
      if (![0, 6].includes(d.getDay())) out.unshift(new Date(d));
    }
    return out;
  }

  /* Scenarier per adress. w = vardagens index (0 = äldst), N = antal vardagar.
     Varje funktion ger { v, info?, events?, rank?, skip? } för dagen. */
  function scenarios(N) {
    const last = (k) => (w) => w >= N - k;
    return {
      // Nya läckor som både LeakSök och Kamstrup ser, med kurvan före Kamstrup.
      "VISNINGSVÄGEN 12": (w, base) => ({ v: w >= N - 9 ? base + 26 : base, rank: last(3)(w) ? 2 : null }),
      "PROVSTIGEN 5": (w, base) => ({ v: w >= N - 12 ? base + 17 : base, events: last(9)(w) ? "Läckage" : "" }),
      "MÖNSTERVÄGEN 21": (w, base) => ({ v: w >= N - 4 ? base + 30 : base, rank: last(2)(w) ? 1 : null }),
      // Bara LeakSök: tydligt nivåskifte, gradvis ökning och ny signal i dag.
      "SKISSGATAN 3": (w, base) => ({ v: w >= N - 6 ? base + 14 : base }),
      "MODELLVÄGEN 17": (w, base) => ({ v: w < N - 25 ? base : Math.round(base + (w - (N - 25)) * 0.6) }),
      "UTKASTVÄGEN 9": (w, base) => ({ v: w === N - 1 ? base + 23 : base }),
      // Bara Kamstrup: rang men oförändrad nivå; ljudhändelse utan nivåändring.
      "RITNINGSVÄGEN 14": (w, base) => ({ v: base, rank: last(10)(w) ? 3 : null }),
      "SKALVÄGEN 6": (w) => ({ v: 58, rank: last(12)(w) ? 4 : null }),
      "SKALVÄGEN 19": (w, base) => ({ v: base, events: last(6)(w) ? "Läckage" : "" }),
      // Huvudledning? Samtidig ökning som avtar utåt från Exempelgränd 10.
      "EXEMPELGRÄND 4": (w, base) => ({ v: w >= N - 7 ? base + 6 : base }),
      "EXEMPELGRÄND 6": (w, base) => ({ v: w >= N - 7 ? base + 12 : base }),
      "EXEMPELGRÄND 8": (w, base) => ({ v: w >= N - 7 ? base + 20 : base }),
      "EXEMPELGRÄND 10": (w, base) => ({ v: w >= N - 7 ? base + 31 : base, rank: last(3)(w) ? 1 : null }),
      "EXEMPELGRÄND 12": (w, base) => ({ v: w >= N - 7 ? base + 19 : base }),
      "EXEMPELGRÄND 14": (w, base) => ({ v: w >= N - 7 ? base + 11 : base }),
      "EXEMPELGRÄND 16": (w, base) => ({ v: w >= N - 7 ? base + 5 : base }),
      // Registrerade läckor som lagats (Din träffsäkerhet, Lagade enligt kurvan).
      "TESTBACKEN 7": (w, base) => ({ v: w >= 20 && w < 45 ? base + 20 : base }),
      "PROVSTIGEN 14": (w, base) => ({ v: w >= 30 && w < 52 ? base + 15 : base }),
      "RITNINGSVÄGEN 3": (w, base) => ({ v: w >= 12 && w < 38 ? base + 24 : base }),
      // Konstaterad läcka som väntar på lagning.
      "VISNINGSVÄGEN 30": (w, base) => ({ v: w >= N - 22 ? base + 18 : base }),
      // Efter mätaren: ny LEAK-kod, och ständigt flöde i ett flerbostadshus.
      "SKISSGATAN 11": (w, base) => ({ v: base, info: last(3)(w) ? "LEAK" : "" }),
      "EXEMPELGRÄND 1": (w) => ({ v: 88 + (w % 4), info: "LEAK" }),
      // Tillfällig topp som gått tillbaka och en mätare som slutat skicka.
      "PROVSTIGEN 2": (w, base) => ({ v: w === N - 15 ? base + 40 : base }),
      "UTKASTVÄGEN 2": (w, base) => (w >= N - 5 ? { skip: true } : { v: base }),
      // Smygande ökning över hela perioden.
      "MODELLVÄGEN 3": (w, base) => ({ v: Math.round(base + (w / N) * 9) }),
    };
  }

  function build(now = new Date()) {
    const days = workdays(now);
    const N = days.length;
    const special = scenarios(N);
    const meters = [];
    let serial = 77000100;
    for (const street of STREETS) {
      for (let h = 1; h <= street.houses; h++) {
        const key = `${street.road} ${h}`;
        const r = rng(serial);
        const kind = r();
        const base = kind < 0.04 ? 55 + Math.round(r() * 15) : kind < 0.14 ? 20 + Math.round(r() * 14) : 3 + Math.round(r() * 11);
        const jitter = Math.max(1, Math.round(base * (kind > 0.93 ? 0.35 : 0.1)));
        meters.push({ serial: String(serial++), key, street, house: h, base, jitter, scenario: special[key] || null });
      }
    }
    const files = days.map((day, w) => {
      const rows = [HEADER];
      for (const m of meters) {
        const p = m.scenario ? m.scenario(w, m.base) : { v: m.base };
        if (p.skip) continue;
        const r = rng(Number(m.serial) * 997 + w);
        const quiet = m.scenario && !/^(EXEMPELGRÄND 1|SKALVÄGEN 6)$/.test(m.key);
        const noise = Math.round((r() - 0.5) * 2 * (quiet ? Math.max(1, Math.round(m.jitter / 2)) : m.jitter));
        const value = Math.max(0, p.v + noise);
        const readAt = new Date(day); readAt.setHours(4, 10, 0, 0);
        const from = Math.max(0, w - 21);
        const window = [];
        for (let k = from; k <= w; k++) { const q = m.scenario ? m.scenario(k, m.base) : { v: m.base }; if (!q.skip) window.push(q.v); }
        const avg = window.length ? Math.round((window.reduce((a, b) => a + b, 0) / window.length) * 10) / 10 : "";
        rows.push([p.rank || "", m.serial, `${m.street.road} ${m.house} ${m.street.town} ${TOWNS[m.street.town]}`, m.street.town,
          stamp(readAt), value, avg, window.length ? Math.max(...window) : "", p.info || "", p.events || "", ""]);
      }
      const text = rows.map((row) => row.map((cell) => { const t = String(cell ?? ""); return /[;"\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; }).join(";")).join("\n");
      return { name: `Filtrerade mätare ${fileStamp(day)}.csv`, text };
    });

    const addresses = { version: 1, crs: "EPSG:3011", fetchedAt: new Date(days[N - 1]).toISOString(), rows: [] };
    for (const street of STREETS) for (let h = 1; h <= street.houses; h++) {
      const [n, e] = position(street, h);
      addresses.rows.push([street.road, String(h), TOWNS[street.town], street.town, n, e]);
    }

    const bySerial = new Map(meters.map((m) => [m.key, m.serial]));
    const at = (w) => dayKey(days[Math.max(0, Math.min(N - 1, w))]);
    const stampAt = (w) => `${at(w)}T12:00:00.000Z`;
    const addr = (key) => { const m = meters.find((x) => x.key === key); return `${m.street.road} ${m.house} ${m.street.town} ${TOWNS[m.street.town]}`; };
    const label = (key, fields) => [bySerial.get(key), { ...fields, source: "fältbeslut", address: addr(key), serial: bySerial.get(key) }];
    const labels = Object.fromEntries([
      label("TESTBACKEN 7", { type: "repaired", confirmedDate: at(28), repairedDate: at(45), lineType: "SV", at: stampAt(45), notedDate: at(45), visits: [{ date: at(28), outcome: "leak_found", at: stampAt(28) }] }),
      label("PROVSTIGEN 14", { type: "repaired", confirmedDate: at(36), repairedDate: at(52), lineType: "SV", at: stampAt(52), notedDate: at(52), visits: [{ date: at(33), outcome: "no_leak", at: stampAt(33) }, { date: at(36), outcome: "leak_found", at: stampAt(36) }] }),
      label("RITNINGSVÄGEN 3", { type: "repaired", confirmedDate: at(20), repairedDate: at(38), lineType: "AV", at: stampAt(38), notedDate: at(38) }),
      label("VISNINGSVÄGEN 30", { type: "leak", confirmedDate: at(N - 15), lineType: "SV", at: stampAt(N - 15), visits: [{ date: at(N - 15), outcome: "leak_found", at: stampAt(N - 15) }] }),
      label("MÖNSTERVÄGEN 21", { type: "manual_dispatch", at: stampAt(N - 1), notedDate: at(N - 1), visits: [{ date: at(N - 2), outcome: "no_access", at: stampAt(N - 2) }] }),
    ]);
    const tripList = ["VISNINGSVÄGEN 12", "EXEMPELGRÄND 10", "PROVSTIGEN 5"].map((key) => ({ id: bySerial.get(key) }));
    return { files, addresses, labels, tripList, exportDays: N, meters: meters.length, latest: days[N - 1] };
  }

  // Visningsläget väljs med ?visning i adressen. Flaggan sätts innan övriga
  // skript körs, så att AI, lagring och kartans minne kan hålla sig borta.
  const active = typeof location !== "undefined" && /[?&]visning(?:[=&]|$)/.test(location.search || "");
  if (active) globalThis.LEAKSOK_DEMO = true;

  return { build, STREETS, TOWNS, HEADER, active };
}));
