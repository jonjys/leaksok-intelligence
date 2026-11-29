const test = require("node:test");
const assert = require("node:assert/strict");
const Parse = require("../src/parse.js");
const History = require("../src/history.js");

const local = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()];

test("svenska och internationella decimaler; saknat är inte noll", () => {
  assert.equal(Parse.parseNumber("5,5"), 5.5);
  assert.equal(Parse.parseNumber("1 234,56"), 1234.56);
  assert.equal(Parse.parseNumber("1.234,56"), 1234.56);
  assert.equal(Parse.parseNumber("1,234.56"), 1234.56);
  assert.equal(Parse.parseNumber("−12,5"), -12.5);
  assert.equal(Parse.parseNumber("12 dB"), 12);
  assert.equal(Parse.parseNumber("0"), 0);
  assert.equal(Parse.parseNumber(""), null);
  assert.equal(Parse.parseNumber("N/A"), null);
  assert.equal(Parse.parseNumber("saknas 5"), null, "Text around a number is not silently a value");
  assert.equal(Parse.parseNumber(null), null);
});

test("datumformat, Excel-serienummer och sommartid", () => {
  assert.deepEqual(local(Parse.parseDate("2026-09-29 04:00")), [2026, 9, 29, 4, 0]);
  assert.deepEqual(local(Parse.parseDate("2026-09-29 4:05")), [2026, 9, 29, 4, 5]);
  assert.deepEqual(local(Parse.parseDate("29.09.2026 04:00")), [2026, 9, 29, 4, 0]);
  assert.deepEqual(local(Parse.parseDate("29/09/2026")), [2026, 9, 29, 0, 0]);
  assert.equal(Parse.parseDate("2026-02-30"), null, "Invalid calendar dates are rejected");
  // Excel serial for 2026-10-25 04:00 (DST ends that night in Europe/Stockholm).
  const serial = 46320 + 4 / 24;
  assert.deepEqual(local(Parse.parseDate(serial)), [2026, 10, 25, 4, 0]);
  assert.deepEqual(local(Parse.parseDate(46110 + 4 / 24)), [2026, 3, 29, 4, 0], "Spring DST day keeps 04:00");
  assert.equal(Parse.parseDate(14730), null, "Postcode-like numbers are not dates");
  const zoned = Parse.parseDate("2026-09-29T02:00:00Z");
  assert.equal(zoned.toISOString(), "2026-09-29T02:00:00.000Z");
  assert.deepEqual(local(Parse.dateFromFileName("Filtrerade mätare 2026-09-08 06-27.xlsx")), [2026, 9, 8, 6, 27]);
});

test("kalenderdagar över sommartidsskifte", () => {
  assert.equal(History.calendarDays(new Date(2026, 9, 24, 4), new Date(2026, 9, 26, 4)), 2);
  assert.equal(History.calendarDays(new Date(2026, 2, 28, 23), new Date(2026, 2, 30, 1)), 2);
});

test("rubrikrad hittas efter rapporthuvud och kolumner kopplas rätt", () => {
  const table = [
    ["Rapport: Leak Detector"], ["Skapad", "2026-09-29 06:30"], [],
    ["Serienummer", "Adress", "Område", "Senaste avläsning", "Senaste värde", "Genomsnittsvärde", "Maxvärde", "Infokod", "Aktiva händelser"],
    ["123", "TESTVÄGEN 1 TUMBA 14730", "TUMBA", "2026-09-29 04:00", "10", "5,2", "12", "", "Läckage"],
    ["124", "TESTVÄGEN 3 TUMBA 14730", "TUMBA", "2026-09-29 04:00", "", "5", "7", "DRY", ""],
    ["125", "TESTVÄGEN 5 TUMBA 14730", "TUMBA", "okänt", "8", "5", "", "", ""],
  ];
  const parsed = Parse.parseTable(table, { name: "export.xlsx" });
  assert.equal(parsed.exportDateSource, "rapporthuvud");
  assert.deepEqual(local(parsed.exportDate), [2026, 9, 29, 6, 30]);
  const [a, b, c] = parsed.rows;
  assert.equal(a.current, 10);
  assert.equal(a.average, 5.2);
  assert.equal(a.max, 12);
  assert.equal(a.activeEvents, "Läckage");
  assert.equal(a.infoCode, "");
  assert.equal(b.current, null, "Missing value kept as null so the meter is known to be in the export");
  assert.equal(b.infoCode, "DRY");
  assert.equal(c.readAt, null);
  assert.equal(c.max, null, "Missing G is not replaced by E");
  assert.ok(parsed.warnings.some((w) => /saknar Senaste värde/.test(w)));
  assert.ok(parsed.warnings.some((w) => /saknar giltigt avläsningsdatum/.test(w)));
});

