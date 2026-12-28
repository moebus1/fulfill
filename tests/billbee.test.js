// Tests für die Billbee-Anbindung: Edge-Function-Modul (Umrechnung, Bremse, Wiederholung),
// Bestellquelle der App und PDF-Zusammenstellung. Ohne Netz, Billbee wird nachgestellt.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
globalThis.PDFLib = require('../js/vendor/pdf-lib-1.17.1.min.js');
for (const f of ['util', 'logic', 'data/schnittstelle', 'data/billbee-quelle', 'pdf', 'scan']) require('../js/' + f + '.js');
const {logic: L, data, pdf, scan} = globalThis.RS;
const bb = () => import('../supabase/functions/billbee/billbee.js');

// Beispiel einer Billbee-Bestellung (Felder laut Billbee-API)
const ORDER = {
  BillBeeOrderId: 98765432101, OrderNumber: 'SES-1001', State: 3, CreatedAt: '2026-12-17T09:00:00Z',
  ShippingProviderId: 11, ShippingProviderProductId: 22, ShippingProviderName: 'DHL', ShippingProviderProductName: 'Paket',
  ShipWeightKg: 0, SellerComment: 'Grußkarte beilegen', Comments: [{Text: 'Bitte klingeln'}], Tags: ['Palette'],
  ShippingAddress: {FirstName: 'Erika', LastName: 'Musterfrau', Street: 'Musterstraße', HouseNumber: '12', Zip: '96476', City: 'Bad Rodach'},
  OrderItems: [
    {Quantity: 2, Product: {SKU: 'K6', Title: 'Karton 6', Weight: 8400}},
    {Quantity: 1, IsCoupon: true, Product: {SKU: 'GUTSCHEIN', Title: 'Gutschein', Weight: 0}}
  ]
};

test('Billbee-Bestellung → Datenmodell der App', async () => {
  const {mapOrder} = await bb();
  const o = mapOrder(ORDER, 'seses');
  assert.equal(o.id, '98765432101');
  assert.equal(o.no, 'SES-1001');
  assert.equal(o.status, 'bezahlt');
  assert.equal(o.carrier, 'DHL');
  assert.deepEqual([o.shipping.providerId, o.shipping.productId], ['11', '22']);
  assert.equal(o.items.length, 1, 'Gutschein zählt nicht');
  assert.equal(o.weightKg, 16.8, 'Gewicht aus Artikeln, wenn Billbee kein Versandgewicht liefert');
  assert.equal(o.note, 'Grußkarte beilegen · Bitte klingeln');
  assert.equal(o.rcpt.street, 'Musterstraße 12');
  assert.ok(L.isPalette(o, {}));
});

test('Gewicht fehlt, wenn ein Artikel kein Gewicht hat; Versandgewicht von Billbee hat Vorrang', async () => {
  const {mapOrder} = await bb();
  const ohne = mapOrder({...ORDER, OrderItems: [{Quantity: 1, Product: {SKU: 'X', Title: 'X', Weight: 0}}]}, 'seses');
  assert.equal(ohne.weightKg, null);
  assert.equal(mapOrder({...ORDER, ShipWeightKg: 33.62}, 'seses').weightKg, 33.6);
});

test('Status-Zuordnung', async () => {
  const {appStatus} = await bb();
  assert.deepEqual([2, 3, 16, 4, 8, 6, 1].map(appStatus), ['bestaetigt', 'bezahlt', 'fulfillment', 'versendet', 'storniert', 'storniert', 'andere']);
});

function fakeFetch(responses) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({url, init});
    const r = responses.shift() || {status: 200, body: {Data: {}}};
    return {status: r.status, ok: r.status >= 200 && r.status < 300, headers: {get: () => null},
            text: async () => r.raw != null ? r.raw : JSON.stringify(r.body || {})};
  };
  return {fn, calls};
}

test('Billbee-Client: Header, Bremse 2/s je Endpunkt, Wiederholung bei 429', async () => {
  const {createBillbeeClient} = await bb();
  let clock = 0; const slept = [];
  const f = fakeFetch([{status: 429}, {status: 200, body: {Data: ORDER}}, {status: 200, body: {Data: ORDER}}]);
  const c = createBillbeeClient({apiKey: 'KEY', user: 'u@x.de', password: 'pw', fetch: f.fn,
    now: () => clock, sleep: async ms => { slept.push(ms); clock += ms; }});
  await c.order('1');
  await c.order('2');
  assert.equal(f.calls.length, 3);
  assert.equal(f.calls[0].init.headers['X-Billbee-Api-Key'], 'KEY');
  assert.equal(f.calls[0].init.headers.Authorization, 'Basic ' + Buffer.from('u@x.de:pw').toString('base64'));
  assert.ok(slept.includes(1000), 'nach 429 gewartet');
  assert.ok(slept.filter(ms => ms > 0 && ms <= 550).length >= 1, 'zweiter Aufruf desselben Endpunkts gebremst');
});

