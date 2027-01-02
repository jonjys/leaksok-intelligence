// Installera och offline: sw.js regler, manifestet, ikonerna och att sidans
// filer går att spara för offline (tests/offline-browser.cjs kör det på riktigt).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const SW = require('../sw.js');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const scope = 'https://leaksok.example/';

test('alla egna filer i index.html finns, och biblioteken kommer från tillåtna CDN', () => {
  const urls = SW.assetUrls(html, scope);
  const own = urls.filter((u) => u.startsWith(scope));
  const cdn = urls.filter((u) => !u.startsWith(scope));
  assert.ok(own.length > 30, 'skript, stilmallar, manifest och ikoner');
  for (const href of own) {
    const file = decodeURIComponent(new URL(href).pathname);
    assert.ok(fs.existsSync(path.join(root, file)), `saknas: ${file}`);
  }
  assert.deepEqual(cdn.map((u) => new URL(u).hostname).sort(), ['cdn.jsdelivr.net', 'cdn.jsdelivr.net', 'cdn.sheetjs.com']);
  for (const need of ['src/app.js', 'src/offline.js', 'src/offline.css', 'manifest.webmanifest', 'icons/apple-touch-icon.png', 'icons/icon.svg']) {
    assert.ok(own.some((u) => new URL(u).pathname === '/' + need), need);
  }
});

