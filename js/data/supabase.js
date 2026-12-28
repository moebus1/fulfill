/* RoFru Scan – Datenzugriff über Supabase.
   App-Daten (Kunden, Bestellstatus der App, Sendungen, Protokoll) liegen in den Supabase-Tabellen
   aus supabase/migrations/. Bestelldaten liefert eine Bestellquelle (heute Demo, später Billbee
   über die Edge Function). Endkundenadressen werden nicht in Supabase gespeichert.
   Erfüllt die Schnittstelle aus js/data/schnittstelle.js. */
(function (RS) {
  'use strict';
  const L = RS.logic;

  const ms = t => (t ? Date.parse(t) : null);
  const iso = n => (n == null ? null : new Date(n).toISOString());
  const num = v => (v == null ? null : Number(v));
  const key = (customerId, id) => customerId + '|' + id;

  function must(res) {
    if (res && res.error) throw new Error('Supabase: ' + (res.error.message || res.error));
    return res ? res.data : null;
  }

  // ---------- Umrechnung Tabellen ↔ Datenmodell ----------
  const custFromRow = r => L.withDefaults({
    id: r.id, name: r.name, color: r.farbe, limitKg: num(r.gewichtsgrenze_kg),
    paletteTag: r.palette_tag, paletteMarker: r.palette_kennzeichen, statusChange: r.statuswechsel
  });
  const CUST_COLS = {name: 'name', color: 'farbe', limitKg: 'gewichtsgrenze_kg', paletteTag: 'palette_tag',
                     paletteMarker: 'palette_kennzeichen', statusChange: 'statuswechsel'};
  function custToRow(c) {
    const r = {};
    Object.keys(CUST_COLS).forEach(k => { if (c[k] !== undefined) r[CUST_COLS[k]] = c[k]; });
    return r;
  }
  const shipFromRow = r => ({
    pkg: r.paket_nr, carrier: r.versanddienst, tracking: r.sendungsnummer, weightKg: num(r.gewicht_kg),
    at: ms(r.erstellt_am), active: !r.storniert_am, cancelAt: ms(r.storniert_am)
  });
  const logFromRow = (r, custName) => ({
    at: ms(r.zeit), customerId: r.kunde_id, customer: custName(r.kunde_id), orderId: r.billbee_id, no: r.bestellnummer,
    type: r.art, pkg: r.paket_nr == null ? '' : r.paket_nr, carrier: r.versanddienst || '', tracking: r.sendungsnummer || '',
    weightKg: num(r.gewicht_kg), items: r.artikelmenge
  });
  const logToRow = e => ({
    zeit: iso(e.at), kunde_id: e.customerId, billbee_id: String(e.orderId), bestellnummer: e.no, art: e.type,
    paket_nr: e.pkg === '' || e.pkg == null ? null : Number(e.pkg), versanddienst: e.carrier || null,
    sendungsnummer: e.tracking || null, gewicht_kg: e.weightKg, artikelmenge: e.items
  });

  // Bestellung aus der Quelle + App-Zeile + Sendungen → Order wie in schnittstelle.js
  function merge(o, row, ships) {
    const x = Object.assign({}, o);
    delete x.shippedToday;
    row = row || {};
    x.printedAt = ms(row.lieferschein_gedruckt_am);
    x.ack = !!row.hinweis_bestaetigt_am;
    x.spedition = !!row.palette_am;
    x.paletteAt = ms(row.palette_am);
    x.dsv = row.dsv_nummer || null;
    x.dsvAt = ms(row.dsv_am);
    x.shippedAt = ms(row.versendet_am);
    x.shipments = (ships || []).slice().sort((a, b) => a.paket_nr - b.paket_nr).map(shipFromRow);
    // Ohne Statuswechsel in Billbee (Kundeneinstellung) zeigt die App den Stand aus ihren eigenen Daten
    if (x.status !== 'storniert') {
      if (x.shippedAt && x.status !== 'versendet') x.status = 'versendet';
      else if (x.printedAt && L.isNew(x)) x.status = 'fulfillment';
    }
    return x;
  }

  /* client: Supabase-Client (angemeldet), quelle: Bestellquelle (QUELLE_METHODS) */
  function createSupabaseDataSource({client, quelle}) {
    RS.data.checkQuelle(quelle);
    let customers = [];

    async function loadCustomers() {
      customers = must(await client.from('kunden').select('*').eq('aktiv', true).order('name')).map(custFromRow);
      return customers;
    }
    const custOf = id => customers.find(c => c.id === id) || L.withDefaults({id, name: id});
    const custName = id => custOf(id).name;

    // App-Zeilen und Sendungen zu einer Liste von Bestellungen laden und zusammenführen
    async function withAppData(orders) {
      if (!orders.length) return [];
      if (!customers.length) await loadCustomers();
      const ids = [...new Set(orders.map(o => String(o.id)))];
      const rows = [], ships = [];
      for (let i = 0; i < ids.length; i += 200) {          // URL-Länge begrenzen
        const part = ids.slice(i, i + 200);
        const [r, s] = await appRows(part);
        rows.push(...r); ships.push(...s);
      }
      return mergeAll(orders, rows, ships);
    }
    const appRows = async ids => (await Promise.all([
      client.from('bestellungen').select('*').in('billbee_id', ids),
      client.from('sendungen').select('*').in('billbee_id', ids)
    ])).map(must);
    function mergeAll(orders, rows, ships) {
      const rowBy = new Map(rows.map(r => [key(r.kunde_id, r.billbee_id), r]));
      const shipBy = new Map();
      ships.forEach(s => { const k = key(s.kunde_id, s.billbee_id); if (!shipBy.has(k)) shipBy.set(k, []); shipBy.get(k).push(s); });
      return orders.map(o => merge(o, rowBy.get(key(o.customerId, o.id)), shipBy.get(key(o.customerId, o.id))));
    }
    async function fresh(o) {
      const hits = (await quelle.findOrdersByCode(o.id)).filter(x => x.customerId === o.customerId);
      if (!hits.length) throw new Error('Bestellung ' + o.no + ' nicht mehr gefunden');
      return (await withAppData(hits))[0];
    }
    // Zeile in „bestellungen“ anlegen oder ändern (nur die übergebenen Spalten)
    async function upsertRow(o, fields) {
      must(await client.from('bestellungen').upsert(Object.assign({
        kunde_id: o.customerId, billbee_id: String(o.id), bestellnummer: o.no, aktualisiert_am: iso(Date.now())
      }, fields), {onConflict: 'kunde_id,billbee_id'}));
    }
    const setStatus = async (o, status) => { if (custOf(o.customerId).statusChange) await quelle.setStatus(o, status); };

    return {
      demo: !!quelle.demo,
      label: 'Supabase · ' + (quelle.label || 'Billbee'),

      async getCustomers() { return loadCustomers(); },
      async saveCustomer(c) {
        must(await client.from('kunden').update(custToRow(c)).eq('id', c.id));
        await loadCustomers();
        return custOf(c.id);
      },

      async listOrders() { return withAppData(await quelle.listOrders()); },
      // Scan: Billbee und App-Daten gleichzeitig abfragen (der Barcode enthält die Billbee-ID)
      async findOrdersByCode(code) {
        const id = String(code).trim();
        const app = appRows([id]);
        app.catch(() => {});                 // Fehler erst melden, wenn Billbee geantwortet hat
        const orders = await quelle.findOrdersByCode(id);
        if (!orders.every(o => String(o.id) === id)) return withAppData(orders);
        const [rows, ships] = await app;
        return mergeAll(orders, rows, ships);
      },

      async markPrinted(orders) {
        if (!customers.length) await loadCustomers();
        const now = Date.now();
        for (const o of orders) {
          if (!L.isNew(o)) continue;
          await setStatus(o, 'fulfillment');
          await upsertRow(o, {lieferschein_gedruckt_am: iso(now)});
        }
      },
      async getDeliveryNote(o) { return quelle.getDeliveryNote(o); },

      async createLabel(o, {weightKg, caption}) {
        const [, count] = await Promise.all([
          upsertRow(o, {}),
          client.from('sendungen').select('id').eq('kunde_id', o.customerId).eq('billbee_id', String(o.id)).then(r => must(r).length)
        ]);
        const r = await quelle.createLabel(o, {weightKg, caption});
        const row = must(await client.from('sendungen').insert({
          kunde_id: o.customerId, billbee_id: String(o.id), paket_nr: count + 1, versanddienst: r.carrier,
          sendungsnummer: r.tracking, gewicht_kg: weightKg
        }).select().single());
        return {shipment: shipFromRow(row), label: r.label};
      },
      async markShipped(o) {
        await setStatus(o, 'versendet');
        const now = Date.now();
        await upsertRow(o, {versendet_am: iso(now)});
        return Object.assign({}, o, {status: 'versendet', shippedAt: now});   // ohne neuen Billbee-Abruf
      },
      async cancelLabel(o, tracking) {
        await quelle.cancelLabel(o, tracking);
        must(await client.from('sendungen').update({storniert_am: iso(Date.now())})
          .eq('kunde_id', o.customerId).eq('billbee_id', String(o.id)).eq('sendungsnummer', tracking).is('storniert_am', null));
        const after = await fresh(o);
        if (!L.activeShip(after).length && !after.dsv) {
          await setStatus(o, 'fulfillment');
          await upsertRow(o, {versendet_am: null});
          return fresh(o);
        }
        return after;
      },
      async ackNote(o) { await upsertRow(o, {hinweis_bestaetigt_am: iso(Date.now())}); return Object.assign({}, o, {ack: true}); },
      async setPalette(o) {
        if (L.isNew(o)) await setStatus(o, 'fulfillment');
        await upsertRow(o, {palette_am: iso(Date.now())});
        return fresh(o);
      },
      async setDsv(o, number) {
        await setStatus(o, 'versendet');
        const now = iso(Date.now());
        await upsertRow(o, {dsv_nummer: number, dsv_am: now, versendet_am: now});
        return fresh(o);
      },

      async addLog(e) { must(await client.from('protokoll').insert(logToRow(e))); },
      async listLog(from, to) {
        if (!customers.length) await loadCustomers();
        const out = [], PAGE = 1000;
        for (let i = 0; ; i += PAGE) {
          const rows = must(await client.from('protokoll').select('*').gte('zeit', iso(from)).lt('zeit', iso(to))
            .order('zeit').order('id').range(i, i + PAGE - 1));
          out.push(...rows.map(r => logFromRow(r, custName)));
          if (rows.length < PAGE) return out;
        }
      },

      // Alles seit „from“ Geänderte aus Billbee, dazu die App-Daten. Was die App im Zeitraum versendet hat,
      // aber nicht in der Billbee-Liste steht, wird einzeln nachgeholt.
      async listShipped(customerId, from, to, onProgress) {
        const byId = new Map();
        let pages = 1, total = null;
        for (let p = 1; p <= pages; p++) {
          if (onProgress) onProgress(p, pages);
          const r = await quelle.listModified(customerId, from, p);
          pages = Math.max(pages, r.pages || 1);
          if (p === 1) total = r.total;
          r.orders.forEach(o => byId.set(o.id, o));
        }
        const complete = total == null || byId.size >= total;

        const PAGE = 1000, notFound = [];
        for (let i = 0; ; i += PAGE) {
          const rows = must(await client.from('bestellungen').select('billbee_id, bestellnummer').eq('kunde_id', customerId)
            .gte('versendet_am', iso(from)).lt('versendet_am', iso(to)).order('billbee_id').range(i, i + PAGE - 1));
          for (const r of rows) {
            if (byId.has(r.billbee_id)) continue;
            const hit = (await quelle.findOrdersByCode(r.billbee_id)).find(o => o.customerId === customerId);
            if (hit) byId.set(hit.id, hit); else notFound.push(r.bestellnummer || r.billbee_id);
          }
          if (rows.length < PAGE) break;
        }
        return {orders: await withAppData([...byId.values()]), notFound, complete};
      },

      // Shop-Prüfung: Bestellungen je Shop und Status (nur Billbee)
      checkShops: quelle.checkShops ? (kunde, seit) => quelle.checkShops(kunde, seit) : undefined,

      // Einrichtung: Status-IDs, Versanddienste, Versandfelder einer Bestellung (nur Billbee)
      diagnose: quelle.diagnose ? (kunde, id) => quelle.diagnose(kunde, id) : undefined,

      warmUp: quelle.warmUp ? () => quelle.warmUp() : undefined,

      // Demo-Bestellungen nachlegen, solange die Quelle eine Demo ist
      addDemoOrders: quelle.addDemoOrders ? n => quelle.addDemoOrders(n) : undefined
    };
  }

  RS.data = Object.assign(RS.data || {}, {createSupabaseDataSource});
  RS.supabaseIntern = {merge, custFromRow, custToRow, logToRow, logFromRow};   // für Tests
})(globalThis.RS = globalThis.RS || {});
