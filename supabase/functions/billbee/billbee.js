// RoFru Scan – Billbee-Anbindung für die Edge Function „billbee“.
// Reines JavaScript (ES-Modul) ohne Deno-Abhängigkeiten, damit es auch mit Node getestet werden kann.
// Endpunkte laut Billbee-API (Swagger), vor Änderungen in der aktuellen Doku prüfen:
//   GET  /orders                          Liste (orderStateId[], modifiedAtMin, minOrderDate, page, pageSize ≤ 250); ohne shopId = alle Shops
//   GET  /orders/{id}                     eine Bestellung (6 je Minute und Bestellung)
//   PUT  /orders/{id}/orderstate          {NewStateId}
//   POST /orders/CreateDeliveryNote/{id}?includePdf=true   (1 je 5 Minuten und Bestellung)
//   POST /shipment/shipwithlabel          {OrderId, ProviderId, ProductId, WeightInGram, ChangeStateToSend}
//   GET  /enums/orderstates, GET /shipment/shippingproviders   (Diagnose)

export const BASE_URL = 'https://app.billbee.io/api/v1';

// Billbee-Status-IDs (Im Fulfillment = 16 laut SESES; alle mit Aktion „diagnose“ gegen /enums/orderstates prüfen)
export const STATE = {BESTAETIGT: 2, BEZAHLT: 3, VERSENDET: 4, GELOESCHT: 6, STORNIERT: 8, IM_FULFILLMENT: 16};
const APP_STATUS = {2: 'bestaetigt', 3: 'bezahlt', 16: 'fulfillment', 4: 'versendet', 6: 'storniert', 8: 'storniert'};
export const STATE_FOR = {fulfillment: STATE.IM_FULFILLMENT, versendet: STATE.VERSENDET};

export const appStatus = id => APP_STATUS[id] || 'andere';

