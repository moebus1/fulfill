/* RoFru Scan – Ansichten (Büro, Scan-Platz, Protokoll, Einstellungen).
   Reine HTML-Erzeugung aus dem Zwischenstand der App (ctx). Kein Datenzugriff, keine Ereignisse. */
(function (RS) {
  'use strict';
  const {esc, fmtKg, fmtDT, fmtD, nextDay, isToday, isoDay, age} = RS.util;
  const L = RS.logic;

  const chips = (o, cust) => L.flags(o, cust).map(([c, t]) => `<span class="chip ${c}">${esc(t)}</span>`).join('');

  // Laufende Nummer je Liste; die lange Bestellnummer steht nur im Tooltip
  const nr = (o, i) => `<td class="nowrap lfd" title="Bestellnummer ${esc(o.no)} · Billbee-ID ${esc(o.id)}">${i + 1}</td>`;
  // Inhalt kompakt in einer Zeile, ohne Preise
  const inhalt = o => o.items.map(i => `<span class="nowrap" title="${esc(i.sku)}">${i.qty}× ${esc(i.name)}</span>`).join(' · ');
  function orderCells(o, cust, i) {
    const d = L.orderDate(o);
    return `${nr(o, i)}
      <td class="nowrap">${d ? fmtD(d) : '–'}</td>
      <td>${esc(o.rcpt.name)}</td>
      <td>${inhalt(o)}</td>
      <td class="nowrap">${fmtKg(o.weightKg)}</td>
      <td>${esc(o.carrier)}</td>
      <td>${o.note ? `<div class="note">${esc(o.note)}</div>` : ''}${chips(o, cust)}</td>`;
  }
  const HEAD = '<th>Nr.</th><th>Bestelldatum</th><th>Empfänger</th><th>Inhalt</th><th>Gewicht</th><th>Versand</th><th>Notiz / Vermerke</th>';

  // Büro: Listen, Lieferscheindruck, Übergabeliste
  function buero(ctx) {
    const cust = ctx.cust, mine = ctx.orders.filter(o => o.customerId === cust.id);
    const {ohne: neu, mit: neuHinweis} = L.splitNew(mine);
    const inArb = mine.filter(o => o.status === 'fulfillment' && !o.spedition);
    const sped = mine.filter(o => o.spedition && o.status !== 'versendet');
    const today = mine.filter(o => o.status === 'versendet' && (isToday(o.shippedAt) || isToday(o.dsvAt)));
    let pk = 0; const byCar = {};
    mine.forEach(o => L.activeShip(o).forEach(s => { if (isToday(s.at)) { pk++; byCar[s.carrier] = (byCar[s.carrier] || 0) + 1; } }));
    const pal = mine.filter(o => isToday(o.paletteAt)).length;
    const table = (list, extraHead, extraCell) => list.length
      ? `<table><thead><tr>${HEAD}${extraHead}</tr></thead><tbody>${list.map((o, i) => `<tr>${orderCells(o, cust, i)}${extraCell(o)}</tr>`).join('')}</tbody></table>`
      : '<div class="empty">Keine Bestellungen.</div>';
    // Neu-Listen: anhaken und gesammelt drucken; Kästchen im Tabellenkopf = alle markieren
    const isSel = o => ctx.selected.has(o.id);
    const pickTable = (key, list) => {
      if (!list.length) return '<div class="empty">Keine Bestellungen.</div>';
      const n = list.filter(isSel).length;
      return `<table data-list="${key}"><thead><tr><th class="pick"><label title="Alle markieren"><input type="checkbox" data-selall="${key}" ${n === list.length ? 'checked' : ''}> Alle</label></th>${HEAD}<th></th></tr></thead><tbody>${
        list.map((o, i) => `<tr class="${isSel(o) ? 'sel' : ''}"><td class="pick"><label><input type="checkbox" data-sel="${esc(o.id)}" aria-label="Bestellung ${esc(o.no)} auswählen" ${isSel(o) ? 'checked' : ''}></label></td>${orderCells(o, cust, i)}<td><button class="small" data-act="print-one" data-id="${esc(o.id)}">LS drucken</button></td></tr>`).join('')}</tbody></table>`;
    };
    const pickButton = (key, list) => {
      const n = list.filter(isSel).length;
      return `<button class="primary" data-act="print-selected" data-id="${key}" ${n ? '' : 'disabled'}>Ausgewählte drucken (<span data-count="${key}">${n}</span>)</button>`;
    };
    const stackHint = L.groupStacks(neu, () => cust).map(g => `${g.stack.title} (${g.orders.length})`).join(' · ');
    return `
    <div class="kpis">
      <div class="kpi"><b>${neu.length}</b><span>Neu</span></div>
      <div class="kpi"><b>${neuHinweis.length}</b><span>Neu mit Hinweis</span></div>
      <div class="kpi"><b>${inArb.length}</b><span>Im Fulfillment</span></div>
      <div class="kpi"><b>${sped.length}</b><span>Spedition offen</span></div>
      <div class="kpi"><b>${today.length}</b><span>Heute versendet (Bestellungen)</span></div>
      <div class="kpi"><b>${pk}</b><span>Pakete heute ${Object.keys(byCar).sort().map(c => `· ${esc(c)} ${byCar[c]}`).join(' ')}</span></div>
      <div class="kpi"><b>${pal}</b><span>Paletten heute</span></div>
    </div>
    <div class="bar">
      <button data-act="handover">Übergabeliste drucken</button>
      ${ctx.canAddDemo ? '<button data-act="demo-add">Demo: 3 neue Bestellungen erzeugen</button>' : ''}
    </div>
    <section class="sec sec-neu"><h2>Neu <span class="n">– noch kein Lieferschein gedruckt</span></h2>
    ${neu.length ? `<div class="bar"><button data-act="print-new">Alle drucken (${neu.length})</button>${pickButton('neu', neu)}</div>
    <div class="hint sec-hint">Druckreihenfolge: ${stackHint} – jeder Stapel mit internem Trennblatt.</div>` : ''}
    ${pickTable('neu', neu)}</section>
    <section class="sec sec-hin"><h2>Neu mit Hinweis <span class="n">– erst Hinweis lesen, dann drucken</span></h2>
    ${neuHinweis.length ? `<div class="bar">${pickButton('hinweis', neuHinweis)}</div>` : ''}
    ${pickTable('hinweis', neuHinweis)}</section>
    <section class="sec sec-ful"><h2>Im Fulfillment <span class="n">– Lieferschein gedruckt, noch nicht versendet</span></h2>
    ${table(inArb, '<th>Gedruckt</th><th></th>', o => `<td class="nowrap">${o.printedAt ? age(o.printedAt) : '–'}</td><td><button class="small" data-act="print-one" data-id="${esc(o.id)}">Nachdrucken</button></td>`)}</section>
    <section class="sec"><h2>Spedition offen <span class="n">– DSV-Auftrag anlegen, dann Sendungsnummer eintragen</span></h2>
    ${table(sped, '<th>DSV-Sendungsnummer</th>', o => `<td class="nowrap"><input type="text" id="dsv-${esc(o.id)}" placeholder="Sendungsnr." size="14"> <button class="small" data-act="dsv-done" data-id="${esc(o.id)}">Versendet</button></td>`)}</section>
    <section class="sec sec-ver"><h2>Heute versendet</h2>
    ${today.length ? `<table><thead><tr><th>Nr.</th><th>Empfänger</th><th>Inhalt</th><th>Versand</th><th>Sendungsnummern</th><th>Zeit</th></tr></thead><tbody>${
      today.map((o, i) => `<tr>${nr(o, i)}<td>${esc(o.rcpt.name)}</td><td>${inhalt(o)}</td>
        <td>${o.dsv ? 'Spedition (DSV)' : `${esc(o.carrier)} · ${L.activeShip(o).length} Paket(e)`}</td>
        <td>${o.dsv ? esc(o.dsv) : L.activeShip(o).map(s => esc(s.tracking)).join('<br>')}</td>
        <td class="nowrap">${fmtDT(o.dsvAt || o.shippedAt)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Heute noch nichts versendet.</div>'}</section>
    `;
  }

  // Scan-Platz: großes Farbfeld, Eingabe für den Scanner, letzte Scans, Labels
  function scan(ctx) {
    const st = ctx.scan, p = st.panel;
    const armed = st.armed ? `<div class="chip ${st.armed === 'PALETTE' ? 'blue' : 'orange'}" style="font-size:14px;margin-top:8px">Modus aktiv: ${st.armed}</div>` : '';
    const preview = ctx.device.printMode === 'preview';
    const labels = st.labels.filter(l => l.doc.kind === 'html');
    const pdfLabels = st.labels.filter(l => l.doc.kind === 'pdf');
    const waiting = p.cls === 'wait';
    const d = waiting && st.again ? '<b>Schon gescannt – Label kommt gleich.</b>' : p.d;
    return `
    ${st.alerts.map((a, i) => `<div class="loaderr row">${esc(a)} <button data-act="alert-ok" data-id="${i}">Verstanden</button></div>`).join('')}
    <div class="panel s-${p.cls}" role="status">${waiting ? '<div class="sand" aria-hidden="true">⏳</div>' : ''}<div class="t">${p.t}</div><div class="s">${p.s}</div>${d ? `<div class="d">${d}</div>` : ''}${st.queued ? `<div class="d">Danach: ${st.queued} weitere${st.queued > 1 ? '' : 'r'} Scan${st.queued > 1 ? 's' : ''}</div>` : ''}${waiting ? '<div class="run"></div>' : ''}</div>
    ${armed}
    <form id="scanform" autocomplete="off"><input id="scanin" type="text" placeholder="${st.busy ? 'Bitte warten …' : 'Lieferschein scannen …'}" autocomplete="off"></form>
    <div class="cols">
      <div><h2>Letzte Scans</h2>${st.recent.length ? `<ul class="recent">${st.recent.map(r => `<li class="${r.cls}"><b>${esc(r.code)}</b> · ${esc(r.text)} <span class="muted">${new Date(r.at).toLocaleTimeString('de-DE')}</span></li>`).join('')}</ul>` : '<div class="empty">Noch nichts gescannt.</div>'}</div>
      <div><h2>Labels ${preview ? '(Vorschau)' : ''}</h2>
        ${labels.length ? `<div class="labels">${labels.map(l => `<div class="lwrap">${l.doc.html}</div>`).join('')}</div>` : ''}
        ${pdfLabels.length ? `<ul class="recent">${pdfLabels.map((l, i) => `<li class="green"><b>Label ${i + 1}</b> · ${esc(l.tracking)}</li>`).join('')}</ul>` : ''}
        ${st.labels.length ? `<div class="bar"><button data-act="print-labels">Labels drucken</button>${pdfLabels.length ? ' <button data-act="open-labels">Als PDF öffnen</button>' : ''}</div>
          <div class="hint">Nochmal drucken: hier klicken, nicht neu scannen (erneuter Scan = Zusatzlabel).</div>` : '<div class="empty">Nach dem Scan erscheinen hier die Labels.</div>'}
      </div>
    </div>
    ${ctx.demo ? demoTools(ctx) : ''}`;
  }
  function demoTools(ctx) {
    return `<details class="demo-tools"><summary>Demo-Werkzeuge (ohne Scanner testen)</summary>
      <div class="row">
        <select id="demo-sel">${ctx.orders.map(o => { const c = ctx.custOf(o); return `<option value="${esc(o.id)}">${esc(o.no)} · ${esc(L.STATUS[o.status])} · ${esc(o.rcpt.name)}${L.flags(o, c).length ? ' · ' + L.flags(o, c).map(f => f[1]).join(', ') : ''}</option>`; }).join('')}</select>
        <button data-act="scan-demo">Scannen</button>
      </div>
      <div class="row">
        <button data-act="cmd" data-id="CMD-PALETTE">PALETTE scannen</button>
        <button data-act="cmd" data-id="CMD-STORNO">STORNO scannen</button>
        <button data-act="cmd" data-id="CMD-ABBRUCH">ABBRUCH scannen</button>
        <button data-act="print-cmds">Steuer-Barcodes drucken</button>
      </div>
      <div class="hint">Der Barcode auf dem Lieferschein enthält die Billbee-ID. Gleicher Code zweimal innerhalb von 1,5 Sekunden zählt als versehentlicher Doppelscan und wird ignoriert. Zum Bestätigen also kurz warten und erneut scannen.</div>
    </details>`;
  }

  // Protokoll und Auswertung je Kunde und Zeitraum
  const TYPE = {paket:'Paket', palette:'Palette', storno:'Storno', dsv:'DSV versendet'};
  function protokoll(ctx) {
    const r = ctx.range, log = ctx.log.filter(l => l.customerId === ctx.cust.id);
    const st = L.stats(log, r.from, r.to + 864e5);
    const rows = log.slice().reverse();
    return `
    <div class="row">Zeitraum <input type="date" id="r-from" value="${isoDay(r.from)}"> bis <input type="date" id="r-to" value="${isoDay(r.to)}">
      <button data-act="range">Anzeigen</button> <button data-act="export-csv">Export CSV (Excel)</button></div>
    <div class="kpis">
      <div class="kpi"><b>${st.art}</b><span>Artikel gepackt</span></div>
      <div class="kpi"><b>${st.orders}</b><span>Bestellungen</span></div>
      <div class="kpi"><b>${st.pk}</b><span>Pakete ${Object.keys(st.byCar).sort().map(c => `· ${esc(c)} ${st.byCar[c]}`).join(' ')}</span></div>
      <div class="kpi"><b>${st.pal}</b><span>Paletten</span></div>
    </div>
    <h2>Protokoll <span class="n">(${rows.length} Einträge)</span></h2>
    ${rows.length ? `<table><thead><tr><th>Zeit</th><th>Kunde</th><th>Bestellung</th><th>Art</th><th>Paket</th><th>Versand</th><th>Sendungsnummer</th><th>Gewicht</th><th>Artikel</th></tr></thead><tbody>${
      rows.slice(0, 400).map(l => `<tr><td class="nowrap">${fmtDT(l.at)}</td><td>${esc(l.customer)}</td><td>${esc(l.no)}</td><td>${esc(TYPE[l.type] || l.type)}</td><td>${esc(l.pkg)}</td><td>${esc(l.carrier)}</td><td>${esc(l.tracking)}</td><td class="nowrap">${fmtKg(l.weightKg)}</td><td>${l.items}</td></tr>`).join('')
    }</tbody></table>` : '<div class="empty">Im Zeitraum gibt es keine Einträge.</div>'}
    <div class="hint">Artikel und Bestellungen zählen jede Bestellung, die im Zeitraum ein Paket oder eine Palette bekommen hat. Stornierte Labels zählen nicht. Für die Abrechnung mit Menge je SKU: <a href="#auswertung">Auswertung</a>.</div>`;
  }
  function csvRows(log) {
    const rows = [['Zeitpunkt','Kunde','Bestellung','Billbee-ID','Art','Paket','Versand','Sendungsnummer','Gewicht kg','Artikel']];
    log.forEach(l => rows.push([new Date(l.at).toLocaleString('de-DE'), l.customer, l.no, l.orderId, TYPE[l.type] || l.type, l.pkg, l.carrier, l.tracking,
                                l.weightKg == null ? '' : String(l.weightKg).replace('.', ','), l.items]));
    return rows;
  }

  // Auswertung für die Abrechnung: versendete Bestellungen im Zeitraum, Pakete, Menge je SKU
  const fmtN = n => Number(n).toLocaleString('de-DE');
  const PRESETS = [['heute', 'Heute'], ['gestern', 'Gestern'], ['monat', 'Dieser Monat'], ['vormonat', 'Letzter Monat']];
  function auswertung(ctx) {
    const a = ctx.report, d = a.data && a.data.customerId === ctx.cust.id ? a.data : null;
    return `
    <div class="row">Versendet vom <input type="date" id="a-from" value="${isoDay(a.from)}"> bis <input type="date" id="a-to" value="${isoDay(a.to)}">
      <button class="primary" data-act="report">Auswertung erstellen</button></div>
    <div class="row">${PRESETS.map(([k, t]) => `<button class="small" data-act="report-preset" data-id="${k}">${t}</button>`).join('')}</div>
    ${a.error ? `<div class="loaderr">Auswertung nicht möglich – ${esc(a.error)}</div>` : ''}
    ${d ? ergebnis(ctx, d) : '<div class="empty">Zeitraum wählen und „Auswertung erstellen“ klicken.</div>'}`;
  }
  function ergebnis(ctx, d) {
    const only = ctx.report.onlyApp, r = L.report(d.orders, d.from, nextDay(d.to), ctx.cust, only);
    const ohneApp = r.list.filter(x => !x.viaApp).length, ohneNr = r.list.filter(x => !x.packages && !x.palette).length;
    const nos = list => list.slice(0, 20).map(esc).join(', ') + (list.length > 20 ? ' …' : '');
    const warn = [
      d.complete ? '' : 'Billbee hat nicht alle Bestellungen geliefert. Bitte die Auswertung noch einmal erstellen.',
      d.notFound.length ? `${d.notFound.length} über die App versendete Bestellung(en) in Billbee nicht gefunden, sie fehlen hier: ${nos(d.notFound)}` : '',
      r.undated.length ? `${r.undated.length} versendete Bestellung(en) ohne Versanddatum in Billbee, sie fehlen hier: ${nos(r.undated.map(o => o.no))}` : '',
      ohneNr ? `${ohneNr} Bestellung(en) ohne Sendungsnummer, dafür ist kein Paket gezählt (unten markiert).` : ''
    ].filter(Boolean);
    return `
    <h2>${esc(ctx.cust.name)} <span class="n">– versendet ${fmtD(d.from)}${d.from === d.to ? '' : ' bis ' + fmtD(d.to)}</span></h2>
    <div class="row"><label>Zählen: <select id="a-only"><option value="">Alle in Billbee versendeten Bestellungen</option><option value="1" ${only ? 'selected' : ''}>Nur über diese App versendete</option></select></label>
      <button data-act="report-csv">Export CSV (Excel)</button></div>
    <div class="kpis">
      <div class="kpi"><b>${fmtN(r.orders)}</b><span>Bestellungen${ohneApp ? ` · davon ${fmtN(ohneApp)} ohne App` : ''}</span></div>
      <div class="kpi"><b>${fmtN(r.packages)}</b><span>Pakete</span></div>
      <div class="kpi"><b>${fmtN(r.palettes)}</b><span>Paletten</span></div>
      <div class="kpi"><b>${fmtN(r.qty)}</b><span>Artikel gesamt</span></div>
    </div>
    ${warn.map(w => `<div class="warnbox">${w}</div>`).join('')}
    <h2>Artikel je SKU</h2>
    ${r.skus.length ? `<table class="num2"><thead><tr><th>SKU</th><th>Artikel</th><th>Bestellungen</th><th>Menge</th></tr></thead><tbody>${
      r.skus.map(s => `<tr><td class="nowrap">${esc(s.sku) || '–'}</td><td>${esc(s.name)}</td><td>${fmtN(s.orders)}</td><td><b>${fmtN(s.qty)}</b></td></tr>`).join('')
    }</tbody><tfoot><tr><td>Summe</td><td></td><td></td><td>${fmtN(r.qty)}</td></tr></tfoot></table>` : '<div class="empty">Im Zeitraum wurde nichts versendet.</div>'}
    ${r.list.length ? `<details class="rep-list"><summary>Einzelne Bestellungen anzeigen (${fmtN(r.orders)})</summary>
      <table><thead><tr><th>Versendet</th><th>Bestellnummer</th><th>Inhalt</th><th>Pakete</th><th>Vermerk</th></tr></thead><tbody>${
      r.list.map(x => `<tr><td class="nowrap">${fmtD(x.at)}</td><td>${esc(x.o.no)}</td><td>${inhalt(x.o)}</td><td>${x.palette ? 'Palette' : x.packages}</td>
        <td>${x.viaApp ? '' : '<span class="chip yellow">OHNE APP</span>'}${!x.packages && !x.palette ? '<span class="chip red">KEINE SENDUNGSNUMMER</span>' : ''}</td></tr>`).join('')
      }</tbody></table></details>` : ''}
    <div class="hint">Jede Bestellung zählt einmal, am Versandtag, mit allen Paketen. „Ohne App“ heißt: in Billbee versendet, aber nicht am Scan-Platz gescannt. In der App stornierte Labels zählen nicht.</div>`;
  }
  function reportCsvRows(cust, d, r, onlyApp) {
    const n = v => String(v).replace('.', ',');
    return [['Kunde', cust.name], ['Versendet von', fmtD(d.from)], ['Versendet bis', fmtD(d.to)],
      ['Gezählt', onlyApp ? 'Nur über die App versendete' : 'Alle in Billbee versendeten'],
      ['Bestellungen', r.orders], ['Pakete', r.packages], ['Paletten', r.palettes], ['Artikel gesamt', n(r.qty)], [],
      ['SKU', 'Artikel', 'Bestellungen', 'Menge'], ...r.skus.map(s => [s.sku, s.name, s.orders, n(s.qty)])];
  }

  // Eigenes Browser-Profil (--user-data-dir): Läuft schon ein normales Fenster, ignoriert der Browser
  // --kiosk-printing sonst. --use-system-default-printer: Standarddrucker statt zuletzt benutztem Drucker.
  const KIOSK = 'cmd /c start "" chrome --kiosk-printing --use-system-default-printer --no-first-run --user-data-dir="%LOCALAPPDATA%\\RoFruScan" "https://moebus1.github.io/fulfill/#scan"';

  // Einstellungen: je Kunde (später in Supabase) und je Gerät (bleibt im Browser)
  function einstellungen(ctx) {
    const c = ctx.cust, d = ctx.device;
    return `<div class="form">
      <h2 style="margin-top:0">Kunde ${esc(c.name)}</h2>
      <label>Name</label><input type="text" data-cust="name" value="${esc(c.name)}">
      <label>Gewichtsgrenze je Paket (kg)</label><input type="number" min="1" step="0.5" data-cust="limitKg" value="${c.limitKg}">
      <div class="hint">Billbee liefert das Bestellgewicht. Liegt es über der Grenze, erzeugt die App mehrere Labels mit gleichem Gewicht. Beispiel 21 kg: 33,6 kg → 2 Pakete à 16,8 kg.</div>
      <label>Palette: Billbee-Tag</label><input type="text" data-cust="paletteTag" value="${esc(c.paletteTag)}">
      <label>Palette: Kennzeichen in der Notiz</label><input type="text" data-cust="paletteMarker" value="${esc(c.paletteMarker)}">
      <div class="hint">Steht „Palette“ nur im Freitext, warnt die App, entscheidet aber nicht selbst.</div>
      <h2>Dieses Gerät</h2>
      <label>Labeldruck am Scan-Platz</label>
      <select data-dev="printMode">
        <option value="dialog" ${d.printMode === 'dialog' ? 'selected' : ''}>Nach jedem Scan automatisch drucken</option>
        <option value="preview" ${d.printMode === 'preview' ? 'selected' : ''}>Nicht automatisch drucken (nur anzeigen)</option>
      </select>
      <div class="bar"><button data-act="test-label">Testlabel drucken</button></div>
      <div class="hint">Richtig eingerichtet ist es, wenn das Testlabel <b>ohne Druckfenster</b> aus dem Zebra kommt. Erscheint ein Druckfenster, wurde der Browser nicht über diese Verknüpfung gestartet:</div>
      <ol class="hint">
        <li>In Windows den Zebra als Standarddrucker festlegen und „Windows verwaltet Standarddrucker“ ausschalten.</li>
        <li>Rechtsklick auf den Desktop → Neu → Verknüpfung. Diese Zeile einfügen und „RoFru Scan“ nennen:
          <textarea id="kiosk-cmd" readonly rows="4" style="width:100%;margin:6px 0">${esc(KIOSK)}</textarea>
          <button class="small" data-act="copy-kiosk">Zeile kopieren</button> (Für Edge <code>chrome</code> durch <code>msedge</code> ersetzen.)</li>
        <li>Am Scan-Platz die App immer über diese Verknüpfung öffnen. Beim ersten Mal neu anmelden.</li>
      </ol>
      <h2>Steuer-Barcodes</h2>
      <div class="hint">A4-Blatt mit PALETTE, STORNO und ABBRUCH für den Scan-Platz. In einem normal gestarteten Browser drucken (nicht über die Kiosk-Verknüpfung, sonst landet es auf dem Zebra).</div>
      <div class="bar"><button data-act="print-cmds">Steuer-Barcodes drucken</button></div>
      <h2>Verbindung</h2>
      <div class="muted">App-Version ${esc(((document.querySelector('script[src*="app.js"]') || {}).src || '').split('v=')[1] || '–')}</div>
      <div>Datenquelle: <b>${esc(ctx.source)}</b></div>
      ${ctx.user ? `<div style="margin-top:6px">Angemeldet als <b>${esc(ctx.user)}</b></div><div class="bar"><button data-act="logout">Abmelden</button></div>` : ''}
      ${ctx.canCheckShops ? `<h2>Shops prüfen</h2>
      <div class="hint">Zählt die Billbee-Bestellungen je Shop und Status und zeigt, welche davon in die App kommen. Ändert nichts.</div>
      <div class="bar"><button data-act="check-shops">Shops prüfen</button></div>
      <div id="shops-out"></div>` : ''}
      ${ctx.canDiagnose ? `<h2>Billbee prüfen</h2>
      <div class="hint">Zeigt Status-IDs und Versanddienste des Billbee-Accounts und – mit Billbee-ID – Versanddienst, Produkt und Gewicht einer Bestellung. Ändert nichts.</div>
      <div class="row"><input type="text" id="diag-id" placeholder="Billbee-ID (optional)" size="18"> <button data-act="diagnose">Prüfen</button></div>
      <pre id="diag-out" style="white-space:pre-wrap;font-size:12px;max-height:360px;overflow:auto;background:#f6f7f5;padding:8px;border-radius:6px;display:none"></pre>` : ''}
      ${ctx.canReset ? `<div class="bar" style="margin-top:18px"><button data-act="reset">Demo zurücksetzen</button></div>
      <div class="hint">Demo-Version: Alle Daten sind erfunden und liegen nur in diesem Browser. Es besteht keine Verbindung zu Billbee, Labels sind ungültige Muster.</div>` : ''}
      ${ctx.demo && !ctx.canReset ? '<div class="hint">Bestellungen sind noch erfunden (Demo), bis Billbee angebunden ist. Labels sind ungültige Muster.</div>' : ''}
    </div>`;
  }

  // Ergebnis der Shop-Prüfung: je Shop und Status die Anzahl und ob die App sie übernimmt
  function shops(r, seit) {
    const IN_APP = {ja: '<span class="chip green">Ja</span>', heute: '<span class="chip green">Nur heute versendete</span>', nein: '<span class="chip red">Nein</span>'};
    const rows = r.zeilen || [];
    return `<div class="hint">Bestellungen ab ${fmtD(seit)}. Fehlt ein Shop ganz, liefert Billbee von ihm keine Bestellungen an die App.</div>
      ${r.vollstaendig === false ? '<div class="loaderr">Sehr viele Bestellungen – es wurde nur ein Teil gezählt.</div>' : ''}
      ${rows.length ? `<table><thead><tr><th>Shop</th><th>Status in Billbee</th><th>Anzahl</th><th>In der App</th></tr></thead><tbody>${
        rows.map(z => `<tr><td>${esc(z.shop)}</td><td>${esc(z.status)}</td><td>${z.anzahl}</td><td>${IN_APP[z.inApp] || IN_APP.nein}</td></tr>`).join('')
      }</tbody></table>` : '<div class="empty">Keine Bestellungen gefunden.</div>'}`;
  }

  // Anmeldung (nur mit Supabase)
  function login(ctx) {
    const l = ctx.login || {};
    return `<form id="loginform" class="form" autocomplete="on" style="max-width:420px;margin:40px auto">
      <h2 style="margin-top:0">Anmelden</h2>
      <label for="login-email">E-Mail</label><input id="login-email" type="email" autocomplete="username" value="${esc(l.email || '')}" style="width:100%">
      <label for="login-pw">Passwort</label><input id="login-pw" type="password" autocomplete="current-password" style="width:100%">
      ${l.error ? `<div class="chip red" style="font-size:14px;margin-top:12px">${esc(l.error)}</div>` : ''}
      <div class="bar" style="margin-top:18px"><button class="primary" type="submit" ${l.busy ? 'disabled' : ''}>${l.busy ? 'Bitte warten …' : 'Anmelden'}</button></div>
    </form>`;
  }

  RS.views = {buero, scan, protokoll, auswertung, einstellungen, shops, login, csvRows, reportCsvRows};
})(globalThis.RS = globalThis.RS || {});
