const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

// Det som serveras publikt får inte innehålla verkliga mätare med adress och
// utfall. Fältfacit registreras som beslut i den egna arbetsytan.
const root = path.join(__dirname, "..");

test("appens kod innehåller inga inbäddade beslut för verkliga mätare", () => {
  for (const file of fs.readdirSync(path.join(root, "src")).filter((f) => f.endsWith(".js"))) {
    const source = fs.readFileSync(path.join(root, "src", file), "utf8");
    assert.doesNotMatch(source, /serial:\s*"\d{6,}"/, `${file}: inbäddat serienummer`);
    assert.doesNotMatch(source, /address:\s*"[A-ZÅÄÖ][A-ZÅÄÖÉ -]{3,}\d/, `${file}: inbäddad adress`);
    assert.doesNotMatch(source, /source:\s*"inbyggt facit"/, `${file}: inbyggt facit`);
  }
});

test("tester, dokumentation och CI publiceras inte", () => {
  const ignored = fs.readFileSync(path.join(root, ".vercelignore"), "utf8").split(/\r?\n/).map((l) => l.trim());
  for (const entry of ["tests", "docs", ".github", "test-results"]) assert.ok(ignored.includes(entry), `${entry} i .vercelignore`);
  for (const needed of ["src", "server", "api", "index.html"]) assert.ok(!ignored.includes(needed), `${needed} måste publiceras`);
});
