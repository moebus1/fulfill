# RoFru Scan – Projektkontext für Claude Code

Fulfillment-App der Rodacher Fruchtsäfte GmbH (Ansprechpartner: Gabriel Möbus). Wir versenden für Kunden, die jeweils einen eigenen Billbee-Account haben. Die App ersetzt den bisherigen Ablauf (Lieferschein und Label gleichzeitig in Billbee drucken) durch: Lieferscheine zentral drucken → packen → Lieferschein scannen → Label kommt.

GitHub-Repository: **`fulfill`** (veröffentlicht über GitHub Pages unter `<konto>.github.io/fulfill/`). Der Name der App in der Oberfläche bleibt „RoFru Scan“.

Sprache der Oberfläche und aller Texte: **Deutsch**. Nutzer sind Lagermitarbeiter: große Schrift, klare Farben, wenig Text.

## Stand

- Die App ist eine **Demo-Version**: erfundene Daten (Kunde SESES), Speicherung nur im localStorage, keine Verbindung zu Billbee, Labels sind Muster. Sie zeigt den gewünschten Ablauf und dient als Vorlage.
- Aufbau (ohne Build-Schritt, klassische `<script>`-Dateien, läuft auch per Doppelklick auf `index.html`):

| Datei | Inhalt |
| --- | --- |
| `index.html`, `css/app.css` | Seitengerüst, Gestaltung |
| `js/util.js` | Formatierung, Code-128-Barcode |
| `js/logic.js` | Fachlogik als reine Funktionen (Pakete, Palette, Stapel, Auswertung, CSV) |
| `js/data/schnittstelle.js` | **Datenschnittstelle** und Datenmodell – einzige Verbindung der Oberfläche zu Daten |
| `js/data/demo.js` | Demo-Umsetzung der Schnittstelle (localStorage, Muster-Lieferschein/-Label) |
| `js/data/supabase.js` | Supabase-Umsetzung der Schnittstelle; Bestelldaten aus einer Bestellquelle |
| `js/data/billbee-demo.js` | Demo-Bestellquelle (erfundene Bestellungen) |
| `js/data/billbee-quelle.js` | Bestellquelle Billbee: ruft die Edge Function `billbee` auf (`bestellquelle: 'billbee'` in `js/config.js`) |
| `js/pdf.js` | Original-PDFs aus Billbee mit internen Trennblättern zu einem Druckauftrag zusammenfügen (pdf-lib) |
| `supabase/functions/billbee/` | Edge Function: `index.ts` (Aktionen liste, scan, lieferschein, status, label, shops, auswertung, diagnose), `billbee.js` (Billbee-API, Umrechnung, Bremse/429) |
| `.github/workflows/` | Tests bei jedem PR; Edge Function automatisch bereitstellen bei Änderung auf `main` |
| `js/config.js` | Supabase-URL und Publishable Key (öffentlich); leer = reine Demo |
| `js/vendor/` | supabase-js 2.120.0, pdf-lib 1.17.1 (fest eingebunden, MIT-Lizenz) |
| `supabase/migrations/` | Tabellen, Rechte (RLS), erster Kunde – im SQL Editor ausführen |
| `js/print.js` | Trennblatt, Übergabeliste, Steuer-Barcodes, Druckausgabe |
| `js/scan.js` | Scan-Platz-Ablauf (Farben, Bestätigungen, Steuer-Barcodes) |
| `js/views.js`, `js/app.js` | Ansichten; Start, Ereignisse, Wahl des Datenzugriffs |
| `tests/` | `npm test` (Node, ohne Abhängigkeiten) |

- **Bei jeder Änderung an JS/CSS die Version in `index.html` erhöhen** (`?v=…` an allen eigenen Dateien, gleich für alle; Test `tests/version.test.js`). Sonst laden Browser alte Dateien aus dem Zwischenspeicher. Die Version steht in Einstellungen → Verbindung.

- Mit ausgefüllter `js/config.js` nutzt die App Supabase (Anmeldung per E-Mail/Passwort, Benutzer legt nur der Admin an). Bestelldaten kommen dann aus der Bestellquelle (`bestellquelle: 'billbee'` seit 18.12.2026, `'demo'` für erfundene Bestellungen); in Supabase liegen nur App-Daten ohne Endkundenadressen. Einstellungen je Kunde liegen in der Tabelle `kunden`, Druckmodus und gewählter Kunde je Gerät bleiben im Browser.
- Start mit **einem Kunden: SESES**. Weitere Kunden kommen später, die Architektur muss das von Anfang an erlauben.