test("nya avläsningar försvinner inte när exportdatum tolkats för gammalt", () => {
  const table = [
    ["Period från", "2026-08-01"],
    ["Serienummer", "Adress", "Senaste avläsning", "Senaste värde"],
    ["1", "A 1", "2026-09-28 04:00", "5"],
    ["2", "A 2", "2026-09-29 04:00", "9"],
  ];
  const parsed = Parse.parseTable(table, { name: "export utan datum.csv", lastModified: Date.parse("2026-08-02") });
  assert.deepEqual(local(parsed.exportDate).slice(0, 3), [2026, 9, 29]);
  assert.ok(parsed.rows.every((row) => row.readAt));
  assert.ok(parsed.warnings.some((w) => /exportdatum satt till avläsningen/.test(w)));
});

test("CSV med semikolon, citat och BOM", () => {
  const rows = Parse.parseCsvRows('﻿Serienummer;Adress;Senaste värde\n1;"GATAN 1; UPPG A";5,5\n2;"Citat ""x""";7');
  assert.deepEqual(rows[1], ["1", "GATAN 1; UPPG A", "5,5"]);
  assert.equal(rows[2][1], 'Citat "x"');
});

test("jämförelse mot tidigare datum interpolerar aldrig", () => {
  const series = [
    { date: new Date(2026, 8, 1), value: 5 },
    { date: new Date(2026, 8, 20), value: 8 },
    { date: new Date(2026, 8, 29), value: 10 },
  ];
  const prev = History.compare(series, "previous");
  assert.equal(prev.reference.value, 8);
  assert.equal(prev.delta, 2);
  assert.equal(prev.percent, 25);
  const week = History.compare(series, "7");
  assert.equal(week.reference.value, 8, "Closest reading within tolerance; the actual date is shown");
  const short = History.compare(series, "3");
  assert.equal(short.reference, null, "No reading near 3 days back");
  assert.match(short.note, /3 dagar/);
  const month = History.compare(series, "28");
  assert.equal(month.reference.value, 5);
  const zero = History.compare([{ date: new Date(2026, 8, 1), value: 0 }, { date: new Date(2026, 8, 2), value: 4 }]);
  assert.equal(zero.percent, null);
  assert.equal(zero.delta, 4);
});

test("ett citattecken mitt i ett fält är ett vanligt tecken och sväljer inte resten av filen", () => {
  const lines = ["Serienummer;Adress;Senaste avläsning;Senaste värde"];
  for (let i = 0; i < 10; i++) lines.push(`${100 + i};${i === 2 ? 'STORGATAN 5" A TUMBA' : `STORGATAN ${i} TUMBA`};2026-09-29 04:00;${i + 1}`);
  const parsed = Parse.parseTable(Parse.parseCsvRows(lines.join("\n")), { name: "x 2026-09-29.csv" });
  assert.equal(parsed.rows.length, 10);
  assert.equal(parsed.rows[2].address, 'STORGATAN 5" A TUMBA');
  assert.equal(parsed.rows[2].current, 3);
  assert.equal(parsed.rows[9].id, "109");
  // Citat i början av ett fält fungerar som förut, även med dubblerade citattecken.
  assert.deepEqual(Parse.parseCsvRows('a;"b;c";d\n"x ""y""";2;3'), [["a", "b;c", "d"], ['x "y"', "2", "3"]]);
  // Blanksteg före citattecknet: fältet är fortfarande citerat och kolumnerna förskjuts inte.
  assert.deepEqual(Parse.parseCsvRows('a; "b;c"; d\n1,2'), [["a", " b;c", " d"], ["1,2"]]);
});

test("CSV läses som UTF-8 och annars som Windows-1252 (Excel på svensk Windows)", () => {
  const cp1252 = (s) => Uint8Array.from([...s].map((c) => ({ "ä": 0xe4, "Ä": 0xc4, "ö": 0xf6, "Ö": 0xd6, "å": 0xe5, "Å": 0xc5, "é": 0xe9 }[c] ?? c.charCodeAt(0))));
  const text = "Serienummer;Adress;Område;Senaste avläsning;Senaste värde;Genomsnittsvärde;Maxvärde\r\n111;GRÖDINGEVÄGEN 1 GRÖDINGE 14750;GRÖDINGE;2026-09-29 04:00;5;4;9\r\n";
  const ansi = Parse.decodeCsv(cp1252(text).buffer);
  assert.equal(ansi, text);
  const parsed = Parse.parseTable(Parse.parseCsvRows(ansi), { name: "x 2026-09-29.csv" });
  assert.equal(parsed.rows[0].address, "GRÖDINGEVÄGEN 1 GRÖDINGE 14750");
  assert.equal(parsed.rows[0].current, 5);
  // UTF-8, med och utan BOM, läses som förut.
  const utf8 = new TextEncoder().encode(text);
  assert.equal(Parse.decodeCsv(utf8.buffer), text);
  assert.equal(Parse.decodeCsv(Uint8Array.from([0xef, 0xbb, 0xbf, ...utf8])).replace(/^﻿/, ""), text);
  // Windows-1252 där rubriken hittas även som UTF-8 (Brusvärde) läses ändå som Windows-1252.
  const brus = text.replace("Senaste värde", "Brusvärde");
  assert.equal(Parse.decodeCsv(cp1252(brus)), brus);
});

