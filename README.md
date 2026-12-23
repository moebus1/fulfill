# RoFru Scan

Repository `fulfill` · später erreichbar über GitHub Pages unter `<konto>.github.io/fulfill/`

Fulfillment-App der Rodacher Fruchtsäfte GmbH: Lieferscheine im Büro drucken, am Scan-Platz den Lieferschein scannen und das passende Versandlabel erhalten.

## Stand: Demo-Version

- `index.html` im Browser öffnen, fertig (kein Build, kein Server nötig).
- Der Barcode auf dem Muster-Lieferschein enthält die Billbee-ID, wie in der Billbee-Vorlage von SESES.
- Alle Bestellungen sind erfundene Testdaten für den Kunden SESES.
- Daten liegen nur im Browser (localStorage). Es gibt noch keine Verbindung zu Billbee oder Supabase.
- Der Lieferschein ist ein Muster. Im Echtbetrieb druckt die App den Original-Lieferschein aus Billbee unverändert, ohne Hinweise oder Vermerke; Hinweise erscheinen nur in der App und auf dem internen Trennblatt.
- Labels sind ungültige Muster mit dem Aufdruck „DEMO – KEIN GÜLTIGES LABEL“.

## Bereiche

| Bereich | Inhalt |
| --- | --- |
| Büro | Listen Neu / Neu mit Hinweis / Im Fulfillment / Spedition offen / Heute versendet; Lieferscheine alle oder angehakt drucken, in Stapeln (Normal, Mit Hinweis, Palette, Klären) mit internem Trennblatt; Übergabeliste |
| Scan-Platz | Lieferschein scannen → Label; Hinweise bestätigen; Mehrpaket nach Gewichtsgrenze; Steuer-Barcodes PALETTE, STORNO, ABBRUCH |
| Protokoll | Artikel, Bestellungen, Pakete, Paletten je Zeitraum; Export als CSV |
| Einstellungen | je Kunde: Name, Gewichtsgrenze (Standard 21 kg), Palettenkennzeichen; je Gerät: Druckmodus; Demo zurücksetzen |

## Aufbau

Siehe Tabelle in `CLAUDE.md` („Stand“). Kurz: Oberfläche, Fachlogik und Datenzugriff sind getrennt; die Oberfläche spricht nur über `js/data/schnittstelle.js` mit Daten. Tests: `npm test`.

## Supabase einrichten

1. Supabase-Dashboard → **SQL Editor** → New query → Inhalt von `supabase/migrations/20261211000000_grundgeruest.sql` einfügen → **Run**.
2. **Authentication**: Selbstregistrierung ausschalten, unter **Users** Benutzer für Büro und Scan-Platz anlegen (Auto Confirm).
3. **Settings → API Keys**: Projekt-URL und Publishable Key in `js/config.js` eintragen. Beide dürfen öffentlich sein; nie den Secret Key oder Passwörter eintragen.
4. App öffnen und anmelden. Bestellungen sind bis zur Billbee-Anbindung weiter erfundene Demo-Bestellungen.

## Billbee einrichten

1. **Secrets** in Supabase (Edge Functions → Secrets): `BILLBEE_API_KEY`, `BILLBEE_USER`, `BILLBEE_API_PASSWORD`. Nie ins Repository oder in den Chat.
2. **Edge Function bereitstellen**: einmalig im GitHub-Repository unter Settings → Secrets and variables → Actions `SUPABASE_ACCESS_TOKEN` (Supabase → Account → Access Tokens) und `SUPABASE_PROJECT_ID` eintragen. Danach stellt die Action „Edge Functions bereitstellen“ die Function bei jeder Änderung auf `main` bereit (oder unter Actions von Hand starten).
3. **Prüfen**: In `js/config.js` `bestellquelle: 'billbee'` setzen, App öffnen, Einstellungen → „Billbee prüfen“ mit der Billbee-ID einer echten Bestellung. Dort müssen Versanddienst und Versandprodukt stehen.
4. Achtung: Ab jetzt sind die Aktionen echt. Lieferscheine drucken setzt in Billbee „Im Fulfillment“, Labels setzen „Versendet“ (Kunden-Mails gehen raus).

## Nächste Schritte

1. Demo am Büro-PC und am Scan-PC mit Scanner testen.
2. Supabase anbinden: Code fertig, Einrichtung siehe oben.
3. Billbee-API anbinden: erst lesend, dann Status und Lieferschein, zuletzt Labels.
4. Zebra Browser Print für den Labeldruck ohne Druckdialog.
