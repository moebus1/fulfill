# RoFru Scan – Projektkontext für Claude Code

Fulfillment-App der Rodacher Fruchtsäfte GmbH (Ansprechpartner: Gabriel Möbus). Wir versenden für Kunden, die jeweils einen eigenen Billbee-Account haben. Die App ersetzt den bisherigen Ablauf (Lieferschein und Label gleichzeitig in Billbee drucken) durch: Lieferscheine zentral drucken → packen → Lieferschein scannen → Label kommt.

GitHub-Repository: **`fulfill`** (veröffentlicht über GitHub Pages unter `<konto>.github.io/fulfill/`). Der Name der App in der Oberfläche bleibt „RoFru Scan“.

Sprache der Oberfläche und aller Texte: **Deutsch**. Nutzer sind Lagermitarbeiter: große Schrift, klare Farben, wenig Text.

## Stand

- `index.html` ist eine **Demo-Version**: eine einzige Datei, erfundene Daten (Kunde SESES), Speicherung nur im localStorage, keine Verbindung zu Billbee, Labels sind Muster. Sie zeigt den gewünschten Ablauf und dient als Vorlage.
- Start mit **einem Kunden: SESES**. Weitere Kunden kommen später, die Architektur muss das von Anfang an erlauben.

## Zielarchitektur (wie die Zeiterfassung „rofruzeit“)

| Baustein | Umsetzung |
| --- | --- |
| Oberfläche | HTML/JS auf GitHub Pages (Repository `fulfill`), im Browser am Büro-PC und am Scan-Laptop |
| Datenbank | Supabase, eigenes Projekt, Region EU (Frankfurt) |
| Server-Teil | Supabase Edge Functions: sprechen mit der Billbee-API, halten Zugangsdaten |
| Labeldruck | Zebra Browser Print am Scan-Laptop (Druck ohne Dialog) |

**Sicherheit:** Billbee-Zugangsdaten (API-Key, API-Benutzer, API-Passwort) stehen nie im Frontend – GitHub Pages ist öffentlich. Nur in Supabase-Secrets/Edge Functions.
**Datenschutz:** Endkundenadressen nur zum Label-Erzeugen verarbeiten, nicht dauerhaft speichern. Protokoll enthält Bestellnummer, Pakete, Gewichte, Sendungsnummern, Artikelmengen.

## Hardware

- Scan-Platz: vorhandener Windows-Laptop, Zebra DS2208 Handscanner (USB, Tastatur-Emulation, sendet Enter nach Scan), Zebra ZD220d Etikettendrucker (USB, Thermodirekt, 104 mm, 203 dpi), Etiketten 100 × 150 mm.
- Büro: vorhandener PC mit A4-Drucker für Lieferscheine.
- Es gibt **einen** Scan-Platz. Mehrere Mitarbeiter packen an ihren Tischen und holen sich dort ihr Label.

## Fachliche Entscheidungen (verbindlich)

**Welche Bestellungen**
- Als „Neu“ gelten nur Billbee-Bestellungen mit Status **Bestätigt** oder **Bezahlt**. Alle anderen Status ignorieren.
- Beim Scan immer den aktuellen Billbee-Status prüfen; storniert → rot, nicht versenden.

**Status in Billbee**
- Lieferschein gedruckt → Status **„Im Fulfillment“** (App speichert zusätzlich das Druckdatum).
- Label erzeugt bzw. DSV-Sendungsnummer eingetragen → **„Versendet“**.
- Ersatz, falls der Kunde keinen Statuswechsel will: Tag „LS gedruckt“ (noch offen).

**Lieferschein**
- Es wird der **Original-Lieferschein aus Billbee** (PDF im Layout des Kunden) unverändert gedruckt. Die App druckt **nichts** darauf – keine Hinweise, keine Vermerke (Notizen enthalten teils interne Anmerkungen).
- Der Barcode auf dem Lieferschein kommt aus der Billbee-Vorlage des Kunden (Bestellnummer).
- Druck in **getrennten Stapeln**, jeweils mit internem **Trennblatt** (Bestellnummern, Paketanzahl, Hinweise; wird nicht beigelegt), Reihenfolge: Normal · Mit Hinweis · Palette · Klären (Gewicht fehlt). Innerhalb des Stapels nach Hauptartikel sortiert.
- Keine Pickliste (Ware steht am Packtisch).

**Versanddienst**
- DHL oder UPS legt das System des Kunden fest. Die App übernimmt das, sie wählt nicht selbst. (Offen: steht die Wahl schon in der Bestellung, oder entscheidet eine Billbee-Regel beim Versand?)

**Pakete und Gewicht**
- Gewichte pflegt der Kunde in Billbee; Billbee berechnet das Bestellgewicht. Die App liest nur.
- Gewichtsgrenze je Paket (pro Kunde/Versanddienst einstellbar), SESES: **21 kg**. Pakete = ceil(Gewicht / Grenze), Gewicht gleichmäßig verteilt (33,6 kg → 2 × 16,8 kg).
- Gewicht fehlt → rot am Scan-Platz, Stapel „Klären“, Liste für den Kunden.

