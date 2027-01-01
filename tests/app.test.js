// Tests für Fachlogik und Scan-Platz (mit Demo-Datenzugriff). Start: node --test tests/
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
for (const f of ['util', 'logic', 'data/schnittstelle', 'data/demo', 'data/billbee-demo', 'data/supabase', 'scan']) require('../js/' + f + '.js');
const {logic: L, data, scan} = globalThis.RS;
const {createFakeSupabase} = require('./fake-supabase.js');

// Beide Umsetzungen der Datenschnittstelle laufen durch dieselben Scan-Tests
const SOURCES = {
  'Demo': () => ({ds: data.createDemoDataSource(null)}),
  'Supabase + Demo-Bestellquelle': () => {
    const client = createFakeSupabase({kunden: [{id: 'seses', name: 'SESES', farbe: '#2f6b3a', gewichtsgrenze_kg: '21.00',
      palette_tag: 'Palette', palette_kennzeichen: '#PALETTE', statuswechsel: true, billbee_secret: 'SESES', aktiv: true}]});
    return {ds: data.createSupabaseDataSource({client, quelle: data.createDemoQuelle(null)}), client};
  }
};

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

test('Neu und Neu mit Hinweis: jede neue Bestellung in genau einer Liste', () => {
  const o = (no, note, status = 'bestaetigt') => ({no, note, status});
  const r = L.splitNew([o('1', ''), o('2', 'Grußkarte'), o('3', '  '), o('4', null), o('5', 'x', 'fulfillment'), o('6', '', 'versendet')]);
  assert.deepEqual(r.ohne.map(x => x.no), ['1', '3', '4']);
  assert.deepEqual(r.mit.map(x => x.no), ['2']);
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
for (const [srcName, makeSource] of Object.entries(SOURCES)) {
function setup() {
  const src = makeSource();
  const ds = data.check(src.ds);
  let clock = 1_000_000_000_000;
  const printed = [];
  let customers = [];
  const st = scan.createScanStation({
    ds, now: () => clock, onChange: () => {}, printLabels: d => printed.push(...d),
    customerOf: id => L.withDefaults(customers.find(c => c.id === id))
  });
  return {
    ds, st, printed, client: src.client,
    async init() { customers = await ds.getCustomers(); },
    tick(ms) { clock += ms; },
    async order(no) { return (await ds.findOrdersByCode(no))[0]; },
    async scan(code) { clock += 2000; await st.handleScan(code); await st.idle(); return st.state.panel; }
  };
}

test(srcName + ': ' + 'Normalfall: Scan per Billbee-ID → grün, 3 Labels, versendet', async () => {
  const t = setup(); await t.init();
  const o = await t.order('10454');           // 5 × 8,4 + 2 × 6,1 = 54,2 kg → 3 Pakete
  const p = await t.scan(o.id);
  assert.equal(p.cls, 'green');
  assert.equal(t.printed.length, 3);
  const after = await t.order(o.id);
  assert.equal(after.status, 'versendet');
  assert.deepEqual(after.shipments.map(s => s.weightKg), [18.1, 18.1, 18.1]);
});

test(srcName + ': ' + 'Bereits versendet → orange, erneuter Scan erzeugt Zusatzpaket', async () => {
  const t = setup(); await t.init();
  const o = await t.order('10453');
  await t.scan(o.id);
  assert.equal((await t.scan(o.id)).cls, 'orange');
  assert.equal((await t.scan(o.id)).cls, 'green');
  assert.equal((await t.order(o.id)).shipments.length, 3);
});

test(srcName + ': ' + 'Zusatzlabels behalten das Gewicht des ersten Labels', async () => {
  for (const no of ['10453', '10454']) {
    const t = setup(); await t.init();
    const o = await t.order(no);
    await t.scan(o.id);
    const first = (await t.order(o.id)).shipments.map(s => s.weightKg);
    for (let i = 0; i < 4; i++) await t.scan(o.id);   // zweimal orange + Bestätigung = 2 Zusatzlabels
    assert.deepEqual((await t.order(o.id)).shipments.map(s => s.weightKg), [...first, first[0], first[0]]);
  }
});

test(srcName + ': ' + 'Hinweis → gelb, Label erst nach erneutem Scan', async () => {
  const t = setup(); await t.init();
  const o = await t.order('10455');
  assert.equal((await t.scan(o.id)).cls, 'yellow');
  assert.equal(t.printed.length, 0);
  assert.equal((await t.scan(o.id)).cls, 'green');
  assert.equal(t.printed.length, 1);
});

test(srcName + ': ' + 'Hinweis-Bestätigung verfällt nach 60 s', async () => {
  const t = setup(); await t.init();
  const o = await t.order('10455');
  await t.scan(o.id); t.tick(61000);
  assert.equal((await t.scan(o.id)).cls, 'yellow');
});

test(srcName + ': ' + 'Doppelscan innerhalb 1,5 s wird ignoriert', async () => {
  const t = setup(); await t.init();
  const o = await t.order('10455');
  await t.scan(o.id); t.tick(-1500);           // zweiter Scan 0,5 s später
  await t.st.handleScan(o.id);
  assert.equal(t.printed.length, 0);
  assert.equal(t.st.state.panel.cls, 'yellow');
});

test(srcName + ': ' + 'Storniert, unbekannt, Gewicht fehlt → rot', async () => {
  const t = setup(); await t.init();
  assert.equal((await t.scan((await t.order('10461')).id)).t, 'Bestellung storniert');
  assert.equal((await t.scan('999')).t, 'Unbekannte Bestellung');
  assert.equal((await t.scan((await t.order('10459')).id)).t, 'Gewicht fehlt');
});

test(srcName + ': ' + 'Palette per Tag → blau, kein Label, Spedition offen', async () => {
  const t = setup(); await t.init();
  const o = await t.order('10457');
  assert.equal((await t.scan(o.id)).cls, 'blue');
  assert.equal(t.printed.length, 0);
  assert.ok((await t.order(o.id)).spedition);
});

test(srcName + ': ' + 'CMD-PALETTE und CMD-STORNO', async () => {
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
  const log = await t.ds.listLog(0, 4e12);
  assert.deepEqual(log.map(l => l.type), ['palette', 'paket', 'storno']);
});

test(srcName + ': ' + 'Fehler im Datenzugriff → rot, Scan-Platz bleibt bedienbar', async () => {
  const t = setup(); await t.init();
  const o = await t.order('10451');
  t.ds.createLabel = async () => { throw new Error('Billbee nicht erreichbar'); };
  const p = await t.scan(o.id);
  assert.equal(p.cls, 'red');
  assert.match(p.s, /0 von 1 Labels/);
  assert.equal((await t.scan('CMD-ABBRUCH')).cls, 'idle');
});
}

// ---------- nur Supabase ----------
function supa(statuswechsel) {
  const client = createFakeSupabase({kunden: [{id: 'seses', name: 'SESES', farbe: '#2f6b3a', gewichtsgrenze_kg: '21.00',
    palette_tag: 'Palette', palette_kennzeichen: '#PALETTE', statuswechsel, billbee_secret: 'SESES', aktiv: true}]});
  const quelle = data.createDemoQuelle(null);
  return {client, quelle, ds: data.createSupabaseDataSource({client, quelle})};
}

test('Supabase: Lieferschein drucken setzt Druckdatum und Billbee-Status', async () => {
  const {client, quelle, ds} = supa(true);
  const neu = (await ds.listOrders()).filter(L.isNew);
  await ds.markPrinted(neu.slice(0, 2));
  const after = await ds.listOrders();
  assert.equal(after.filter(o => o.status === 'fulfillment').length, 2);
  assert.ok(after.find(o => o.id === neu[0].id).printedAt);
  assert.equal((await quelle.findOrdersByCode(neu[0].id))[0].status, 'fulfillment');
  assert.equal(client.db.bestellungen.length, 2);
});

test('Supabase: ohne Statuswechsel bleibt Billbee unverändert, die App zeigt trotzdem den Stand', async () => {
  const {quelle, ds} = supa(false);
  const o = (await ds.listOrders()).find(x => x.no === '10451');
  await ds.markPrinted([o]);
  assert.equal((await quelle.findOrdersByCode(o.id))[0].status, 'bestaetigt');
  assert.equal((await ds.findOrdersByCode(o.id))[0].status, 'fulfillment');
});

test('Supabase: keine Endkundenadressen in den Tabellen, Protokoll wird geschrieben', async () => {
  const {client, ds} = supa(true);
  const st = scan.createScanStation({ds, onChange: () => {}, printLabels: () => {},
    customerOf: () => L.withDefaults({id: 'seses', name: 'SESES', limitKg: 21})});
  const orders = await ds.listOrders();
  for (const no of ['10451', '10454', '10457']) await st.simulate(orders.find(o => o.no === no).id);
  const dump = JSON.stringify(client.db);
  for (const o of orders) assert.ok(!dump.includes(o.rcpt.name) && !dump.includes(o.rcpt.street), 'Adresse gespeichert: ' + o.rcpt.name);
  assert.deepEqual(client.db.protokoll.map(r => r.art), ['paket', 'paket', 'paket', 'paket', 'palette']);
  const log = await ds.listLog(0, Date.now() + 864e5);
  assert.equal(L.stats(log, 0, Date.now() + 864e5).pk, 4);
});

// ---------- Auswertung für die Abrechnung ----------
const D1 = new Date(2026, 11, 1).getTime(), D2 = new Date(2026, 11, 2).getTime(), D3 = new Date(2026, 11, 3).getTime();
const repOrder = (no, extra) => Object.assign({id: 'i' + no, no, status: 'versendet', items: [{sku: 'A', name: 'Flasche', qty: 2}], note: '', tags: [], shipments: []}, extra);
const label = (at, active = true) => ({at, active});

test('Auswertung: Zeitraum tagesgenau, Pakete, Menge je SKU', () => {
  const r = L.report([
    repOrder('1', {shippedAt: D1, shipments: [label(D1), label(D3)], bbLabels: 2}),           // Zusatzpaket später: zählt zur Bestellung
    repOrder('2', {bbShippedAt: D3 - 1, bbLabels: 1, items: [{sku: 'A', name: 'Flasche', qty: 3}, {sku: 'BOX', name: 'Musterbox', qty: 1}, {sku: 'A', name: 'Flasche', qty: 1}]}),
    repOrder('3', {bbShippedAt: D3, bbLabels: 1}),                                            // erster Tag danach
    repOrder('4', {bbShippedAt: D1 - 1, bbLabels: 1})                                         // letzter Tag davor
  ], D1, D3, {});
  assert.deepEqual(r.list.map(x => x.o.no), ['1', '2']);
  assert.deepEqual([r.orders, r.packages, r.palettes, r.qty], [2, 3, 0, 7]);
  assert.deepEqual(r.skus, [{sku: 'A', name: 'Flasche', qty: 6, orders: 2}, {sku: 'BOX', name: 'Musterbox', qty: 1, orders: 1}]);
});

test('Auswertung: Storno, Zusatzlabel aus Billbee, Palette, nicht Versendetes, ohne Datum, nur App', () => {
  const orders = [
    repOrder('storno', {shippedAt: D1, shipments: [label(D1, false), label(D1)], bbLabels: 2}),  // 1 Paket
    repOrder('extra', {shippedAt: D1, shipments: [label(D1)], bbLabels: 2}),                     // 1 App + 1 Billbee
    repOrder('pal', {shippedAt: D1, spedition: true, dsv: 'X'}),
    repOrder('offen', {status: 'fulfillment', bbShippedAt: D1}),
    repOrder('weg', {status: 'storniert', bbShippedAt: D1}),
    repOrder('fertig', {status: 'andere', bbShippedAt: D1, bbLabels: 1}),                        // z. B. „Abgeschlossen“
    repOrder('neu', {status: 'bestaetigt'}),
    repOrder('spaetbezahlt', {status: 'bezahlt', bbShippedAt: D1, bbLabels: 1}),
    repOrder('ohne', {})
  ];
  const r = L.report(orders, D1, D2, {});
  assert.deepEqual(r.list.map(x => [x.o.no, x.packages, x.palette]), [['storno', 1, false], ['extra', 2, false], ['pal', 0, true], ['fertig', 1, false], ['spaetbezahlt', 1, false]]);
  assert.deepEqual(r.undated.map(o => o.no), ['ohne']);
  assert.equal(L.report(orders, D1, D2, {}, true).orders, 3);
});

for (const [srcName, makeSource] of Object.entries(SOURCES)) {
test(srcName + ': Auswertung nach Scans', async () => {
  const {ds} = makeSource();
  const customers = await ds.getCustomers();
  const st = scan.createScanStation({ds, onChange: () => {}, printLabels: () => {}, customerOf: () => customers[0]});
  for (const no of ['10453', '10454']) await st.simulate((await ds.findOrdersByCode(no))[0].id);
  const from = Date.now() - 6e4, to = Date.now() + 6e4;
  const d = await ds.listShipped('seses', from, to);
  const r = L.report(d.orders, from, to, customers[0]);
  assert.ok(d.complete);
  assert.deepEqual([r.orders, r.packages, r.qty], [2, 5, 11]);
  assert.deepEqual(r.skus.map(s => [s.sku, s.qty]), [['SES-K6', 9], ['SES-K12', 2]]);
});
}

test('Supabase: Auswertung liest alle Seiten, holt Fehlendes nach und meldet Lücken', async () => {
  const {client, quelle} = supa(true);
  const ds = data.createSupabaseDataSource({client, quelle});
  const bb = no => repOrder(no, {id: no, customerId: 'seses', bbShippedAt: D1, bbLabels: 1});
  const pages = [[bb('1'), bb('2')], [bb('2'), bb('3')]], asked = [];
  quelle.listModified = async (k, since, p) => { asked.push([k, since, p]); return {orders: pages[p - 1], pages: 2, total: 4}; };
  quelle.findOrdersByCode = async id => (id === '8' ? [bb('8')] : []);
  for (const id of ['8', '9']) client.db.bestellungen.push({kunde_id: 'seses', billbee_id: id, bestellnummer: 'N' + id, versendet_am: new Date(D1 + 1).toISOString()});
  const d = await ds.listShipped('seses', D1, D2);
  assert.deepEqual(asked, [['seses', D1, 1], ['seses', D1, 2]]);
  assert.deepEqual(d.orders.map(o => o.id), ['1', '2', '3', '8']);
  assert.deepEqual(d.notFound, ['N9']);
  assert.equal(d.complete, false, 'Billbee meldet 4, geliefert wurden 3 verschiedene');
});

// ---------- Scan-Platz: Tempo und Schutz vor Mehrfachscans ----------
function slowStation(over) {
  let clock = 1e12;
  const o = {id: '77', no: 'A-77', customerId: 'seses', status: 'fulfillment', carrier: 'DHL', weightKg: 30, note: '', tags: [],
             items: [{sku: 'K6', name: 'Karton', qty: 2, weightKg: 15}], rcpt: {name: 'Erika', city: 'Coburg'}, shipments: []};
  const seen = [], printed = [], calls = [];
  const ds = Object.assign({
    findOrdersByCode: async c => { calls.push('find'); return c === o.id ? [{...o, shipments: o.shipments.slice()}] : []; },
    createLabel: async (x, {weightKg}) => {
      calls.push('label');
      const s = {pkg: o.shipments.length + 1, carrier: 'DHL', tracking: 'T' + (o.shipments.length + 1), weightKg, active: true};
      o.shipments.push(s); return {shipment: s, label: {kind: 'pdf', base64: s.tracking}};
    },
    markShipped: async () => { calls.push('status'); o.status = 'versendet'; return {...o}; },
    addLog: async () => { calls.push('log'); }
  }, over && over(o, calls));
  const st = scan.createScanStation({ds, now: () => clock, sleep: async () => {}, onChange: () => seen.push(st.state.panel.cls),
    printLabels: d => { calls.push('druck'); printed.push(...d); }, customerOf: () => L.withDefaults({name: 'SESES'})});
  return {st, o, seen, printed, calls, tick: ms => { clock += ms; }};
}

test('Warteanzeige kommt sofort, Mehrfachscans während der Verarbeitung erzeugen keine Zusatzlabels', async () => {
  let go; const gate = new Promise(r => { go = r; });
  const t = slowStation(o => ({findOrdersByCode: async () => { await gate; return [{...o, shipments: o.shipments.slice()}]; }}));
  t.st.handleScan('77');
  await Promise.resolve(); await Promise.resolve();
  assert.equal(t.st.state.panel.cls, 'wait', 'vor der Antwort aus Billbee');
  for (let i = 0; i < 4; i++) { t.tick(2000); t.st.handleScan('77'); }
  assert.equal(t.st.state.again, true);
  go(); await t.st.idle();
  assert.equal(t.printed.length, 2, '30 kg → genau 2 Labels');
  assert.equal(t.st.state.panel.cls, 'green');
  t.tick(500); await t.st.handleScan('77');      // Scan genau beim Fertigwerden
  assert.equal(t.st.state.panel.cls, 'green');
  t.tick(2000); await t.st.handleScan('77');
  assert.equal(t.st.state.panel.cls, 'orange');
  assert.equal(t.printed.length, 2);
});

test('Label wird gedruckt, bevor der Status gesetzt ist; der nächste Lieferschein muss nicht warten', async () => {
  let go; const gate = new Promise(r => { go = r; });
  const t = slowStation(o => ({markShipped: async () => { await gate; o.status = 'versendet'; return {...o}; }}));
  await t.st.handleScan('77');
  assert.equal(t.printed.length, 2);
  assert.equal(t.st.state.panel.cls, 'green');
  await t.st.handleScan('88');
  assert.equal(t.st.state.panel.t, 'Unbekannte Bestellung');
  t.tick(3000);
  const again = t.st.handleScan('77');            // gleiche Bestellung wartet auf ihren Status
  go(); await again;
  assert.equal(t.st.state.panel.cls, 'orange');
  assert.equal(t.printed.length, 2);
});

test('Status scheitert: Label bleibt gültig, Hinweis bleibt stehen, erneuter Scan holt nur den Status nach', async () => {
  let kaputt = true, versuche = 0;
  const t = slowStation(o => ({markShipped: async () => { versuche++; if (kaputt) throw new Error('Netz weg'); o.status = 'versendet'; return {...o}; }}));
  await t.st.handleScan('77'); await t.st.idle();
  assert.equal(versuche, 3);
  assert.equal(t.st.state.alerts.length, 1);
  kaputt = false; t.tick(5000);
  await t.st.handleScan('77'); await t.st.idle();
  assert.equal(t.o.status, 'versendet');
  assert.equal(t.st.state.panel.cls, 'orange');
  assert.equal(t.printed.length, 2, 'keine doppelten Labels');
});

test('Fehler nach dem ersten von zwei Labels: erneuter Scan erzeugt nur das fehlende', async () => {
  let n = 0, protokoll = 0;
  const t = slowStation(o => ({addLog: async () => { protokoll++; }, createLabel: async (x, {weightKg}) => {
    if (++n === 2) throw new Error('DHL antwortet nicht');
    const s = {pkg: o.shipments.length + 1, carrier: 'DHL', tracking: 'T' + n, weightKg, active: true};
    o.shipments.push(s); return {shipment: s, label: {kind: 'pdf', base64: s.tracking}};
  }}));
  await t.st.handleScan('77'); await t.st.idle();
  assert.equal(t.st.state.panel.cls, 'red');
  assert.equal(t.printed.length, 1);
  t.tick(3000); await t.st.handleScan('77'); await t.st.idle();
  assert.equal(t.st.state.panel.cls, 'green');
  assert.equal(t.printed.length, 2);
  assert.equal(protokoll, 2);
  assert.equal(t.o.status, 'versendet');
});
