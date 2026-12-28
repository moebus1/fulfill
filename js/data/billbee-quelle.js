/* RoFru Scan – Bestellquelle Billbee: ruft die Edge Function „billbee“ auf.
   Zugangsdaten kennt nur die Function; hier steht nichts Geheimes.
   Erfüllt QUELLE_METHODS aus js/data/schnittstelle.js. */
(function (RS) {
  'use strict';

  function createBillbeeQuelle({client}) {
    async function call(aktion, payload) {
      const {data, error} = await client.functions.invoke('billbee', {body: Object.assign({aktion}, payload || {})});
      if (error) {
        let msg = error.message || String(error);
        try { const b = await error.context.json(); if (b && b.fehler) msg = b.fehler; } catch (e) { /* Text behalten */ }
        throw new Error(msg);
      }
      if (data && data.fehler) throw new Error(data.fehler);
      return data;
    }

    return {
      demo: false,
      label: 'Billbee',

      async listOrders() { return (await call('liste')).bestellungen || []; },
      async findOrdersByCode(code) { return (await call('scan', {code: String(code).trim()})).bestellungen || []; },
      async getDeliveryNote(o) {
        const r = await call('lieferschein', {kunde: o.customerId, id: o.id, nr: o.no});
        return {kind: 'pdf', base64: r.pdf};
      },
      async setStatus(o, status) { await call('status', {kunde: o.customerId, id: o.id, nr: o.no, status}); },
      async createLabel(o, {weightKg}) {
        const s = o.shipping || {};
        if (!s.providerId || !s.productId) throw new Error('Versanddienst fehlt in der Billbee-Bestellung');
        const r = await call('label', {kunde: o.customerId, id: o.id, nr: o.no, providerId: s.providerId, productId: s.productId, gewichtKg: weightKg});
        return {carrier: o.carrier || r.carrier || '', tracking: r.tracking, label: {kind: 'pdf', base64: r.pdf}};
      },
      async listModified(kunde, seit, seite) {
        const r = await call('auswertung', {kunde, seit: new Date(seit).toISOString(), seite});
        return {orders: r.bestellungen || [], pages: r.seiten || 1, total: r.gesamt};
      },
      // Labels werden in Billbee nicht storniert: ungenutzte Labels kosten nichts (nur Gescanntes wird berechnet)
      async cancelLabel() {},

      // Edge Function wach halten, damit der nächste Scan nicht auf ihren Start wartet.
      // Kein Billbee-Aufruf: Codes, die keine Zahl sind, beantwortet die Function sofort mit „nichts gefunden“.
      async warmUp() { await call('scan', {code: 'wach'}); },
      // Einstellungen → „Shops prüfen“: Anzahl Bestellungen je Shop und Status seit Datum (ms)
      checkShops: (kunde, seit) => call('shops', {kunde, seit: new Date(seit).toISOString()}),

      // Für die Einrichtung (Browser-Konsole): RS.app.diagnose('seses', 'Billbee-ID')
      diagnose: (kunde, id) => call('diagnose', {kunde, id})
    };
  }

  RS.data = Object.assign(RS.data || {}, {createBillbeeQuelle});
})(globalThis.RS = globalThis.RS || {});
