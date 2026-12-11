/* RoFru Scan – Datenschnittstelle.

   Die Oberfläche spricht ausschließlich über diese Schnittstelle mit Daten. Heute steckt dahinter
   die Demo (js/data/demo.js, localStorage). Später kommt eine zweite Umsetzung dazu, die Supabase
   und – über Edge Functions – Billbee anspricht. Oberfläche und Fachlogik bleiben dabei gleich.

   Alle Methoden sind asynchron (geben ein Promise zurück), auch in der Demo.

   ---------------------------------------------------------------------------------------------
   Datenmodell (so sieht die Oberfläche die Daten; die Umsetzung bildet Billbee darauf ab)

   Kunde (Customer)
     id            Kürzel, z. B. 'seses'
     name          Anzeigename, z. B. 'SESES'
     limitKg       Gewichtsgrenze je Paket
     paletteTag    Billbee-Tag für Palette        (Standard 'Palette')
     paletteMarker Kennzeichen in der Notiz        (Standard '#PALETTE')
     statusChange  Status in Billbee wechseln ja/nein
     color         Farbe in der Oberfläche
     Billbee-Zugangsdaten gehören NICHT hierher – sie liegen nur in Supabase-Secrets.

   Bestellung (Order)
     id            Billbee-ID (interne Bestell-ID). Steht im Barcode des Lieferscheins.
     no            Bestellnummer (nur Anzeige)
     customerId    Kunde
     created       Eingang (ms)
     status        'bestaetigt' | 'bezahlt' | 'fulfillment' | 'versendet' | 'storniert'
     carrier       'DHL' | 'UPS' – legt das System des Kunden fest, die App wählt nicht
     items         [{sku, name, qty, weightKg}]   weightKg null = Gewicht fehlt
     weightKg      Bestellgewicht aus Billbee, null wenn unvollständig
     note          Notiz (SellerComment/Comments)
     tags          Billbee-Tags
     rcpt          {name, street, zip, city} – nur zum Anzeigen/Label, nicht dauerhaft speichern
     printedAt     Lieferschein gedruckt (ms) oder null          ┐
     ack           Hinweis am Scan-Platz bestätigt               │
     spedition     geht auf Palette/Spedition                    │ App-Daten
     paletteAt     als Palette erfasst (ms)                       │ (später Supabase)
     dsv, dsvAt    DSV-Sendungsnummer und Zeitpunkt               │
     shippedAt     versendet (ms)                                 │
     shipments     [{pkg, carrier, tracking, weightKg, at, active, cancelAt}] ┘

   Dokument (Document) – Lieferschein oder Label zum Drucken
     {kind: 'html', html}      Demo-Muster
     {kind: 'pdf',  base64}    Original aus Billbee (später)

   Protokolleintrag (LogEntry)
     {at, customerId, customer, orderId, no, type: 'paket'|'palette'|'storno'|'dsv',
      pkg, carrier, tracking, weightKg, items}
   --------------------------------------------------------------------------------------------- */
(function (RS) {
  'use strict';

  const METHODS = {
    getCustomers:      'Alle Kunden mit Einstellungen → Customer[]',
    saveCustomer:      'Einstellungen eines Kunden speichern (customer) → Customer',
    listOrders:        'Bestellungen für das Büro: neu, im Fulfillment, Spedition offen, heute versendet → Order[]',
    findOrdersByCode:  'Scan: Bestellung(en) zum Barcode (Billbee-ID), immer mit aktuellem Billbee-Status → Order[] (0 = unbekannt, >1 = mehrdeutig)',
    markPrinted:       'Lieferscheine gedruckt: Status „Im Fulfillment“, Druckdatum merken (orderIds) → void',
    getDeliveryNote:   'Lieferschein zum Drucken (order) → Document',
    createLabel:       'Ein Paketlabel erzeugen (order, {weightKg, caption}) → {shipment, label: Document}; caption z. B. „1 von 2“ (nur Demo-Muster)',
    markShipped:       'Bestellung auf „Versendet“ setzen (orderId) → Order',
    cancelLabel:       'Label stornieren (orderId, tracking) → Order; ohne aktive Labels wieder „Im Fulfillment“',
    ackNote:           'Hinweis am Scan-Platz bestätigt (orderId) → Order',
    setPalette:        'Bestellung geht auf Palette, „Spedition offen“ (orderId) → Order',
    setDsv:            'DSV-Sendungsnummer eintragen, „Versendet“ (orderId, number) → Order',
    addLog:            'Protokolleintrag schreiben (entry) → void',
    listLog:           'Protokoll im Zeitraum (from, to) → LogEntry[]'
  };

  // Prüft, ob eine Umsetzung alle Methoden hat – hilft beim Austausch Demo ↔ Supabase/Billbee
  function check(ds) {
    const missing = Object.keys(METHODS).filter(m => typeof ds[m] !== 'function');
    if (missing.length) throw new Error('Datenzugriff unvollständig, es fehlen: ' + missing.join(', '));
    return ds;
  }

  RS.data = Object.assign(RS.data || {}, {METHODS, check});
})(globalThis.RS = globalThis.RS || {});