## Zielarchitektur (wie die Zeiterfassung „rofruzeit“)

| Baustein | Umsetzung |
| --- | --- |
| Oberfläche | HTML/JS auf GitHub Pages (Repository `fulfill`), im Browser am Büro-PC und am Scan-Laptop |
| Datenbank | Supabase, eigenes Projekt, Region EU (Frankfurt) |
| Server-Teil | Supabase Edge Functions: sprechen mit der Billbee-API, halten Zugangsdaten |
| Labeldruck | PDF über den Windows-Druckertreiber (ZDesigner) auf den Zebra; ohne Dialog per Browser-Verknüpfung mit `--kiosk-printing`, Zebra als Standarddrucker |

**Sicherheit:** Billbee-Zugangsdaten (API-Key, API-Benutzer, API-Passwort) stehen nie im Frontend – GitHub Pages ist öffentlich. Nur in Supabase-Secrets/Edge Functions.
**Datenschutz:** Endkundenadressen nur zum Label-Erzeugen verarbeiten, nicht dauerhaft speichern. Protokoll enthält Bestellnummer, Pakete, Gewichte, Sendungsnummern, Artikelmengen.

## Hardware

- Scan-Platz: vorhandener Windows-Laptop, Zebra DS2208 Handscanner (USB, Tastatur-Emulation, sendet Enter nach Scan), Zebra ZD220d Etikettendrucker (USB, Thermodirekt, 104 mm, 203 dpi), Etiketten **103 × 199 mm** (Stand 21.12.2026).
- Büro: vorhandener PC mit A4-Drucker für Lieferscheine.
- Es gibt **einen** Scan-Platz. Mehrere Mitarbeiter packen an ihren Tischen und holen sich dort ihr Label.

## Fachliche Entscheidungen (verbindlich)

**Welche Bestellungen**
- Als „Neu“ gelten nur Billbee-Bestellungen mit Status **Bestätigt** oder **Bezahlt**, aus **allen Shops** des Accounts. Alle anderen Status ignorieren (Entscheidung Gabriel, 28.12.2026, bis auf Widerruf; vom 18. bis 28.12.2026 nur Bestätigt).
- Stichtag: nur Bestellungen ab **15.12.2026** (Bestelldatum; `bestellungenAb` in `js/config.js`). Ältere zeigt die App nicht, am Scan-Platz rot „Alte Bestellung“ (Entscheidung Gabriel, 18.12.2026).
- Beim Scan immer den aktuellen Billbee-Status prüfen; storniert → rot, nicht versenden.

**Status in Billbee**
- Lieferschein gedruckt → Status **„Im Fulfillment“** (App speichert zusätzlich das Druckdatum).
- Label erzeugt bzw. DSV-Sendungsnummer eingetragen → **„Versendet“**.

**Lieferschein**
- Es wird der **Original-Lieferschein aus Billbee** (PDF im Layout des Kunden) unverändert gedruckt. Die App druckt **nichts** darauf – keine Hinweise, keine Vermerke (Notizen enthalten teils interne Anmerkungen).
- Der Barcode auf dem Lieferschein kommt aus der Billbee-Vorlage des Kunden und enthält die **Billbee-ID** (nicht die Bestellnummer).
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
- Orange: bereits versendet → erneuter Scan innerhalb 30 s erzeugt **ein weiteres Label** (Zusatzpaket) mit demselben Gewicht wie das erste Label, nicht geteilt (Entscheidung Gabriel, 01.01.2027).
- Blau: Palette – kein Label, Bestellung in „Spedition offen“.
- Rot: unbekannt, storniert, Gewicht fehlt, Fehler.
- Gleicher Code innerhalb 1,5 s = versehentlicher Doppelscan → ignorieren.
- Dunkelgrau mit Sanduhr „Bitte warten“ sofort nach dem Scan. Derselbe Lieferschein wird ignoriert, solange er in Arbeit ist; andere kommen in die Warteschlange (28.12.2026).
- Tempo: Das Label wird gedruckt, sobald es da ist; Protokoll und Status „Versendet“ laufen danach im Hintergrund (Wiederholung bei Fehler, sonst roter Hinweis). Am Scan-Platz keine Bestellliste laden. „Letzte Scans“ zeigt die Dauer vom Scan bis zum Druck.
- Sind nach einem Abbruch schon Labels da, erzeugt ein erneuter Scan nur die fehlenden bzw. holt den Status nach.
- Start am Scan-Platz über die Verknüpfung aus Einstellungen → Dieses Gerät (eigenes Browser-Profil, sonst ignoriert ein schon laufender Browser `--kiosk-printing`).
- Steuer-Barcodes (Code 128) am Tisch: `CMD-PALETTE` (zuerst PALETTE, dann Lieferschein scannen), `CMD-STORNO` (dann Lieferschein: letztes Label stornieren), `CMD-ABBRUCH`.

