// Tests für Fachlogik und Scan-Platz (mit Demo-Datenzugriff). Start: node --test tests/
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
for (const f of ['util', 'logic', 'data/schnittstelle', 'data/demo', 'scan']) require('../js/' + f + '.js');
const {logic: L, data, scan} = globalThis.RS;

test('Pakete nach Gewichtsgrenze, gleichmäßig verteilt', () => {
  assert.deepEqual(L.splitWeights(33.6, 21), [16.8, 16.8]);
  assert.deepEqual(L.splitWeights(21, 21), [21]);
  assert.deepEqual(L.splitWeights(21.1, 21).length, 2);
  assert.deepEqual(L.splitWeights(3, 21), [3]);
  assert.equal(L.splitWeights(null, 21), null);
});

test('Palette per Tag oder Kennzeichen, Freitext nur Warnung', () => {
  const c = {};
  assert.ok(L.isPalette({tags: ['palette'], note: ''}, c));
  assert.ok(L.isPalette({tags: [], note: 'bitte #Palette'}, c));
  assert.ok(!L.isPalette({tags: [], note: 'evtl. Palette?'}, c));
  assert.ok(L.paletteWarn({tags: [], note: 'evtl. Palette?'}, c));
});

test('Stapel-Reihenfolge Normal · Hinweis · Palette · Klären', () => {
  const o = (no, extra) => Object.assign({no, items: [{sku: 'A', qty: 1}], weightKg: 5, note: '', tags: []}, extra);
  const groups = L.groupStacks([o('4', {weightKg: null}), o('3', {tags: ['Palette']}), o('2', {note: 'x'}), o('1')], () => ({}));
  assert.deepEqual(groups.map(g => g.stack.key), ['normal', 'hinweis', 'palette', 'klaeren']);
});

test('Auswertung: stornierte Labels zählen nicht', () => {
  const log = [
    {at: 1, type: 'paket', orderId: 'a', tracking: 't1', carrier: 'DHL', items: 2},
    {at: 2, type: 'paket', orderId: 'a', tracking: 't2', carrier: 'DHL', items: 2},
    {at: 3, type: 'storno', orderId: 'a', tracking: 't2', carrier: 'DHL', items: 2},
    {at: 4, type: 'palette', orderId: 'b', tracking: '', carrier: 'Spedition', items: 10}
  ];
  assert.deepEqual(L.stats(log, 0, 10), {orders: 2, pk: 1, pal: 1, art: 12, byCar: {DHL: 1}});
});

test('CSV mit BOM und Semikolon', () => {
  assert.equal(L.csv([['a', 'b"c']]), '﻿"a";"b""c"');
});

// ---------- Scan-Platz ----------
function setup() {
  const ds = data.check(data.createDemoDataSource(null));
  let clock = 1_000_000_000_000;
  const printed = [];
  let customers = [];
  const st = scan.createScanStation({
    ds, now: () => clock, onChange: () => {}, printLabels: d => printed.push(...d),
    customerOf: id => L.withDefaults(customers.find(c => c.id === id))
  });
  return {
    ds, st, printed,
    async init() { customers = await ds.getCustomers(); },
    tick(ms) { clock += ms; },
    async order(no) { return (await ds.findOrdersByCode(no))[0]; },
    async scan(code) { clock += 2000; await st.handleScan(code); return st.state.panel; }
  };
}

test('Normalfall: Scan per Billbee-ID → grün, 3 Labels, versendet', async () => {
  const t = setup(); await t.init();
  const o = await t.order('10454');           // 5 × 8,4 + 2 × 6,1 = 54,2 kg → 3 Pakete
  const p = await t.scan(o.id);
  assert.equal(p.cls, 'green');
  assert.equal(t.printed.length, 3);
  const after = await t.order(o.id);
  assert.equal(after.status, 'versendet');
  assert.deepEqual(after.shipments.map(s => s.weightKg), [18.1, 18.1, 18.1]);
});

test('Bereits versendet → orange, erneuter Scan erzeugt Zusatzpaket', async () => {
  const t = setup(); await t.init();
  const o = await t.order('10453');
  await t.scan(o.id);
  assert.equal((await t.scan(o.id)).cls, 'orange');
  assert.equal((await t.scan(o.id)).cls, 'green');
  assert.equal((await t.order(o.id)).shipments.length, 3);
});

test('Hinweis → gelb, Label erst nach erneutem Scan', async () => {
  const t = setup(); await t.init();
  const o = await t.order('10455');
  assert.equal((await t.scan(o.id)).cls, 'yellow');
  assert.equal(t.printed.length, 0);
  assert.equal((await t.scan(o.id)).cls, 'green');
  assert.equal(t.printed.length, 1);
});

test('Hinweis-Bestätigung verfällt nach 60 s', async () => {
  const t = setup(); await t.init();
  const o = await t.order('10455');
  await t.scan(o.id); t.tick(61000);
  assert.equal((await t.scan(o.id)).cls, 'yellow');
});

test('Doppelscan innerhalb 1,5 s wird ignoriert', async () => {
  const t = setup(); await t.init();
  const o = await t.order('10455');
  await t.scan(o.id); t.tick(-1500);           // zweiter Scan 0,5 s später
  await t.st.handleScan(o.id);
  assert.equal(t.printed.length, 0);
  assert.equal(t.st.state.panel.cls, 'yellow');
});

test('Storniert, unbekannt, Gewicht fehlt → rot', async () => {
  const t = setup(); await t.init();
  assert.equal((await t.scan((await t.order('10461')).id)).t, 'Bestellung storniert');
  assert.equal((await t.scan('999')).t, 'Unbekannte Bestellung');
  assert.equal((await t.scan((await t.order('10459')).id)).t, 'Gewicht fehlt');
});

test('Palette per Tag → blau, kein Label, Spedition offen', async () => {
  const t = setup(); await t.init();
  const o = await t.order('10457');
  assert.equal((await t.scan(o.id)).cls, 'blue');
  assert.equal(t.printed.length, 0);
  assert.ok((await t.order(o.id)).spedition);
});

test('CMD-PALETTE und CMD-STORNO', async () => {
  const t = setup(); await t.init();
  const a = await t.order('10453');
  await t.scan('CMD-PALETTE');
  assert.equal((await t.scan(a.id)).cls, 'blue');

  const b = await t.order('10451');
  await t.scan(b.id);
  await t.scan('CMD-STORNO');
  assert.equal((await t.scan(b.id)).t, 'Label storniert');
  const after = await t.order(b.id);
  assert.equal(after.status, 'fulfillment');
  assert.equal(L.activeShip(after).length, 0);
  const log = await t.ds.listLog(0, Infinity);
  assert.deepEqual(log.map(l => l.type), ['palette', 'paket', 'storno']);
});

test('Fehler im Datenzugriff → rot, Scan-Platz bleibt bedienbar', async () => {
  const t = setup(); await t.init();
  const o = await t.order('10451');
  t.ds.createLabel = async () => { throw new Error('Billbee nicht erreichbar'); };
  const p = await t.scan(o.id);
  assert.equal(p.cls, 'red');
  assert.match(p.s, /0 von 1 Labels/);
  assert.equal((await t.scan('CMD-ABBRUCH')).cls, 'idle');
});
