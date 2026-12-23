// Jede eigene JS/CSS-Datei in index.html trägt dieselbe Version (?v=…), damit Browser nach einem Update
// nicht mit alten Dateien aus dem Zwischenspeicher weiterarbeiten. Bei Änderungen die Version erhöhen.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
test('index.html: eigene Dateien mit einheitlicher Version', () => {
  const html = fs.readFileSync(__dirname + '/../index.html', 'utf8');
  const refs = [...html.matchAll(/(?:src|href)="((?:js|css)\/[^"]+)"/g)].map(m => m[1]).filter(r => !r.startsWith('js/vendor/'));
  assert.ok(refs.length > 10);
  const versions = new Set(refs.map(r => (r.split('?v=')[1] || '')));
  assert.equal(versions.size, 1, 'alle mit derselben ?v=');
  assert.ok([...versions][0], 'Version fehlt');
});
