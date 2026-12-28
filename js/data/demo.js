/* RoFru Scan – Demo-Datenzugriff.
   Erfundene Bestellungen für den Kunden SESES, gespeichert nur im Browser (localStorage).
   Keine Verbindung zu Billbee. Lieferscheine und Labels sind Muster.
   Erfüllt die Schnittstelle aus js/data/schnittstelle.js. */
(function (RS) {
  'use strict';
  const {esc, fmtD, fmtKg, barcodeSVG, dayStart, rnd} = RS.util;
  const L = RS.logic;

  const KEY = 'rofruscan_demo_v2';

  // ---------- erfundene Stammdaten ----------
  const CATALOG = {
    'SES-K6':   {name:'Testartikel Karton 6 × 0,75 l',  weightKg:8.4},
    'SES-K12':  {name:'Testartikel Karton 12 × 0,33 l', weightKg:6.1},
    'SES-BIB5': {name:'Testartikel Bag-in-Box 5 l',     weightKg:5.4},
    'SES-PROBE':{name:'Testartikel Probierpaket',       weightKg:3.2},
    'SES-SET':  {name:'Testartikel Geschenkset',        weightKg:null}
  };
  const NAMES = [
    ['Erika Musterfrau','Musterstraße 12','96476','Bad Rodach'],
    ['Max Mustermann','Hauptstraße 3','96450','Coburg'],
    ['Getränke Beispiel GmbH','Industriering 7','98646','Hildburghausen'],
    ['Anna Beispiel','Am Markt 5','96215','Lichtenfels'],
    ['Jonas Probe','Lindenweg 22','96465','Neustadt b. Coburg'],
    ['Hofladen Muster','Dorfstraße 1','96482','Ahorn'],
    ['Lea Testmann','Bahnhofstraße 9','96317','Kronach'],
    ['Weinhandel Exempel','Brauhausgasse 4','96047','Bamberg']
  ];
  const CUSTOMERS = [{id:'seses', name:'SESES', limitKg:21, paletteTag:'Palette', paletteMarker:'#PALETTE', statusChange:true, color:'#2f6b3a'}];

  // Billbee-ID der Demo: aus der Bestellnummer abgeleitet, damit sie stabil und gut zu unterscheiden ist
  const demoId = no => String(184620000000 + Number(no));

  function makeOrder(customerId, no, created, carrier, status, items, note, tags, nameIdx) {
    const its = items.map(([sku, qty]) => ({sku, name: CATALOG[sku].name, qty, weightKg: CATALOG[sku].weightKg}));
    const n = NAMES[nameIdx % NAMES.length];
    return {id: demoId(no), no: String(no), customerId, created, carrier, status, items: its,
            weightKg: L.orderWeight(its), note: note || '', tags: tags || [],
            rcpt: {name:n[0], street:n[1], zip:n[2], city:n[3]},
            printedAt:null, ack:false, spedition:false, paletteAt:null, dsv:null, dsvAt:null, shippedAt:null, shipments:[]};
  }
  function demoOrders() {
    const now = Date.now(), y = dayStart(now) - 864e5, c = 'seses';
    const o = [
      makeOrder(c, 10451, y + 9*36e5,  'DHL', 'bestaetigt', [['SES-K6',2]], '', [], 0),
      makeOrder(c, 10452, y + 11*36e5, 'UPS', 'bestaetigt', [['SES-K12',1],['SES-BIB5',1]], '', [], 1),
      makeOrder(c, 10453, y + 14*36e5, 'DHL', 'bestaetigt', [['SES-K6',4]], '', [], 2),
      makeOrder(c, 10454, now - 5*36e5, 'UPS', 'bestaetigt', [['SES-K6',5],['SES-K12',2]], '', [], 3),
      makeOrder(c, 10455, now - 4*36e5, 'DHL', 'bestaetigt', [['SES-PROBE',3]], 'Bitte Grußkarte beilegen (liegt im Fach am Packtisch).', [], 4),
      makeOrder(c, 10456, now - 4*36e5, 'DHL', 'bestaetigt', [['SES-K6',10]], '#PALETTE – Anlieferung an Rampe, 30 Min. vorher anrufen.', [], 5),
      makeOrder(c, 10457, now - 3*36e5, 'UPS', 'bestaetigt', [['SES-K12',8]], '', ['Palette'], 6),
      makeOrder(c, 10458, now - 3*36e5, 'DHL', 'bestaetigt', [['SES-K6',3]], 'Kunde fragt, ob evtl. auf Palette möglich.', [], 7),
      makeOrder(c, 10459, now - 2*36e5, 'DHL', 'bestaetigt', [['SES-SET',2]], '', [], 0),
      makeOrder(c, 10460, now - 2*36e5, 'UPS', 'bestaetigt',[['SES-BIB5',2],['SES-PROBE',1]], '', [], 1),
      makeOrder(c, 10461, now - 1*36e5, 'DHL', 'storniert', [['SES-K6',1]], '', [], 2)
    ];
    // zwei Lieferscheine wurden „gestern“ schon gedruckt, aber nicht gepackt
    o[0].status = 'fulfillment'; o[0].printedAt = y + 15*36e5;
    o[1].status = 'fulfillment'; o[1].printedAt = y + 15*36e5;
    return o;
  }
  const initState = () => ({customers: CUSTOMERS.map(c => Object.assign({}, c)), orders: demoOrders(), log: [], nextNo: 10462});

  // ---------- Muster-Dokumente (im Echtbetrieb liefert Billbee die PDFs) ----------
  // Muster des Billbee-Lieferscheins. Echt: Original-PDF aus Billbee, unverändert, ohne eigene Aufdrucke.
  // Der Barcode enthält wie in der Billbee-Vorlage die Billbee-ID, nicht die Bestellnummer.
  function deliveryNoteHTML(o, cust) {
    const rows = o.items.map((i, k) => `<tr><td>${k + 1}</td><td>${esc(i.sku)}</td><td>${esc(i.name)}</td><td style="text-align:right">${i.qty}</td></tr>`).join('');
    return `<div class="ls-page">
      <div class="ls-demo">MUSTER – im Echtbetrieb druckt die App hier den Original-Lieferschein aus Billbee</div>
      <div class="ls-head">
        <div><div class="ls-title">Lieferschein</div><div>${esc(cust.name)}</div>
        <div style="margin-top:2mm">Bestellnummer: ${esc(o.no)}</div>
        <div>Bestelldatum: ${fmtD(o.created)}</div></div>
        <div><div class="ls-bc">${barcodeSVG(o.id, 50)}</div><div class="ls-no">${esc(o.id)}</div></div>
      </div>
      <div class="ls-addr"><b>${esc(o.rcpt.name)}</b><br>${esc(o.rcpt.street)}<br>${esc(o.rcpt.zip)} ${esc(o.rcpt.city)}</div>
      <table class="ls-table"><thead><tr><th>Pos.</th><th>Artikelnr.</th><th>Bezeichnung</th><th style="text-align:right">Menge</th></tr></thead><tbody>${rows}</tbody></table>
    </div>`;
  }
  function labelHTML(o, s, caption, cust) {
    return `<div class="label">
      <div class="lb-top"><div class="lb-car">${esc(s.carrier)}</div><div class="lb-demo">DEMO – KEIN GÜLTIGES LABEL</div></div>
      <div class="lb-from">Abs.: ${esc(cust.name)} c/o Rodacher Fruchtsäfte</div>
      <div class="lb-to"><div class="lb-tt">Empfänger</div><b>${esc(o.rcpt.name)}</b><br>${esc(o.rcpt.street)}<br><b>${esc(o.rcpt.zip)} ${esc(o.rcpt.city)}</b></div>
      <div class="lb-meta"><span>Paket ${esc(caption)}</span><span>${fmtKg(s.weightKg)}</span><span>Best. ${esc(o.no)}</span></div>
      <div class="lb-bc">${barcodeSVG(s.tracking, 70)}</div>
      <div class="lb-trk">${esc(s.tracking)}</div>
    </div>`;
  }
  // zufällige neue Bestellung (Demo-Knopf „3 neue Bestellungen“)
  function randomOrder(no) {
    const skus = ['SES-K6', 'SES-K12', 'SES-BIB5', 'SES-PROBE'];
    const items = [[skus[Math.floor(Math.random() * 4)], 1 + Math.floor(Math.random() * 4)]];
    return makeOrder('seses', no, Date.now(), Math.random() < .5 ? 'DHL' : 'UPS', 'bestaetigt', items, '', [], Math.floor(Math.random() * 8));
  }
  const tracking = c => c === 'UPS' ? '1Z' + rnd(6, 'ABCDEFGHJKLMNPRSTUVWXYZ0123456789') + rnd(10) : '0034' + rnd(16);

  // ---------- Umsetzung der Schnittstelle ----------
  function createDemoDataSource(storage) {
    // storage: localStorage im Browser; ohne (z. B. in Tests) nur im Speicher
    let S = null;
    const load = () => { try { const r = storage && storage.getItem(KEY); if (r) return JSON.parse(r); } catch (e) {} return null; };
    const save = () => { try { storage && storage.setItem(KEY, JSON.stringify(S)); } catch (e) {} };
    S = load() || initState();

    // Kopien herausgeben, damit sich die Demo wie ein entfernter Speicher verhält
    const copy = x => JSON.parse(JSON.stringify(x));
    const order = id => { const o = S.orders.find(x => x.id === id); if (!o) throw new Error('Bestellung ' + id + ' nicht gefunden'); return o; };
    const customer = id => L.withDefaults(S.customers.find(c => c.id === id));
    const change = (id, fn) => { const o = order(id); fn(o); save(); return copy(o); };

    return {
      demo: true,
      label: 'Demo (erfundene Daten, nur in diesem Browser)',

      async getCustomers() { return copy(S.customers.map(L.withDefaults)); },
      async saveCustomer(c) {
        const i = S.customers.findIndex(x => x.id === c.id);
        if (i < 0) S.customers.push(copy(c)); else S.customers[i] = Object.assign({}, S.customers[i], copy(c));
        save(); return copy(customer(c.id));
      },

      async listOrders() { return copy(S.orders); },

      async findOrdersByCode(code) {
        code = String(code).trim();
        let hits = S.orders.filter(o => o.id === code);
        // Fallback für Handeingabe der Bestellnummer
        if (!hits.length) hits = S.orders.filter(o => o.no === code);
        return copy(hits);
      },

      async markPrinted(orders) {
        const now = Date.now();
        orders.forEach(x => { const o = order(x.id); if (L.isNew(o)) { o.status = 'fulfillment'; o.printedAt = now; } });
        save();
      },

      async getDeliveryNote(o) { return {kind: 'html', html: deliveryNoteHTML(order(o.id), customer(o.customerId))}; },

      async createLabel(o, {weightKg, caption}) {
        const so = order(o.id);
        const s = {pkg: so.shipments.length + 1, carrier: so.carrier, tracking: tracking(so.carrier),
                   weightKg, at: Date.now(), active: true, cancelAt: null};
        so.shipments.push(s); save();
        return {shipment: copy(s), label: {kind: 'html', html: labelHTML(so, s, caption || String(s.pkg), customer(so.customerId))}};
      },

      async markShipped(x) { return change(x.id, o => { o.status = 'versendet'; o.shippedAt = Date.now(); }); },

      async cancelLabel(x, trk) {
        return change(x.id, o => {
          const s = o.shipments.find(x => x.tracking === trk && x.active);
          if (!s) throw new Error('Kein aktives Label ' + trk);
          s.active = false; s.cancelAt = Date.now();
          if (!L.activeShip(o).length) { o.status = 'fulfillment'; o.shippedAt = null; }
        });
      },

      async ackNote(x) { return change(x.id, o => { o.ack = true; }); },

      async setPalette(x) {
        return change(x.id, o => { o.spedition = true; o.paletteAt = Date.now(); if (o.status !== 'versendet') o.status = 'fulfillment'; });
      },

      async setDsv(x, number) { return change(x.id, o => { o.dsv = number; o.dsvAt = Date.now(); o.status = 'versendet'; }); },

      async addLog(e) { S.log.push(copy(e)); save(); },
      async listLog(from, to) { return copy(S.log.filter(l => l.at >= from && l.at < to)); },

      async listShipped(customerId) { return {orders: copy(S.orders.filter(o => o.customerId === customerId)), notFound: [], complete: true}; },

      // ---- nur Demo ----
      async addDemoOrders(n) {
        for (let k = 0; k < n; k++) S.orders.push(randomOrder(S.nextNo++));
        save();
      },
      async reset() { S = initState(); save(); }
    };
  }

  RS.data = Object.assign(RS.data || {}, {createDemoDataSource});
  // Bausteine für die Demo-Bestellquelle (js/data/billbee-demo.js)
  RS.demoDaten = {CUSTOMERS, demoOrders, randomOrder, deliveryNoteHTML, labelHTML, tracking, FIRST_NEW_NO: 10462};
})(globalThis.RS = globalThis.RS || {});