**Palette / Spedition**
- Kunde kennzeichnet Palette per Billbee-Tag „Palette“ oder „#PALETTE“ in der Notiz. Steht nur „Palette“ im Freitext → Warnung, keine automatische Entscheidung.
- Palette: kein Paketlabel; im Büro unter „Spedition offen“ DSV-Auftrag anlegen (manuell), Sendungsnummer in der App eintragen → Versendet.

**Büro-Ansicht**
- Listen: Neu · Neu mit Hinweis · Im Fulfillment (mit Alter, „seit gestern“) · Spedition offen · Heute versendet. Notizen/Palette/Paketanzahl als Vermerke in der Liste.
- **„Neu mit Hinweis“** (Entscheidung Gabriel, 23.12.2026): neue Bestellungen mit Notiz stehen nur dort, nicht in „Neu“. „Alle drucken“ druckt nur „Neu“. In beiden Listen Bestellungen anhaken (Kopf = alle markieren) und gesammelt drucken. Palette per Tag und fehlendes Gewicht ohne Notiz bleiben in „Neu“ und kommen in ihre eigenen Stapel.
- Listen farbig hinterlegt (Neu rosa, Neu mit Hinweis gelb, Im Fulfillment blau, Heute versendet grün), laufende Nummer je Liste statt der langen Bestellnummer (die steht im Tooltip). Spalten: Bestelldatum, Empfänger, Inhalt kompakt ohne Preise, Gewicht, Versand, Notiz. Listen aktualisieren sich alle 2 Minuten aus Billbee.
- Nachdruck einzelner Lieferscheine, Übergabeliste je Versanddienst für den Fahrer.

**Protokoll / Abrechnung**
- Jede Aktion protokollieren: Zeit, Kunde, Bestellnummer, Art (Paket/Palette/Storno/DSV), Paketnr., Versanddienst, Sendungsnummer, Gewicht, Artikelmenge.
- Auswertung je Kunde und Zeitraum: Artikel (aktuelle Abrechnungsbasis), Bestellungen, Pakete (je Versanddienst), Paletten. Stornierte Labels zählen nicht. Export CSV (Excel, Semikolon, UTF-8 mit BOM).

- **Auswertung für die Abrechnung (28.12.2026):** eigener Reiter „Auswertung“, Zeitraum tagesgenau, Bestellungen, Pakete, Paletten und Menge je SKU, CSV. Das Protokoll enthält keine SKUs und kennt nur Scans der App; die Auswertung holt deshalb alle seit Zeitraumbeginn geänderten Bestellungen frisch aus Billbee (ohne Adressen, nichts wird gespeichert) und ergänzt App-Daten. Zählung nach Versandtag (Zeitpunkt der App, sonst `ShippedAt` aus Billbee), jede Bestellung einmal mit allen Paketen. Umschaltbar: alle in Billbee versendeten / nur über die App versendete.

**Mehrere Kunden (später)**
- Einstellungen je Kunde: Billbee-Zugang, Gewichtsgrenze, Palettenregel, Status-Wechsel ja/nein, Farbe/Name.
- Der Barcode enthält die Billbee-ID. Sie ist laut Billbee über alle Accounts und Instanzen eindeutig (22.12.2026) – keine Kollisionen zwischen Kunden.

## Antworten von SESES (Stand 11.12.2026)

