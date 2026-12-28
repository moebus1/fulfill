/* RoFru Scan – Demo-Bestellquelle (Ersatz für Billbee, solange die Edge Function fehlt).
   Erfundene Bestellungen, Status und Labels nur in diesem Browser. Erfüllt QUELLE_METHODS
   aus js/data/schnittstelle.js. Wird zusammen mit der Supabase-Umsetzung benutzt. */
(function (RS) {
  'use strict';
  const D = RS.demoDaten;
  const L = RS.logic;

  const KEY = 'rofruscan_billbee_demo_v1';
  const APP_FIELDS = ['printedAt', 'ack', 'spedition', 'paletteAt', 'dsv', 'dsvAt', 'shippedAt', 'shipments'];

  // Nur die Billbee-Seite einer Demo-Bestellung (ohne App-Daten)
  function billbeeOnly(o) {
    const x = Object.assign({}, o);
    APP_FIELDS.forEach(k => delete x[k]);
    x.shippedToday = null;
    return x;
  }

  function createDemoQuelle(storage) {
    let S = null;
    const load = () => { try { const r = storage && storage.getItem(KEY); if (r) return JSON.parse(r); } catch (e) {} return null; };
    const save = () => { try { storage && storage.setItem(KEY, JSON.stringify(S)); } catch (e) {} };
    const init = () => {
      // Startzustand: alle Demo-Bestellungen noch unbearbeitet in Billbee
      const orders = D.demoOrders().map(billbeeOnly);
      orders.forEach(o => { if (o.status === 'fulfillment') o.status = 'bestaetigt'; });
      return {orders, nextNo: D.FIRST_NEW_NO};
    };
    S = load() || init();

    const copy = x => JSON.parse(JSON.stringify(x));
    const find = o => {
      const x = S.orders.find(y => y.id === o.id && y.customerId === o.customerId);
      if (!x) throw new Error('Bestellung ' + o.no + ' nicht in Billbee gefunden');
      return x;
    };
    const visible = o => L.isNew(o) || o.status === 'fulfillment' || (o.status === 'versendet' && RS.util.isToday(o.shippedToday));

    return {
      demo: true,
      label: 'Demo-Bestellungen (noch nicht Billbee)',

      async listOrders() { return copy(S.orders.filter(visible)); },
      async findOrdersByCode(code) {
        code = String(code).trim();
        let hits = S.orders.filter(o => o.id === code);
        if (!hits.length) hits = S.orders.filter(o => o.no === code);   // Handeingabe der Bestellnummer
        return copy(hits);
      },
      async getDeliveryNote(o) {
        const c = L.withDefaults(D.CUSTOMERS.find(x => x.id === o.customerId) || {name: o.customerId});
        return {kind: 'html', html: D.deliveryNoteHTML(find(o), c)};
      },
      async setStatus(o, status) {
        const x = find(o);
        x.status = status;
        x.shippedToday = status === 'versendet' ? Date.now() : null;
        save();
      },
      async createLabel(o, {weightKg, caption}) {
        const x = find(o);
        const s = {pkg: caption, carrier: x.carrier, tracking: D.tracking(x.carrier), weightKg};
        const c = L.withDefaults(D.CUSTOMERS.find(y => y.id === x.customerId) || {name: x.customerId});
        return {carrier: s.carrier, tracking: s.tracking, label: {kind: 'html', html: D.labelHTML(x, s, caption || '', c)}};
      },
      async cancelLabel() { /* Demo: nichts zu tun */ },
      async listModified(kunde) {
        const orders = S.orders.filter(o => o.customerId === kunde).map(o => Object.assign({}, o, {bbShippedAt: o.shippedToday || null, bbLabels: 0}));
        return {orders: copy(orders), pages: 1, total: orders.length};
      },

      // ---- nur Demo ----
      async addDemoOrders(n) {
        for (let k = 0; k < n; k++) S.orders.push(billbeeOnly(D.randomOrder(S.nextNo++)));
        save();
      },
      async resetQuelle() { S = init(); save(); }
    };
  }

  RS.data = Object.assign(RS.data || {}, {createDemoQuelle});
})(globalThis.RS = globalThis.RS || {});