test('Billbee-Client: Lieferschein, Label, verständliche Fehler', async () => {
  const {createBillbeeClient} = await bb();
  const f = fakeFetch([
    {status: 200, body: {Data: {PDFData: 'UERG'}}},
    {status: 200, body: {Data: {ShippingId: '00340434', Carrier: 'DHL', LabelDataPdf: 'TEFCRUw='}}},
    {status: 429}, {status: 429}, {status: 429}, {status: 429},
    {status: 401}
  ]);
  const c = createBillbeeClient({apiKey: 'K', user: 'u', password: 'p', fetch: f.fn, sleep: async () => {}});
  assert.equal(await c.deliveryNote('5'), 'UERG');
  assert.match(f.calls[0].url, /\/orders\/CreateDeliveryNote\/5\?includePdf=true$/);
  const l = await c.label('5', {providerId: 11, productId: 22, weightKg: 16.8});
  assert.deepEqual(l, {tracking: '00340434', carrier: 'DHL', pdf: 'TEFCRUw='});
  assert.deepEqual(JSON.parse(f.calls[1].init.body), {OrderId: 5, ProviderId: 11, ProductId: 22, WeightInGram: 16800, ChangeStateToSend: false});
  await assert.rejects(c.deliveryNote('5'), /erst nach 5 Minuten/);
  await assert.rejects(c.setState('5', 16), /Zugang abgelehnt/);
});

test('Große Billbee-IDs (über 2^53) bleiben exakt – beim Lesen und beim Senden', async () => {
  const {createBillbeeClient, parseJsonSafe, mapOrder} = await bb();
  const raw = '{"Data":{"BillBeeOrderId":20000000122079427,"OrderNumber":"A-1","ShipWeightKg":1.5,'
    + '"SellerComment":"Text mit 12345678901234567 und \\"Zitat\\": 20000000122079427","Neg":-12,"E":1e3}}';
  const j = parseJsonSafe(raw);
  assert.equal(j.Data.BillBeeOrderId, '20000000122079427');
  assert.equal(j.Data.SellerComment, 'Text mit 12345678901234567 und "Zitat": 20000000122079427');
  assert.deepEqual([j.Data.ShipWeightKg, j.Data.Neg, j.Data.E], [1.5, -12, 1000]);
  assert.equal(mapOrder(j.Data, 'seses').id, '20000000122079427');
  assert.notEqual(String(JSON.parse(raw).Data.BillBeeOrderId), '20000000122079427', 'JSON.parse würde runden');
  const f = fakeFetch([
    {status: 200, raw: '{"Data":{"BillBeeOrderId":20000000122079427,"OrderNumber":"A-1"}}'},
    {status: 200, body: {Data: {ShippingId: 'S', LabelDataPdf: 'TA=='}}}
  ]);
  const c = createBillbeeClient({apiKey: 'K', user: 'u', password: 'p', fetch: f.fn, sleep: async () => {}});
  assert.equal((await c.order('20000000122079427')).BillBeeOrderId, '20000000122079427');
  assert.match(f.calls[0].url, /\/orders\/20000000122079427$/);
  await c.label('20000000122079427', {providerId: '20000000000000011', productId: '22', weightKg: 1});
  assert.match(f.calls[1].init.body, /"OrderId":20000000122079427,"ProviderId":20000000000000011,"ProductId":22,/);
  await assert.rejects(c.label('12a', {providerId: '1', productId: '2', weightKg: 1}), /Ungültige ID/);
});