Angaben von SESES, nicht von Billbee bestätigt – Endpunkte vor der Umsetzung in der aktuellen Billbee-API-Doku prüfen.

| Thema | Antwort SESES |
| --- | --- |
| API-Zugang | API-Benutzer und API-Passwort vorhanden. **Zugangsdaten nie ins Repository, in Doku oder Code** – nur in Supabase-Secrets. Tests gemeinsam mit SESES (Ansprechpartner dort: Robin), damit nichts kaputtgeht. |
| Barcode auf dem Lieferschein | In der Billbee-Vorlage eingebaut. Inhalt: **Billbee-ID** (interne Bestell-ID), nicht die Bestellnummer. Scan → Bestellung per Billbee-ID abrufen; Bestellnummer zusätzlich speichern und anzeigen. |
| DHL vs. UPS | Aktuell per Billbee-Regeln. Per API greifen die Regeln laut SESES **nicht** – Anbieter und Produkt werden im Aufruf mitgegeben. Noch zu klären, wo die App die Wahl ausliest (siehe unten). |
| Status | „Im Fulfillment“ und „Versendet“ grundsätzlich ok. SESES prüft, welche E-Mails an welchem Status hängen. |
| Neue Bestellungen | Nur „Bestätigt“ oder „Bezahlt“ – bestätigt. |
| Label | `POST /api/v1/shipment/shipwithlabel` mit Bestell-ID, Versandanbieter, Versandprodukt, Gewicht in Gramm; `ChangeStateToSend` setzt „Versendet“; Rückgabe Label als PDF (base64). ZPL: klärt SESES mit Billbee. |
| Mehrere Pakete | Ja – jeder Aufruf hängt eine weitere Sendungsnummer an die Bestellung. Bestellungen meist manuell angelegt, Shop-Rückmeldung meist nicht nötig. |
| Status „Im Fulfillment“ | `PUT /api/v1/orders/{id}/orderstate`, Status-ID 16. |
| Notizen | In der Bestellung enthalten: `SellerComment` (eigene Notiz) bzw. `Comments`. |
| Lieferschein | `POST /api/v1/orders/CreateDeliveryNote/{id}?includePdf=true`, nutzt die SESES-Vorlage inkl. Barcode. |
| Limits | ca. 2 Aufrufe/Sekunde; genaue Grenzen klärt SESES mit Billbee. |
| Billbee-ID eindeutig | Vermutlich ja, Bestätigung durch Billbee steht aus. Bestellnummer zusätzlich speichern. |

Billbee-API allgemein: Basis-URL `https://app.billbee.io/api/v1`, Header `X-Billbee-Api-Key` (Entwickler-Schlüssel der Anwendung) plus Basic Auth (Billbee-Benutzer + API-Passwort).

## Geklärt mit SESES (Stand 11.12.2026, Antworten von Gabriel)

- Versanddienst und -produkt legen Billbee-Regeln fest. Laut Billbee-API (Swagger) enthält die Bestellung `ShippingProviderId`, `ShippingProviderProductId` und `ShippingProfileId`; `shipwithlabel` nimmt `ProviderId` und `ProductId`. **An einer echten SESES-Bestellung prüfen**, ob die Regeln diese Felder schon beim Import setzen – dann übernimmt die App sie einfach.
- Artikelgewichte sind gepflegt bzw. werden noch gepflegt.
- Labels laufen über das Versandkonto des Kunden.
- Palettenkennzeichen „#PALETTE“ / Tag „Palette“ ist ok. Alternative am Packtisch: Lieferschein nicht scannen, Bestellung später im Büro manuell auf „Versendet“.
- Label-Kosten entstehen erst, wenn der Versanddienst das Paket scannt. Test mit echten Labels ist also unkritisch (trotzdem gemeinsam mit Robin, Storno danach).
- AVV wird aufgesetzt; betrifft nicht die Funktion der App.

## Geklärt mit SESES/Billbee (Stand 18.12.2026)

