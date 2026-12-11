# RoFru Scan

Repository `fulfill` · später erreichbar über GitHub Pages unter `<konto>.github.io/fulfill/`

Fulfillment-App der Rodacher Fruchtsäfte GmbH: Lieferscheine im Büro drucken, am Scan-Platz den Lieferschein scannen und das passende Versandlabel erhalten.

## Stand: Demo-Version

- Eine einzige Datei: `index.html`. Im Browser öffnen, fertig.
- Alle Bestellungen sind erfundene Testdaten für den Kunden SESES.
- Daten liegen nur im Browser (localStorage). Es gibt noch keine Verbindung zu Billbee oder Supabase.
- Der Lieferschein ist ein Muster. Im Echtbetrieb druckt die App den Original-Lieferschein aus Billbee unverändert, ohne Hinweise oder Vermerke; Hinweise erscheinen nur in der App und auf dem internen Trennblatt.
- Labels sind ungültige Muster mit dem Aufdruck „DEMO – KEIN GÜLTIGES LABEL“.

## Bereiche

| Bereich | Inhalt |
| --- | --- |
| Büro | Listen Neu / Im Fulfillment / Spedition offen / Heute versendet; Lieferscheindruck in Stapeln (Normal, Mit Hinweis, Palette, Klären) mit internem Trennblatt; Übergabeliste |
| Scan-Platz | Lieferschein scannen → Label; Hinweise bestätigen; Mehrpaket nach Gewichtsgrenze; Steuer-Barcodes PALETTE, STORNO, ABBRUCH |
| Protokoll | Artikel, Bestellungen, Pakete, Paletten je Zeitraum; Export als CSV |
| Einstellungen | Kunde, Gewichtsgrenze (Standard 21 kg), Druckmodus, Demo zurücksetzen |

## Nächste Schritte

1. Demo am Büro-PC und am Scan-PC mit Scanner testen.
2. Supabase-Projekt (Region Frankfurt) anbinden.
3. Billbee-API anbinden: erst lesend, dann Status und Lieferschein, zuletzt Labels.
4. Zebra Browser Print für den Labeldruck ohne Druckdialog.