test('Billbee-Client: offene Bestellungen mit Status Bestätigt, Bezahlt und Im Fulfillment, ohne Shop-Filter', async () => {
  const {createBillbeeClient} = await bb();
  const f = fakeFetch([{status: 200, body: {Data: [ORDER], Paging: {TotalPages: 1}}}, {status: 200, body: {Data: [], Paging: {TotalPages: 1}}}]);
  const c = createBillbeeClient({apiKey: 'K', user: 'u', password: 'p', fetch: f.fn, sleep: async () => {}});
  await c.openOrders('2026-12-18T00:00:00.000Z');
  const states = u => [...new URL(u).searchParams.getAll('orderStateId')];
  assert.deepEqual(states(f.calls[0].url), ['2', '3', '16']);
  assert.equal(new URL(f.calls[0].url).searchParams.has('shopId'), false);
  assert.deepEqual(states(f.calls[1].url), ['4']);
  assert.equal(new URL(f.calls[1].url).searchParams.get('modifiedAtMin'), '2026-12-18T00:00:00Z');
});

test('Auswertung: Seite aus Billbee ohne Adresse, mit Versanddatum und Sendungsanzahl', async () => {
  const {createBillbeeClient, mapReportOrder} = await bb();
  const f = fakeFetch([{status: 200, body: {Data: [{...ORDER, State: 4, ShippedAt: '2026-12-20T10:00:00Z', ShippingIds: [{ShippingId: 'a'}, {ShippingId: 'b'}]}], Paging: {TotalPages: 3, TotalRows: 501}}}]);
  const c = createBillbeeClient({apiKey: 'K', user: 'u', password: 'p', fetch: f.fn, sleep: async () => {}});
  const r = await c.modifiedOrders('2026-12-01T00:00:00.000Z', 2);
  const q = new URL(f.calls[0].url).searchParams;
  assert.deepEqual([q.get('modifiedAtMin'), q.get('page'), q.get('orderStateId')], ['2026-12-01T00:00:00Z', '2', null]);
  assert.deepEqual([r.seiten, r.gesamt], [3, 501]);
  const o = mapReportOrder(r.orders[0], 'seses');
  assert.deepEqual([o.bbShippedAt, o.bbLabels], [Date.parse('2026-12-20T10:00:00Z'), 2]);
  assert.ok(!JSON.stringify(o).includes('Musterfrau') && !('rcpt' in o));
});

test('Shop-Prüfung: alle Shops und Status seit Stichtag, gezählt ohne Endkundendaten', async () => {
  const {createBillbeeClient, shopOverview} = await bb();
  const b2b = {BillbeeShopId: 1, BillbeeShopName: 'B2B'}, ev = {BillbeeShopId: 2, BillbeeShopName: 'Endverbraucher'};
  const f = fakeFetch([
    {status: 200, body: {Data: [{...ORDER, State: 2, Seller: b2b}, {...ORDER, Seller: ev}], Paging: {TotalPages: 2}}},
    {status: 200, body: {Data: [{...ORDER, Seller: ev}, {...ORDER, State: 14}], Paging: {TotalPages: 2}}},
    {status: 200, body: {Data: [], Paging: {TotalPages: 3}}}
  ]);
  const c = createBillbeeClient({apiKey: 'K', user: 'u', password: 'p', fetch: f.fn, sleep: async () => {}});
  const r = await c.ordersSince('2026-12-14T23:00:00.000Z');
  const q = new URL(f.calls[1].url).searchParams;
  assert.deepEqual([q.get('minOrderDate'), q.get('page'), q.has('shopId'), q.has('orderStateId')], ['2026-12-14T23:00:00Z', '2', false, false]);
  assert.equal(r.vollstaendig, true);
  const z = shopOverview(r.orders, [{Id: 14, Name: 'Angeboten'}]);
  assert.deepEqual(z.map(x => [x.shop, x.status, x.anzahl, x.inApp]), [
    ['B2B', 'Bestätigt', 1, 'ja'], ['Endverbraucher', 'Bezahlt', 2, 'ja'], ['Ohne Shop (z. B. von Hand angelegt)', 'Angeboten', 1, 'nein']]);
  assert.ok(!JSON.stringify(z).includes('Musterfrau'));
  assert.equal((await c.ordersSince('2026-12-14T23:00:00.000Z', 1)).vollstaendig, false);
});