test('alla skript och stilmallar bär samma ?v= (versionskollen läser offline.js)', () => {
  const stamps = new Set([...html.matchAll(/\.\/src\/[\w-]+\.(?:js|css)\?v=([^"']+)/g)].map((m) => m[1]));
  assert.equal(stamps.size, 1, `olika versioner: ${[...stamps].join(', ')}`);
  assert.match(html, /src\/offline\.js\?v=/);
});

test('assetUrls hoppar över api, andra värdar och ankare', () => {
  const page = `<link rel="stylesheet" href="./a.css?v=1"><script src="/api/x.js"></script>
    <script src="https://evil.example/x.js"></script><script src="http://cdn.jsdelivr.net/x.js"></script>
    <link rel="preconnect" href="https://tile.openstreetmap.org"><script src="./b.js?v=1#x"></script><script>inline()</script>`;
  assert.deepEqual(SW.assetUrls(page, scope), [scope + 'a.css?v=1', scope + 'b.js?v=1']);
});

test('kind: vad service workern tar hand om', () => {
  const k = (method, href, mode = 'no-cors') => SW.kind(method, href, mode, scope);
  assert.equal(k('GET', scope, 'navigate'), 'page');
  assert.equal(k('GET', scope + '?shared=1', 'navigate'), 'page');
  assert.equal(k('GET', scope + 'index.html', 'cors'), 'page');
  assert.equal(k('GET', scope + 'src/app.js?v=1'), 'file');
  assert.equal(k('GET', scope + 'icons/icon-192.png'), 'file');
  assert.equal(k('GET', 'https://cdn.sheetjs.com/xlsx-0.20.2/package/dist/xlsx.full.min.js'), 'cdn');
  assert.equal(k('GET', 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css'), 'cdn');
  assert.equal(k('POST', scope + '?share-target', 'navigate'), 'share');
  // Går förbi orört:
  assert.equal(k('GET', scope + 'api/addresses', 'cors'), null);
  assert.equal(k('POST', scope + 'api/ai-review', 'cors'), null);
  assert.equal(k('POST', scope, 'navigate'), null);
  assert.equal(k('GET', scope + 'sw.js'), null);
  assert.equal(k('GET', scope + 'docs/x.html', 'navigate'), null);
  assert.equal(k('GET', 'https://tile.openstreetmap.org/1/1/1.png'), null);
  assert.equal(k('GET', 'https://routing.openstreetmap.de/route'), null);
  assert.equal(k('POST', 'https://cdn.sheetjs.com/x'), null);
  assert.equal(k('GET', 'https://other.example/'), null);
});

test('kind respekterar en scope i en undermapp', () => {
  const sub = 'https://host.example/leaksok/';
  assert.equal(SW.kind('GET', sub, 'navigate', sub), 'page');
  assert.equal(SW.kind('GET', sub + 'api/ai-review', 'cors', sub), null);
  assert.equal(SW.kind('GET', 'https://host.example/annat.js', 'no-cors', sub), null);
});

test('nextVersions håller den senaste och den förra versionen', () => {
  const v1 = [scope + 'a.js?v=1', scope + 'b.css?v=1', 'https://cdn.jsdelivr.net/l@1/l.js'];
  const v2 = [scope + 'a.js?v=2', scope + 'b.css?v=2', 'https://cdn.jsdelivr.net/l@1/l.js'];
  const v3 = [scope + 'a.js?v=3', scope + 'b.css?v=3', 'https://cdn.jsdelivr.net/l@2/l.js'];
  const icon = scope + 'icons/icon-192.png', page = scope;

  let step = SW.nextVersions(null, v1, [...v1, icon, page]);
  assert.deepEqual(step.remove, []);
  assert.deepEqual(step.meta.previous, []);

  step = SW.nextVersions(step.meta, v1, [...v1, icon, page]);
  assert.deepEqual(step.meta.previous, [], 'samma version flyttar inget');

  step = SW.nextVersions(step.meta, v2, [...v1, ...v2, icon, page]);
  assert.deepEqual(step.remove, [], 'förra versionen finns kvar');
  assert.deepEqual(step.meta.previous, [...v1].sort());

  step = SW.nextVersions(step.meta, v3, [...new Set([...v1, ...v2, ...v3]), icon, page]);
  assert.deepEqual(step.remove.sort(), [scope + 'a.js?v=1', scope + 'b.css?v=1'].sort(), 'äldst bort, delad CDN-fil kvar i v2');

  step = SW.nextVersions(step.meta, v3, [...v2, ...v3, icon, page]);
  assert.deepEqual(step.remove, [], 'samma version igen: v2 kvar som förra');

  assert.deepEqual(SW.nextVersions({ current: 'trasig' }, v1, [...v1]).remove, [], 'trasig meta');
});

test('sharedName lägger till ändelse från filtypen när den saknas', () => {
  assert.equal(SW.sharedName('Leak Detector 2026-12-01.xlsx', ''), 'Leak Detector 2026-12-01.xlsx');
  assert.equal(SW.sharedName('export', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), 'export.xlsx');
  assert.equal(SW.sharedName('export', 'text/csv; charset=utf-8'), 'export.csv');
  assert.equal(SW.sharedName('C:\\Users\\x\\data.CSV', 'text/csv'), 'data.CSV');
  assert.equal(SW.sharedName('', 'application/vnd.ms-excel'), 'delad-export.xls');
  assert.equal(SW.sharedName('bild.png', 'image/png'), 'bild.png', 'okänd typ: appen säger själv nej');
});

test('manifestet: installerbart, svenskt, och Dela/Öppna med tar emot exporter', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.lang, 'sv');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.ok(manifest.name && manifest.short_name.length <= 12);
  const size = (file) => { const b = fs.readFileSync(path.join(root, file)); assert.equal(b.toString('ascii', 1, 4), 'PNG', file); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
  for (const icon of manifest.icons) {
    assert.ok(fs.existsSync(path.join(root, icon.src)), icon.src);
    if (icon.type === 'image/png') assert.deepEqual(size(icon.src), icon.sizes.split('x').map(Number), icon.src);
  }
  assert.ok(manifest.icons.some((i) => i.purpose === 'maskable'));
  assert.ok(manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'any'));
  assert.deepEqual(size('icons/apple-touch-icon.png'), [180, 180]);
  const share = manifest.share_target;
  assert.equal(share.method, 'POST');
  assert.equal(share.enctype, 'multipart/form-data');
  assert.equal(SW.kind('POST', new URL(share.action, scope).href, 'navigate', scope), 'share');
  assert.equal(share.params.files[0].name, 'exports', 'samma namn som sw.js läser');
  assert.match(fs.readFileSync(path.join(root, 'sw.js'), 'utf8'), /form\.getAll\("exports"\)/);
  const accepted = Object.values(manifest.file_handlers[0].accept).flat();
  assert.deepEqual(accepted.sort(), ['.csv', '.xls', '.xlsx']);
});

test('publiceras: sw.js, manifest och ikoner stängs inte ute och cachas inte hårt', () => {
  const ignored = fs.readFileSync(path.join(root, '.vercelignore'), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  for (const file of ['sw.js', 'manifest.webmanifest', 'icons', 'src']) assert.ok(!ignored.includes(file), file);
  const vercel = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
  const header = (source) => vercel.headers.find((h) => h.source === source)?.headers.find((h) => h.key === 'Cache-Control')?.value;
  assert.match(header('/sw.js'), /max-age=0/);
  assert.match(header('/manifest.webmanifest'), /max-age=0/);
});

test('installera-knappen finns i båda menyerna och visas bara när det går', () => {
  assert.match(html, /data-info="install"[^>]*class="install-item"/);
  const field = fs.readFileSync(path.join(root, 'src/field-mode.js'), 'utf8');
  assert.match(field, /data-more="install" class="install-item"/);
  assert.match(field, /\["week", "kamstrup", "demo", "install", "rules", "backup", "restore", "lock"\]/);
  assert.match(fs.readFileSync(path.join(root, 'src/offline.css'), 'utf8'), /body:not\(\.can-install\) \.install-item \{ display: none !important; \}/);
});