- **Entwickler-API-Schlüssel liegt vor.** Secrets der Edge Function: `BILLBEE_API_KEY`, `BILLBEE_USER`, `BILLBEE_API_PASSWORD` (für weitere Kunden später zusätzlich `BILLBEE_<KUNDE>_USER` / `BILLBEE_<KUNDE>_API_PASSWORD`, `<KUNDE>` = `kunden.billbee_secret`).
- **Kein Label-Storno nötig:** Nur was DHL/UPS tatsächlich scannen, wird berechnet; ungenutzte Labels landen im Müll. `CMD-STORNO` storniert nur in der App (Protokoll, Abrechnung), nicht in Billbee.
- **Keine Test-Labels nötig:** Echte Labels für Tests sind kostenlos, solange sie nicht gescannt werden.
- **Statuswechsel passt** („Im Fulfillment“, „Versendet“); die dabei ausgelösten Kunden-Mails sind gewollt. Tag „LS gedruckt“ wird nicht gebraucht.
- **Labelformate (21.12.2026):** DHL-PDF aus Billbee 105 × 203 mm (weißer Rand) → passt 1:1; UPS-PDF 6 × 4 Zoll quer (152 × 102 mm) → wird gedreht, 1:1 oben aufs Etikett. Die App passt jedes Label-PDF auf das Etikett ein (`etikettMm` in `js/config.js`, `RS.pdf.fitLabels`; zu große werden verkleinert, bis 3 % Übermaß nur Rand beschnitten). Windows-Treiber: Papier 103 × 199 mm.
- **Labelformat PDF.** Druck über den Druckertreiber auf dem Zebra. **Billbee liefert nur PDF, kein ZPL** (Gabriel 21.12.2026, vom Billbee-Support bestätigt 22.12.2026) – Zebra Browser Print entfällt; Druck ohne Dialog per `--kiosk-printing`.
- **API-Limits:** max. 2 Aufrufe/Sekunde **und 120 pro Minute** je Endpunkt, gezählt nach IP, Client und Endpunkt (Billbee-Support, 22.12.2026; die Bremse der Edge Function hält 550 ms Abstand je Endpunkt, also höchstens ~109/min); darüber Fehler 429 → kurz warten, wiederholen. Lieferschein: 1 Abruf je 5 Minuten und Bestellung. Einzelne Bestellung abrufen: 6 je Minute und Bestellung. Kein Tageslimit bekannt.
- **Billbee-IDs sind größer als 2^53** (z. B. 20000000122079427): nie als JS-Zahl führen. Die Edge Function parst Billbee-Antworten verlustfrei (`parseJsonSafe`, Zahlen ab 16 Stellen → Text) und schreibt IDs exakt in den Body (`bigId`). Vor Lieferschein, Status und Label prüft sie, dass die ID zur Bestellnummer passt (Sicherheitsstopp, 23.12.2026).
- **Bestell-ID:** Immer Kunde (Account) + Billbee-ID zusammen speichern (so umgesetzt). Die Billbee-ID ist laut Billbee-Support über alle Accounts und Instanzen eindeutig (22.12.2026).

## Noch offen

- **Mehrpaket-Labels:** SESES erzeugt bei schweren Bestellungen heute schon automatisch Mehrpaket-Labels (Billbee/Versanddienst). Die App teilt selbst nach Gewichtsgrenze auf. **Vor dem ersten Label-Test abstimmen**, damit keine Labels doppelt entstehen.
- Versanddienst/-produkt: an einer echten SESES-Bestellung prüfen, ob `ShippingProviderId` / `ShippingProviderProductId` gesetzt sind (Aktion `diagnose` der Edge Function).

## Vorgehen

1. Demo in eine saubere Struktur überführen; Datenzugriff hinter einer Schnittstelle kapseln (Demo-Daten ↔ Supabase/Billbee austauschbar).
2. Supabase anbinden (Tabellen: Kunden/Einstellungen, Bestellstatus der App, Protokoll).
3. Billbee anbinden – erst lesend (Bestellungen, Notizen), dann Lieferschein-PDF und Status, zuletzt Labels. Schreibende Tests nur gemeinsam mit SESES (Robin); Label-Test mit echter Bestellung + Storno.
4. Labeldruck am Scan-Laptop: Zebra-Treiber, Standarddrucker, Browser mit `--kiosk-printing` (statt Zebra Browser Print, da nur PDF).
5. Pilot mit SESES, danach Auswertung/Export ausbauen.

Später (nicht jetzt): kleine Lagerverwaltung (Wareneingang per Scan, Bestand, Inventur), Bestandsabgleich mit Billbee und monday.