test('Billbee-Client: Fehlermeldung nennt Endpunkt und Billbee-Text', async () => {
  const {createBillbeeClient, errorDetail} = await bb();
  const f = fakeFetch([{status: 400, body: {Message: 'The request is invalid.', ModelState: {pageSize: ['zu groß']}}}]);
  const c = createBillbeeClient({apiKey: 'K', user: 'u', password: 'p', fetch: f.fn, sleep: async () => {}});
  await assert.rejects(c.openOrders('2026-12-18T00:00:00.000Z'), /Fehler 400 bei GET \/orders – The request is invalid\. · pageSize: zu groß/);
  const g = fakeFetch([{status: 404, body: {Message: 'Order not found'}}]);
  const c2 = createBillbeeClient({apiKey: 'K', user: 'u', password: 'p', fetch: g.fn, sleep: async () => {}});
  await assert.rejects(c2.deliveryNote('123'), /nicht gefunden bei POST \/orders\/CreateDeliveryNote\/\{id\} – Order not found/);
  assert.equal(errorDetail(null, '<html><body>Bad  Request</body></html>'), 'Bad Request');
  assert.equal(errorDetail(null, ''), 'keine Angabe von Billbee');
});

// ---------- Bestellquelle der App ----------
function fakeClient(handler) {
  const calls = [];
  return {calls, functions: {invoke: async (name, {body}) => { calls.push({name, body}); return handler(body); }}};
}

test('Bestellquelle Billbee: Aufrufe der Edge Function und Fehlertexte', async () => {
  const {mapOrder} = await bb();
  const o = mapOrder(ORDER, 'seses');
  const client = fakeClient(b => {
    if (b.aktion === 'scan') return {data: {bestellungen: [o]}, error: null};
    if (b.aktion === 'lieferschein') return {data: {pdf: 'UERG'}, error: null};
    if (b.aktion === 'label') return {data: {tracking: 'T1', carrier: 'DHL', pdf: 'TA=='}, error: null};
    return {data: null, error: {message: 'Edge Function returned a non-2xx status code',
      context: {json: async () => ({fehler: 'Billbee: Zugang abgelehnt'})}}};
  });
  const q = data.checkQuelle(data.createBillbeeQuelle({client}));
  assert.equal((await q.findOrdersByCode(' 98765432101 '))[0].no, 'SES-1001');
  assert.deepEqual(await q.getDeliveryNote(o), {kind: 'pdf', base64: 'UERG'});
  const l = await q.createLabel(o, {weightKg: 16.8});
  assert.equal(l.tracking, 'T1');
  assert.deepEqual(client.calls.find(c => c.body.aktion === 'label').body,
    {aktion: 'label', kunde: 'seses', id: '98765432101', nr: 'SES-1001', providerId: '11', productId: '22', gewichtKg: 16.8});
  assert.equal(client.calls.find(c => c.body.aktion === 'lieferschein').body.nr, 'SES-1001');
  await assert.rejects(q.setStatus(o, 'fulfillment'), /Zugang abgelehnt/);
  await assert.rejects(q.createLabel({...o, shipping: {}}, {weightKg: 1}), /Versanddienst fehlt/);
});

test('Scan-Platz: fehlender Versanddienst und nicht freigegebener Status → rot; „Bezahlt“ ist freigegeben', async () => {
  const {mapOrder} = await bb();
  const orders = [mapOrder({...ORDER, State: 2, ShippingProviderId: null}, 'seses'), mapOrder({...ORDER, BillBeeOrderId: 5, State: 1}, 'seses'),
    mapOrder({...ORDER, BillBeeOrderId: 6}, 'seses')];
  const ds = {findOrdersByCode: async c => orders.filter(o => o.id === c), addLog: async () => {}};
  const st = scan.createScanStation({ds, onChange: () => {}, printLabels: () => {}, customerOf: () => L.withDefaults({name: 'SESES'})});
  // Tag „Palette“ entfernen, damit der Paketweg geprüft wird
  orders.forEach(o => { o.tags = []; o.note = ''; });
  await st.simulate('98765432101');
  assert.equal(st.state.panel.t, 'Versanddienst fehlt');
  await st.simulate('5');
  assert.equal(st.state.panel.t, 'Nicht freigegeben');
  // Status 3 = Bezahlt gilt seit 28.12.2026 wie Bestätigt: Label und „Versendet“
  let shipped = 0;
  ds.createLabel = async () => ({shipment: {pkg: 1, carrier: 'DHL', tracking: 'T1', weightKg: 16.8, at: Date.now(), active: true}, label: {kind: 'pdf', base64: 'TA=='}});
  ds.markShipped = async o => { shipped++; return {...o, status: 'versendet', shipments: []}; };
  await st.simulate('6');
  assert.equal(st.state.panel.cls, 'green', st.state.panel.s);
  assert.equal(shipped, 1);
  assert.deepEqual([L.isNew(orders[2]), L.isNew(orders[1])], [true, false]);
});