// ---------- Umrechnung Billbee-Bestellung → Datenmodell der App (js/data/schnittstelle.js) ----------
function itemWeightKg(it) {
  const g = it && it.Product ? it.Product.Weight : null;
  return g == null || !(g > 0) ? null : Math.round(g) / 1000;
}
function noteOf(o) {
  // Eigene Notiz und Nachrichten des Kunden; interne Anmerkungen nur in der App, nie auf Papier
  const parts = [];
  if (o.SellerComment && String(o.SellerComment).trim()) parts.push(String(o.SellerComment).trim());
  (o.Comments || []).forEach(c => { if (c && c.Text && String(c.Text).trim()) parts.push(String(c.Text).trim()); });
  return [...new Set(parts)].join(' · ');
}
export function mapOrder(o, customerId) {
  const items = (o.OrderItems || []).filter(it => !it.IsCoupon).map(it => ({
    sku: (it.Product && (it.Product.SKU || it.Product.Id)) || '',
    name: (it.Product && it.Product.Title) || '',
    qty: Number(it.Quantity) || 0,
    weightKg: itemWeightKg(it)
  }));
  let weightKg = null;
  if (o.ShipWeightKg > 0) weightKg = Math.round(o.ShipWeightKg * 10) / 10;
  else if (items.length && items.every(i => i.weightKg != null)) {
    weightKg = Math.round(items.reduce((a, i) => a + i.qty * i.weightKg, 0) * 10) / 10;
  }
  const a = o.ShippingAddress || {};
  const name = [a.Company, [a.FirstName, a.LastName].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  return {
    id: String(o.BillBeeOrderId),
    no: o.OrderNumber || String(o.BillBeeOrderId),
    customerId,
    created: o.CreatedAt ? Date.parse(o.CreatedAt) : null,
    ordered: o.OrderDate ? Date.parse(o.OrderDate) : (o.CreatedAt ? Date.parse(o.CreatedAt) : null),
    status: appStatus(o.State),
    billbeeState: o.State,
    carrier: o.ShippingProviderName || '',
    shipping: {
      providerId: o.ShippingProviderId ? String(o.ShippingProviderId) : null,
      productId: o.ShippingProviderProductId ? String(o.ShippingProviderProductId) : null,
      providerName: o.ShippingProviderName || '',
      productName: o.ShippingProviderProductName || '',
      profileId: o.ShippingProfileId ? String(o.ShippingProfileId) : null
    },
    items,
    weightKg,
    note: noteOf(o),
    tags: o.Tags || [],
    // Adresse nur zur Anzeige im Browser; wird nirgends gespeichert
    rcpt: {name, street: [a.Street, a.HouseNumber].filter(Boolean).join(' '), zip: a.Zip || '', city: a.City || ''},
    shippedToday: o.State === STATE.VERSENDET && o.ShippedAt ? Date.parse(o.ShippedAt) : null
  };
}

// Für die Auswertung: ohne Adresse, dafür mit Versanddatum und Anzahl der Sendungen laut Billbee
export function mapReportOrder(o, customerId) {
  const {rcpt: _adresse, ...m} = mapOrder(o, customerId);
  return {...m, bbShippedAt: o.ShippedAt ? Date.parse(o.ShippedAt) : null, bbLabels: (o.ShippingIds || []).length};
}

// ---------- Shop-Prüfung: welche Bestellungen je Shop und Status kommen in die App? ----------
export const shopName = o => (o.Seller && o.Seller.BillbeeShopName) || (o.Seller && o.Seller.BillbeeShopId ? 'Shop ' + o.Seller.BillbeeShopId : 'Ohne Shop (z. B. von Hand angelegt)');
const STATE_NAMES = {2: 'Bestätigt', 3: 'Bezahlt', 4: 'Versendet', 6: 'Gelöscht', 8: 'Storniert', 16: 'Im Fulfillment'};
const LISTED = {[STATE.BESTAETIGT]: 'ja', [STATE.BEZAHLT]: 'ja', [STATE.IM_FULFILLMENT]: 'ja', [STATE.VERSENDET]: 'heute'};
/* orders: Billbee-Bestellungen, enumStates: Antwort von /enums/orderstates (optional, für Namen seltener Status)
   → [{shop, status, statusId, anzahl, inApp: 'ja' | 'heute' | 'nein'}], nur Zahlen, keine Endkundendaten */
export function shopOverview(orders, enumStates) {
  const names = {};
  if (Array.isArray(enumStates)) enumStates.forEach(s => { if (s && s.Id != null && s.Name) names[s.Id] = String(s.Name).replace(/_/g, ' '); });
  const rows = new Map();
  for (const o of orders) {
    const key = ((o.Seller && o.Seller.BillbeeShopId) || '') + '|' + shopName(o) + '|' + o.State;
    if (!rows.has(key)) rows.set(key, {shop: shopName(o), statusId: o.State, status: STATE_NAMES[o.State] || names[o.State] || 'Status ' + o.State,
                                       anzahl: 0, inApp: LISTED[o.State] || 'nein'});
    rows.get(key).anzahl++;
  }
  return [...rows.values()].sort((a, b) => a.shop.localeCompare(b.shop, 'de') || a.statusId - b.statusId);
}

// ---------- Große IDs verlustfrei ----------
// Billbee-IDs sind int64 und liegen teils über 2^53 (z. B. 20000000122079427). JSON.parse würde sie runden
// (auf Vielfache von 4) und damit eine falsche, womöglich fremde Bestellung treffen. Deshalb werden ganze Zahlen
// ab 16 Stellen vor dem Parsen in Text umgewandelt und beim Senden wieder als exakte Zahl geschrieben.
export function parseJsonSafe(text) {
  let out = '', i = 0, start = 0, inStr = false;
  while (i < text.length) {
    const c = text[i];
    if (inStr) {
      if (c === '\\') i += 2;
      else { if (c === '"') inStr = false; i++; }
      continue;
    }
    if (c === '"') { inStr = true; i++; continue; }
    if (c === '-' || (c >= '0' && c <= '9')) {
      let j = i + 1;
      while (j < text.length && /[0-9.eE+\-]/.test(text[j])) j++;
      const lit = text.slice(i, j);
      if (/^-?\d{16,}$/.test(lit)) { out += text.slice(start, i) + '"' + lit + '"'; start = j; }
      i = j; continue;
    }
    i++;
  }
  return JSON.parse(out + text.slice(start));
}
// Ganze Zahl als Text (nur Ziffern) → exakt; für den Body an Billbee
const BIG = '\u0000big:';
export const bigId = v => { const t = String(v == null ? '' : v).trim(); if (!/^\d{1,20}$/.test(t)) throw new BillbeeError('Ungültige ID: ' + t, 400); return BIG + t; };
export const stringifySafe = obj => JSON.stringify(obj).replace(/"\\u0000big:(\d+)"/g, '$1');

// ---------- HTTP mit Bremse und Wiederholung ----------
export class BillbeeError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

// Fehlertext aus der Billbee-Antwort (JSON oder Klartext), gekürzt; enthält keine Zugangsdaten
export function errorDetail(json, text) {
  if (json && typeof json === 'object') {
    const parts = [json.ErrorMessage, json.Message, json.ErrorDescription, json.error_description, json.error]
      .filter(x => typeof x === 'string' && x);
    if (json.ModelState && typeof json.ModelState === 'object')
      for (const [k, v] of Object.entries(json.ModelState)) parts.push(k + ': ' + [].concat(v).join(', '));
    if (parts.length) return parts.join(' · ').slice(0, 300);
  }
  const t = String(text || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, 300) : 'keine Angabe von Billbee';
}

/* opts: apiKey, user, password, fetch, sleep(ms), now() */
export function createBillbeeClient(opts) {
  const fetchFn = opts.fetch || globalThis.fetch;
  const sleep = opts.sleep || (ms => new Promise(r => setTimeout(r, ms)));
  const now = opts.now || Date.now;
  const auth = 'Basic ' + btoa(unescape(encodeURIComponent(opts.user + ':' + opts.password)));
  const lastCall = new Map();          // je Endpunkt: höchstens 2 Aufrufe pro Sekunde
  const GAP_MS = 550, RETRIES = 3;

  const endpointKey = (method, path) => method + ' ' + path.split('?')[0].replace(/\/\d+(?=\/|$)/g, '/{id}');

  async function call(method, path, body) {
    const key = endpointKey(method, path);
    for (let attempt = 0; ; attempt++) {
      const wait = (lastCall.get(key) || 0) + GAP_MS - now();
      if (wait > 0) await sleep(wait);
      lastCall.set(key, now());
      const res = await fetchFn(BASE_URL + path, {
        method,
        headers: {'X-Billbee-Api-Key': opts.apiKey, 'Authorization': auth, 'Accept': 'application/json',
                  ...(body ? {'Content-Type': 'application/json'} : {})},
        body: body ? stringifySafe(body) : undefined
      });
      if (res.status === 429 && attempt < RETRIES) {
        const ra = Number(res.headers && res.headers.get ? res.headers.get('Retry-After') : 0);
        await sleep(ra > 0 ? ra * 1000 : 1000 * (attempt + 1));
        continue;
      }
      const text = await res.text();
      let json = null;
      try { json = text ? parseJsonSafe(text) : null; } catch (e) { json = null; }
      if (!res.ok) {
        const msg = res.status === 429 ? 'Billbee: zu viele Anfragen, bitte kurz warten'
          : res.status === 401 || res.status === 403 ? 'Billbee: Zugang abgelehnt (API-Schlüssel, Benutzer oder Passwort prüfen)'
          : res.status === 404 ? 'Billbee: nicht gefunden bei ' + key + ' – ' + errorDetail(json, text)
          : 'Billbee: Fehler ' + res.status + ' bei ' + key + ' – ' + errorDetail(json, text);
        throw new BillbeeError(msg, res.status);
      }
      if (json && json.ErrorMessage) throw new BillbeeError('Billbee: ' + json.ErrorMessage, res.status);
      return json;
    }
  }

  return {
    call,

    // Offene Bestellungen (Bestätigt, Bezahlt, Im Fulfillment; alle Shops) und heute versendete
    async openOrders(sinceIso) {
      const out = [];
      const page = async q => {
        for (let p = 1; p <= 40; p++) {
          const r = await call('GET', '/orders?' + q + '&pageSize=250&page=' + p);
          out.push(...((r && r.Data) || []));
          const pg = r && r.Paging;
          if (!pg || p >= (pg.TotalPages || 1)) break;
        }
      };
      await page([STATE.BESTAETIGT, STATE.BEZAHLT, STATE.IM_FULFILLMENT].map(s => 'orderStateId=' + s).join('&'));
      await page('orderStateId=' + STATE.VERSENDET + '&modifiedAtMin=' + encodeURIComponent(String(sinceIso).replace(/\.\d+Z$/, 'Z')));
      return out;
    },
    // Auswertung: eine Seite aller seit sinceIso geänderten Bestellungen, jeder Status.
    // Wer ab diesem Tag versendet wurde, wurde ab diesem Tag auch geändert – so fehlt keine versendete Bestellung.
    async modifiedOrders(sinceIso, page) {
      const r = await call('GET', '/orders?modifiedAtMin=' + encodeURIComponent(String(sinceIso).replace(/\.\d+Z$/, 'Z')) + '&pageSize=250&page=' + page);
      const pg = (r && r.Paging) || {}, orders = (r && r.Data) || [];
      return {orders, seiten: pg.TotalPages || 1, gesamt: pg.TotalRows == null ? null : pg.TotalRows};
    },
    // Alle Bestellungen ab einem Bestelldatum, jeder Shop und jeder Status (nur für die Shop-Prüfung)
    async ordersSince(sinceIso, maxPages = 20) {
      const orders = [];
      for (let p = 1; ; p++) {
        const r = await call('GET', '/orders?minOrderDate=' + encodeURIComponent(String(sinceIso).replace(/\.\d+Z$/, 'Z')) + '&pageSize=250&page=' + p);
        orders.push(...((r && r.Data) || []));
        const total = (r && r.Paging && r.Paging.TotalPages) || 1;
        if (p >= total) return {orders, vollstaendig: true};
        if (p >= maxPages) return {orders, vollstaendig: false};
      }
    },
    async order(id) {
      try { const r = await call('GET', '/orders/' + encodeURIComponent(id)); return r && r.Data; }
      catch (e) { if (e.status === 404) return null; throw e; }
    },
    setState: (id, stateId) => call('PUT', '/orders/' + encodeURIComponent(id) + '/orderstate', {NewStateId: stateId}),
    async deliveryNote(id) {
      let r;
      try { r = await call('POST', '/orders/CreateDeliveryNote/' + encodeURIComponent(id) + '?includePdf=true'); }
      catch (e) {
        if (e.status === 429) throw new BillbeeError('Lieferschein dieser Bestellung erst nach 5 Minuten wieder abrufbar', 429);
        throw e;
      }
      const d = (r && r.Data) || {};
      const pdf = d.PDFData || d.PdfData || d.pdfData || d.Pdf || null;
      if (!pdf) throw new BillbeeError('Billbee: Lieferschein ohne PDF zurückgegeben', 200);
      return pdf;
    },
    async label(id, {providerId, productId, weightKg}) {
      const r = await call('POST', '/shipment/shipwithlabel', {
        OrderId: bigId(id), ProviderId: bigId(providerId), ProductId: bigId(productId),
        WeightInGram: Math.round(weightKg * 1000), ChangeStateToSend: false
      });
      const d = (r && r.Data) || {};
      if (!d.LabelDataPdf) throw new BillbeeError('Billbee: Label ohne PDF zurückgegeben', 200);
      return {tracking: d.ShippingId || '', carrier: d.Carrier || '', pdf: d.LabelDataPdf};
    }
  };
}
