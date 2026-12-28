/* RoFru Scan – Fachlogik.
   Reine Funktionen ohne Datenzugriff und ohne Oberfläche: Pakete, Paletten, Stapel, Auswertung.
   Die Regeln stehen in CLAUDE.md („Fachliche Entscheidungen“). Einstellungen kommen je Kunde herein. */
(function (RS) {
  'use strict';
  const {round1, dayStart} = RS.util;

  // Bestellstatus, wie die App sie kennt (Billbee-Status werden im Datenzugriff darauf abgebildet)
  const STATUS = {bestaetigt:'Bestätigt', bezahlt:'Bezahlt', fulfillment:'Im Fulfillment', versendet:'Versendet', storniert:'Storniert'};

  // Voreinstellungen je Kunde; fehlende Werte eines Kunden werden hiermit aufgefüllt
  const CUSTOMER_DEFAULTS = {
    limitKg: 21,              // Gewichtsgrenze je Paket
    paletteTag: 'Palette',    // Billbee-Tag für Palette
    paletteMarker: '#PALETTE',// Kennzeichen in der Notiz
    statusChange: true,       // Status in Billbee wechseln (sonst Tag, noch offen)
    color: '#2f6b3a'
  };
  const withDefaults = c => Object.assign({}, CUSTOMER_DEFAULTS, c || {});

  // „Bestätigt“ und „Bezahlt“ gelten als neu (Entscheidung Gabriel 28.12.2026, bis auf Widerruf)
  const isNew = o => o.status === 'bestaetigt' || o.status === 'bezahlt';
  // Notiz vorhanden → im Büro eigene Liste „Neu mit Hinweis“, damit „Neu“ auf einmal gedruckt werden kann
  const hasNote = o => !!String(o.note || '').trim();
  const splitNew = list => ({ohne: list.filter(o => isNew(o) && !hasNote(o)), mit: list.filter(o => isNew(o) && hasNote(o))});
  // Stichtag (js/config.js „bestellungenAb“): ältere Bestellungen ignoriert die App. Ohne Datum: zählt mit.
  const orderDate = o => o.ordered || o.created || null;
  const inScope = (o, minMs) => !minMs || !orderDate(o) || orderDate(o) >= minMs;
  const qtySum = o => o.items.reduce((a, i) => a + i.qty, 0);
  const activeShip = o => (o.shipments || []).filter(s => s.active);

  // Bestellgewicht aus den Artikeln; null, sobald bei einem Artikel das Gewicht fehlt
  function orderWeight(items) {
    if (items.some(i => i.weightKg == null)) return null;
    return round1(items.reduce((a, i) => a + i.qty * i.weightKg, 0));
  }
  const missingWeightItems = o => o.items.filter(i => i.weightKg == null);

  // Palette: Tag oder Kennzeichen in der Notiz. „Palette“ nur im Freitext → nur Warnung.
  function isPalette(o, cust) {
    const c = withDefaults(cust);
    const tag = String(c.paletteTag || '').toLowerCase();
    const marker = String(c.paletteMarker || '').toLowerCase();
    return (o.tags || []).some(t => tag && t.toLowerCase() === tag) ||
           (!!marker && String(o.note || '').toLowerCase().includes(marker));
  }
  const paletteWarn = (o, cust) => !isPalette(o, cust) && /palett/i.test(o.note || '');
  const goesOnPalette = (o, cust) => isPalette(o, cust) || !!o.spedition;

  // Pakete = ceil(Gewicht / Grenze), mindestens 1; null, wenn Gewicht fehlt
  function pkgCount(weightKg, limitKg) {
    if (weightKg == null) return null;
    return Math.max(1, Math.ceil(weightKg / limitKg - 1e-9));
  }
  // Gewicht gleichmäßig verteilt (33,6 kg bei 21 kg → [16,8; 16,8])
  function splitWeights(weightKg, limitKg) {
    const n = pkgCount(weightKg, limitKg);
    if (n == null) return null;
    return Array.from({length: n}, () => round1(weightKg / n));
  }
  // Zusatzpaket nach „bereits versendet“: Anteil, höchstens die Grenze
  const extraWeight = (weightKg, activeCount, limitKg) => round1(Math.min(limitKg, weightKg / (activeCount + 1)));

  // Versanddienst aus Billbee vorhanden? (Demo-Bestellungen haben kein „shipping“ und gelten als vollständig)
  const shippingMissing = o => !!o.shipping && !(o.shipping.providerId && o.shipping.productId);
  // Nur diese Billbee-Status dürfen am Scan-Platz bearbeitet werden
  const scannable = o => isNew(o) || o.status === 'fulfillment' || o.status === 'versendet';

  function flags(o, cust) {
    const c = withDefaults(cust), f = [];
    if (o.weightKg == null) f.push(['red', 'GEWICHT FEHLT']);
    if (shippingMissing(o) && !goesOnPalette(o, c)) f.push(['red', 'VERSAND FEHLT']);
    if (goesOnPalette(o, c)) f.push(['blue', 'PALETTE']);
    else { const n = pkgCount(o.weightKg, c.limitKg); if (n > 1) f.push(['orange', n + ' PAKETE']); }
    if (hasNote(o)) f.push(['yellow', 'HINWEIS']);
    if (paletteWarn(o, c)) f.push(['yellow', 'Palette erwähnt?']);
    return f;
  }

  // Druckstapel in fester Reihenfolge, jeder mit internem Trennblatt
  const STACKS = [
    {key:'normal',  title:'NORMAL',                 text:'Normale Pakete – packen und scannen.'},
    {key:'hinweis', title:'MIT HINWEIS',            text:'Vor dem Packen die Hinweise unten lesen.'},
    {key:'palette', title:'PALETTE',                text:'Nicht in Pakete packen – auf Palette, DSV-Auftrag im Büro.'},
    {key:'klaeren', title:'KLÄREN – GEWICHT FEHLT', text:'Noch nicht packen: Gewicht fehlt in Billbee, Kunde informieren.'}
  ];
  function stackOf(o, cust) {
    if (goesOnPalette(o, cust)) return 'palette';
    if (o.weightKg == null) return 'klaeren';
    if (hasNote(o)) return 'hinweis';
    return 'normal';
  }
  // Hauptartikel = Position mit der größten Menge
  const mainSku = o => o.items.slice().sort((a, b) => b.qty - a.qty)[0].sku;
  const sortForPrint = list => list.slice().sort((a, b) => mainSku(a).localeCompare(mainSku(b)) || String(a.no).localeCompare(String(b.no)));
  // Liste → [{stack, orders}] in Stapel-Reihenfolge, leere Stapel weggelassen
  function groupStacks(list, custOf) {
    const sorted = sortForPrint(list);
    return STACKS.map(st => ({stack: st, orders: sorted.filter(o => stackOf(o, custOf(o)) === st.key)}))
                 .filter(g => g.orders.length);
  }

  // Auswertung aus dem Protokoll (Abrechnung): Artikel, Bestellungen, Pakete je Versanddienst, Paletten.
  // Stornierte Labels zählen nicht.
  function stats(log, from, to) {
    const inRange = log.filter(l => l.at >= from && l.at < to);
    const cancelled = new Set(log.filter(l => l.type === 'storno').map(l => l.orderId + '|' + l.tracking));
    const pk = inRange.filter(l => l.type === 'paket' && !cancelled.has(l.orderId + '|' + l.tracking));
    const pal = inRange.filter(l => l.type === 'palette');
    const byCar = {};
    pk.forEach(l => byCar[l.carrier] = (byCar[l.carrier] || 0) + 1);
    const orders = new Map();
    pk.concat(pal).forEach(l => orders.set(l.orderId, l.items));
    let art = 0; orders.forEach(v => art += v);
    return {orders: orders.size, pk: pk.length, pal: pal.length, art, byCar};
  }

  // ---------- Auswertung für die Abrechnung: versendete Bestellungen, Pakete, Menge je SKU ----------
  // Wann und wie wurde eine Bestellung versendet? null = nicht versendet; at null = versendet, aber ohne Datum.
  // Der Zeitpunkt der App geht vor; ohne Scan in der App zählt das Versanddatum aus Billbee.
  function shipInfo(o, cust) {
    const active = activeShip(o);
    const appAt = o.shippedAt || (active.length ? Math.min(...active.map(s => s.at)) : null);
    let at = appAt;
    if (!appAt) {
      // „Bestätigt“/„Bezahlt“ mit Versanddatum zählt: z. B. Zahlung erst nach dem Versand eingegangen
      if (o.status === 'fulfillment' || o.status === 'storniert') return null;
      if (!o.bbShippedAt && o.status !== 'versendet') return null;
      at = o.bbShippedAt || null;
    }
    // Labels, die direkt in Billbee erzeugt wurden, kommen dazu; in der App stornierte Labels zählen nicht
    const packages = active.length + Math.max(0, (o.bbLabels || 0) - (o.shipments || []).length);
    return {at, viaApp: !!appAt, packages, palette: !packages && goesOnPalette(o, cust)};
  }
  /* Jede Bestellung zählt genau einmal, am Versandtag, mit allen Paketen und Artikeln.
     → {orders, packages, palettes, qty, skus: [{sku, name, qty, orders}], list: [{o, at, viaApp, packages, palette}], undated: [Order]} */
  function report(orders, from, to, cust, onlyApp) {
    const list = [], undated = [], skus = new Map();
    for (const o of orders) {
      const s = shipInfo(o, cust);
      if (!s || (onlyApp && !s.viaApp)) continue;
      if (s.at == null) { undated.push(o); continue; }
      if (s.at < from || s.at >= to) continue;
      list.push(Object.assign({o}, s));
      const seen = new Set();
      o.items.forEach(i => {
        const key = i.sku ? 's|' + i.sku : 'n|' + i.name;
        if (!skus.has(key)) skus.set(key, {sku: i.sku, name: i.name, qty: 0, orders: 0});
        const r = skus.get(key);
        r.qty += i.qty;
        if (!seen.has(key)) { seen.add(key); r.orders++; }
      });
    }
    list.sort((a, b) => a.at - b.at);
    const rows = [...skus.values()].sort((a, b) => b.qty - a.qty || String(a.sku).localeCompare(String(b.sku)));
    const sum = f => list.reduce((a, x) => a + f(x), 0);
    return {orders: list.length, packages: sum(x => x.packages), palettes: sum(x => x.palette ? 1 : 0),
            qty: rows.reduce((a, r) => a + r.qty, 0), skus: rows, list, undated};
  }

  // CSV für Excel: Semikolon, UTF-8 mit BOM
  function csv(rows) {
    return '﻿' + rows.map(r => r.map(v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`).join(';')).join('\r\n');
  }

  // Doppelscan: gleicher Code innerhalb 1,5 s
  const DOUBLE_SCAN_MS = 1500, NOTE_CONFIRM_MS = 60000, EXTRA_CONFIRM_MS = 30000;
  const isDoubleScan = (last, code, now) => !!last && last.code === code && now - last.at < DOUBLE_SCAN_MS;

  RS.logic = {
    STATUS, CUSTOMER_DEFAULTS, withDefaults, STACKS,
    isNew, hasNote, splitNew, orderDate, inScope, qtySum, activeShip, orderWeight, missingWeightItems,
    isPalette, paletteWarn, goesOnPalette, pkgCount, splitWeights, extraWeight,
    flags, shippingMissing, scannable, stackOf, mainSku, sortForPrint, groupStacks, stats, shipInfo, report, csv,
    DOUBLE_SCAN_MS, NOTE_CONFIRM_MS, EXTRA_CONFIRM_MS, isDoubleScan, dayStart
  };
})(globalThis.RS = globalThis.RS || {});