**Scan-Platz – Verhalten**
- Grün + Ton: Label(s) gedruckt („Paket 1 von 2“), Bestellung versendet.
- Gelb: Bestellung hat Notiz → Notiz groß anzeigen; Label erst nach erneutem Scan (Bestätigung, 60 s gültig).
- Orange: bereits versendet → erneuter Scan innerhalb 30 s erzeugt **ein weiteres Label** (Zusatzpaket).
- Blau: Palette – kein Label, Bestellung in „Spedition offen“.
- Rot: unbekannt, storniert, Gewicht fehlt, Fehler.
- Gleicher Code innerhalb 1,5 s = versehentlicher Doppelscan → ignorieren.
- Steuer-Barcodes (Code 128) am Tisch: `CMD-PALETTE` (zuerst PALETTE, dann Lieferschein scannen), `CMD-STORNO` (dann Lieferschein: letztes Label stornieren), `CMD-ABBRUCH`.

**Palette / Spedition**
- Kunde kennzeichnet Palette per Billbee-Tag „Palette“ oder „#PALETTE“ in der Notiz. Steht nur „Palette“ im Freitext → Warnung, keine automatische Entscheidung.
- Palette: kein Paketlabel; im Büro unter „Spedition offen“ DSV-Auftrag anlegen (manuell), Sendungsnummer in der App eintragen → Versendet.

**Büro-Ansicht**
- Listen: Neu · Im Fulfillment (mit Alter, „seit gestern“) · Spedition offen · Heute versendet. Notizen/Palette/Paketanzahl als Vermerke in der Liste.
- Nachdruck einzelner Lieferscheine, Übergabeliste je Versanddienst für den Fahrer.

**Protokoll / Abrechnung**
- Jede Aktion protokollieren: Zeit, Kunde, Bestellnummer, Art (Paket/Palette/Storno/DSV), Paketnr., Versanddienst, Sendungsnummer, Gewicht, Artikelmenge.
- Auswertung je Kunde und Zeitraum: Artikel (aktuelle Abrechnungsbasis), Bestellungen, Pakete (je Versanddienst), Paletten. Stornierte Labels zählen nicht. Export CSV (Excel, Semikolon, UTF-8 mit BOM).

**Mehrere Kunden (später)**
- Einstellungen je Kunde: Billbee-Zugang, Gewichtsgrenze, Palettenregel, Status-Wechsel ja/nein, Farbe/Name.
- Bestellnummern können zwischen Accounts kollidieren: Zuordnung über die von der App gedruckten Lieferscheine; bei Mehrdeutigkeit am Scan-Platz kurz nachfragen. (Offen: ob die Billbee-interne Bestell-ID accountübergreifend eindeutig ist.)

## Offene Fragen (an SESES/Billbee gestellt, Antwort steht aus)

1. API-Schlüssel für Dienstleister erlaubt, Kosten?
2. API-Aufruf: Label für bestehende Bestellung mit vorgegebenem Gewicht, Rückgabe als PDF/ZPL?
3. Greifen beim Label per API dieselben Versandregeln (DHL/UPS-Wahl) wie in der Oberfläche?
4. Mehrere Labels je Bestellung möglich, alle Sendungsnummern in Bestellung und Shop?
5. Status „Im Fulfillment“ per API setzbar?
6. Eigene Notizen und Kundenkommentar per API lesbar?
7. Lieferschein-PDF per API im Kundenlayout inkl. Barcode? Grenzen außer 1 Abruf je 5 Min. und Bestellung?
8. Billbee-interne Bestell-ID accountübergreifend eindeutig?
9. Testmöglichkeit ohne echte, kostenpflichtige Labels?

Billbee-API: Basis-URL `https://app.billbee.io/api/v1`, Header `X-Billbee-Api-Key` plus Basic Auth (Billbee-Benutzer + API-Passwort), max. 2 Anfragen/Sekunde je Endpunkt und Key/Benutzer. Konkrete Endpunkte vor der Umsetzung in der aktuellen API-Doku prüfen – nichts raten.

## Vorgehen

1. Demo in eine saubere Struktur überführen; Datenzugriff hinter einer Schnittstelle kapseln (Demo-Daten ↔ Supabase/Billbee austauschbar).
2. Supabase anbinden (Tabellen: Kunden/Einstellungen, Bestellstatus der App, Protokoll).
3. Billbee anbinden – erst lesend (Bestellungen, Notizen), dann Lieferschein-PDF und Status, zuletzt Labels (Test mit echter Bestellung + Storno).
4. Zebra Browser Print für den Labeldruck.
5. Pilot mit SESES, danach Auswertung/Export ausbauen.

Später (nicht jetzt): kleine Lagerverwaltung (Wareneingang per Scan, Bestand, Inventur), Bestandsabgleich mit Billbee und monday.