test('Stichtag: ältere Bestellungen nicht in der App, am Scan-Platz rot', async () => {
  const {mapOrder} = await bb();
  const min = Date.parse('2026-12-15T00:00:00');
  const alt = mapOrder({...ORDER, State: 2, OrderDate: '2026-12-10T09:00:00Z'}, 'seses');
  const neu = mapOrder({...ORDER, BillBeeOrderId: 7, State: 2, OrderDate: '2026-12-16T09:00:00Z'}, 'seses');
  assert.equal(alt.ordered, Date.parse('2026-12-10T09:00:00Z'));
  assert.equal(L.inScope(alt, min), false);
  assert.equal(L.inScope(neu, min), true);
  assert.equal(L.inScope(alt, null), true);
  const ds = {findOrdersByCode: async c => [alt, neu].filter(o => o.id === c), addLog: async () => {}};
  const st = scan.createScanStation({ds, minDate: min, onChange: () => {}, printLabels: () => {}, customerOf: () => L.withDefaults({name: 'SESES'})});
  await st.simulate(alt.id);
  assert.equal(st.state.panel.t, 'Alte Bestellung');
});

// ---------- PDF ----------
async function onePagePdf(text) {
  const {PDFDocument, StandardFonts} = globalThis.PDFLib;
  const d = await PDFDocument.create();
  const p = d.addPage([283, 425]);
  p.drawText(text, {x: 20, y: 400, size: 12, font: await d.embedFont(StandardFonts.Helvetica)});
  return Buffer.from(await d.save()).toString('base64');
}

test('PDF: Trennblatt plus Original-Lieferscheine in einem Dokument, Seiten unverändert', async () => {
  const ls1 = await onePagePdf('Lieferschein 1'), ls2 = await onePagePdf('Lieferschein 2');
  const orders = [{no: '1001', note: 'Hinweis mit Umlauten äöüß und Emoji 🍎', weightKg: 30, items: [], rcpt: {name: 'Erika', city: 'Coburg'}}];
  const bytes = await pdf.build([
    {sep: {stack: L.STACKS[1], orders, custOf: () => L.withDefaults({name: 'SESES'})}},
    {kind: 'pdf', base64: ls1}, {kind: 'pdf', base64: ls2}
  ], Date.UTC(2026, 11, 18));
  const doc = await globalThis.PDFLib.PDFDocument.load(bytes);
  assert.equal(doc.getPageCount(), 3);
  assert.deepEqual(doc.getPage(1).getSize(), {width: 283, height: 425}, 'Original-Seite unverändert übernommen');
});

test('Labels: jedes Format auf das Etikett 103 × 199 mm (quer wird gedreht, Übermaß bis 3 % nur beschnitten)', async () => {
  const {PDFDocument} = globalThis.PDFLib, MM = 72 / 25.4;
  const page = async (w, h) => { const d = await PDFDocument.create(); d.addPage([w * MM, h * MM]).drawRectangle({x: 2, y: 2, width: 20, height: 20}); return Buffer.from(await d.save()).toString('base64'); };
  const out = await PDFDocument.load(await pdf.fitLabels([
    {kind: 'pdf', base64: await page(105, 203)},     // DHL aus Billbee
    {kind: 'pdf', base64: await page(152.4, 101.6)}, // 6 × 4 Zoll quer
    {kind: 'pdf', base64: await page(210, 297)}      // A4
  ], {wMm: 103, hMm: 199}));
  assert.equal(out.getPageCount(), 3);
  out.getPages().forEach(p => {
    const {width, height} = p.getSize();
    assert.ok(Math.abs(width / MM - 103) < 0.1 && Math.abs(height / MM - 199) < 0.1);
  });
});

test('Scan-Platz: Steuer-Barcode auch bei US-Tastaturlayout des Scanners (ß statt -)', async () => {
  const ds = {findOrdersByCode: async () => [], addLog: async () => {}};
  const st = scan.createScanStation({ds, onChange: () => {}, printLabels: () => {}, customerOf: () => L.withDefaults({name: 'SESES'})});
  await st.handleScan('CMDßPALETTE');
  assert.equal(st.state.armed, 'PALETTE');
  await st.handleScan('cmdßabbruch');
  assert.equal(st.state.armed, null);
});