test("en enstaka felaktig byte i en UTF-8-CSV gör inte hela filen till Windows-1252", () => {
  const withStrayByte = (text, marker) => {
    const [before, after] = text.split(marker);
    return Uint8Array.from([...new TextEncoder().encode(before), 0xe9, ...new TextEncoder().encode(after)]);
  };
  const text = "Serienummer;Adress;Område;Senaste avläsning;Senaste värde;Genomsnittsvärde;Maxvärde\r\n"
    + "111;GRÖDINGEVÄGEN 1 GRÖDINGE 14750;GRÖDINGE;2026-09-29 04:00;5;4;9\r\n"
    + "222;VÅRSTAVÄGEN @2 VÅRSTA 14791;VÅRSTA;2026-09-29 04:00;7;6;8\r\n";
  const parsed = Parse.parseTable(Parse.parseCsvRows(Parse.decodeCsv(withStrayByte(text, "@"))), { name: "x 2026-09-29.csv" });
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0].address, "GRÖDINGEVÄGEN 1 GRÖDINGE 14750");
  assert.equal(parsed.rows[1].address, "VÅRSTAVÄGEN �2 VÅRSTA 14791", "Bara den trasiga byten ersätts");
  assert.equal(parsed.rows[1].area, "VÅRSTA");
  // Rubrik som hittas även med fel teckenkodning: adresser och områden behåller å/ä/ö.
  const brus = Parse.parseTable(Parse.parseCsvRows(Parse.decodeCsv(withStrayByte(text.replace("Senaste värde", "Brusvärde"), "@"))), { name: "x 2026-09-29.csv" });
  assert.equal(brus.rows[0].address, "GRÖDINGEVÄGEN 1 GRÖDINGE 14750");
  assert.equal(brus.rows[0].area, "GRÖDINGE");
  assert.equal(brus.rows[1].current, 7);
  // UTF-8-rubrik med fler trasiga byte än giltiga tecken i raderna: rubriken avgör.
  const cp1252Rows = Uint8Array.from([...new TextEncoder().encode("Serienummer;Adress;Senaste värde\n"), ...[..."1;G\xd6TGATAN \xc5\xc4\xd6 1;5\n2;\xc5SV\xc4GEN 2;6\n"].map((c) => c.charCodeAt(0))]);
  const mixed = Parse.parseTable(Parse.parseCsvRows(Parse.decodeCsv(cp1252Rows)), { name: "x 2026-09-29.csv" });
  assert.equal(mixed.rows.length, 2);
  assert.equal(mixed.rows[1].current, 6);
});

test("LeakSöks egen arbetslista avvisas som import med tydligt besked", () => {
  const own = [["Adress", "Serienummer", "Status", "Senast avläst", "Senaste värde", "Förändring sedan föreg. avläsning", "Huvudorsak", "Rekommenderad kontroll"], ["STORGATAN 1 TUMBA", "123", "MISSTÄNK", "2026-09-29", 12, 3, "Ny nivå", "Lyssna"]];
  assert.throws(() => Parse.parseTable(own, { name: "Leaksok-Arbetslista-2026-09-30-1-matare.xlsx" }), /LeakSöks egen arbetslista/);
  const analysis = [["Adress", "Serienummer", "Område", "Status", "Senaste avläsning", "Senaste värde", "Jämförelsenivå"], ["STORGATAN 1 TUMBA", "123", "TUMBA", "MISSTÄNK", "2026-09-29 04:00", 12, 9]];
  assert.throws(() => Parse.parseTable(analysis, { name: "analys.xlsx" }), /LeakSöks egen arbetslista/);
  assert.equal(Parse.isOwnWorkbook(["Arbetslista", "Analysunderlag", "Definitioner"]), true);
  assert.equal(Parse.isOwnWorkbook(["Filtrerade mätare"]), false);
  // En Kamstrup-export påverkas inte.
  const kamstrup = [["Serienummer", "Adress", "Område", "Senaste avläsning", "Senaste värde", "Genomsnittsvärde", "Maxvärde", "Infokod"], ["123", "STORGATAN 1 TUMBA", "TUMBA", "2026-09-29 04:00", 12, 9, 15, ""]];
  assert.equal(Parse.parseTable(kamstrup, { name: "x 2026-09-29.csv" }).rows.length, 1);
});
