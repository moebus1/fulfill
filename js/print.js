/* RoFru Scan – Drucken: interne Blätter (Trennblatt, Übergabeliste, Steuer-Barcodes) und Ausgabe.
   Lieferscheine und Labels selbst kommen als Dokument aus dem Datenzugriff und werden unverändert gedruckt. */
(function (RS) {
  'use strict';
  const {esc, fmtDT, fmtD, fmtKg, barcodeSVG} = RS.util;
  const L = RS.logic;

  // Druck über den Browser; ohne Druckfenster, wenn er mit --kiosk-printing gestartet wurde.
  function printHTML(html, kind) {
    document.getElementById('print-area').innerHTML = html;
    const et = String((RS.config && RS.config.etikettMm) || '103x199').toLowerCase().split('x').map(n => parseFloat(String(n).replace(',', '.')));
    document.getElementById('page-style').textContent = kind === 'label' ? `@page{size:${et[0] || 103}mm ${et[1] || 199}mm;margin:0}` : '@page{size:A4;margin:10mm}';
    setTimeout(() => window.print(), 30);
  }
  function docHTML(doc) {
    if (doc.kind === 'html') return doc.html;
    throw new Error('Dieses Dokument ist ein PDF und kann nicht als HTML gedruckt werden.');
  }
  // Fokus zurück ins Scan-Feld: bleibt er im Druckrahmen, geht der nächste Scan verloren
  function focusScan() {
    const i = document.getElementById('scanin'), a = document.activeElement;
    if (i && (!a || a === document.body || a.tagName === 'IFRAME')) i.focus();
  }
  // PDF (z. B. Original-Lieferscheine und Labels aus Billbee) über einen unsichtbaren Rahmen drucken
  function printPdf(bytes) {
    const url = URL.createObjectURL(new Blob([bytes], {type: 'application/pdf'}));
    // Die letzten Rahmen stehen lassen: ein schneller nächster Scan darf einen laufenden Druck nicht abbrechen
    [...document.querySelectorAll('iframe.pdf-frame')].slice(0, -2).forEach(x => { URL.revokeObjectURL(x.src); x.remove(); });
    const f = document.createElement('iframe');
    f.className = 'pdf-frame';
    f.tabIndex = -1;
    f.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0';
    f.onload = () => setTimeout(() => {
      try { f.contentWindow.print(); }
      catch (e) { console.error(e); window.open(url, '_blank'); }   // Browser druckt PDFs im Rahmen nicht → neuer Tab
      focusScan();
    }, 300);
    f.src = url;
    document.body.appendChild(f);
  }
  // PDF-Dokumente zu einem PDF: Labels aufs Etikett eingepasst, sonst unverändert hintereinander
  async function pdfOf(docs, kind) {
    if (kind === 'label') {
      const m = String((RS.config && RS.config.etikettMm) || '103x199').match(/^(\d+(?:[.,]\d+)?)\s*x\s*(\d+(?:[.,]\d+)?)$/i);
      const size = m ? {wMm: parseFloat(m[1].replace(',', '.')), hMm: parseFloat(m[2].replace(',', '.'))} : {};
      return RS.pdf.fitLabels(docs, size);
    }
    return RS.pdf.build(docs);
  }
  // Dokumente drucken: HTML-Muster (Demo) oder PDFs (Billbee), nicht gemischt
  async function printDocs(docs, kind) {
    if (!docs.length) return;
    if (docs.every(d => d.kind === 'html')) return printHTML(docs.map(docHTML).join(''), kind);
    printPdf(await pdfOf(docs, kind));
  }
  // PDF in einem neuen Tab anzeigen (zum Drucken von Hand mit Druckerwahl); w = vorab geöffnetes Fenster
  async function openDocs(docs, kind, w) {
    try {
      if (docs.every(d => d.kind === 'html')) { if (w) w.close(); return printDocs(docs, kind); }
      const url = URL.createObjectURL(new Blob([await pdfOf(docs, kind)], {type: 'application/pdf'}));
      if (w) w.location.href = url; else window.open(url, '_blank');
    } catch (e) { if (w) w.close(); throw e; }
  }

  // Testlabel über genau denselben Weg wie ein echtes Label
  async function testLabel() {
    const {PDFDocument, StandardFonts} = globalThis.PDFLib, MM = 72 / 25.4;
    const doc = await PDFDocument.create(), page = doc.addPage([103 * MM, 199 * MM]);
    const font = await doc.embedFont(StandardFonts.HelveticaBold);
    page.drawRectangle({x: 5 * MM, y: 5 * MM, width: 93 * MM, height: 189 * MM, borderWidth: 1.5});
    [['TESTDRUCK', 30], ['RoFru Scan', 18], [new Date().toLocaleString('de-DE'), 14], ['Kein Versandlabel', 14]]
      .forEach(([t, size], i) => page.drawText(t, {x: 12 * MM, y: (165 - i * 14) * MM, size, font}));
    return printDocs([{kind: 'pdf', base64: await doc.saveAsBase64()}], 'label');
  }

  // Internes Trennblatt vor jedem Stapel – wird nicht beigelegt
  function separatorHTML(st, list, custOf) {
    const rows = list.map(o => {
      const c = custOf(o), n = L.pkgCount(o.weightKg, c.limitKg);
      return `<tr><td><b>${esc(o.no)}</b></td><td>${esc(o.rcpt.name)}, ${esc(o.rcpt.city)}</td><td>${st.key === 'palette' ? 'Palette' : (n ? n + ' Paket(e)' : '–')}</td><td>${esc(o.note)}</td></tr>`;
    }).join('');
    const names = [...new Set(list.map(o => custOf(o).name))].join(', ');
    return `<div class="ls-page sep">
      <div class="sep-int">INTERN – TRENNBLATT – NICHT BEILEGEN</div>
      <div class="sep-title">STAPEL: ${esc(st.title)}</div>
      <div class="sep-sub">${list.length} Lieferschein(e) · ${esc(names)} · gedruckt ${fmtDT(Date.now())}</div>
      <p style="font-size:13pt">${esc(st.text)}</p>
      <table class="ls-table"><thead><tr><th>Bestellung</th><th>Empfänger</th><th>Pakete</th><th>Hinweis</th></tr></thead><tbody>${rows}</tbody></table>
    </div>`;
  }

  // Übergabeliste für den Fahrer, je Versanddienst
  function handoverHTML(ships, customerName) {
    const by = {};
    ships.forEach(x => (by[x.s.carrier] = by[x.s.carrier] || []).push(x));
    let html = `<div class="sheet"><h1>Übergabeliste ${fmtD(Date.now())} – ${esc(customerName)}</h1>`;
    if (!ships.length) html += '<p>Heute wurden noch keine Pakete erzeugt.</p>';
    Object.keys(by).sort().forEach(c => {
      html += `<h2>${esc(c)}: ${by[c].length} Pakete</h2><table class="ls-table"><thead><tr><th>Bestellung</th><th>Paket</th><th>Sendungsnummer</th><th>Gewicht</th></tr></thead><tbody>` +
        by[c].map(x => `<tr><td>${esc(x.o.no)}</td><td>${x.s.pkg}</td><td>${esc(x.s.tracking)}</td><td>${fmtKg(x.s.weightKg)}</td></tr>`).join('') +
        `</tbody></table><p style="margin-top:12mm">Übergeben an Fahrer (Name, Unterschrift): ______________________________</p>`;
    });
    return html + '</div>';
  }

  const COMMANDS = [
    ['CMD-PALETTE', 'PALETTE', 'Zuerst diesen Barcode, dann den Lieferschein scannen: Bestellung geht auf Palette, kein Label.'],
    ['CMD-STORNO', 'STORNO', 'Zuerst diesen Barcode, dann den Lieferschein scannen: das zuletzt erzeugte Label wird storniert.'],
    ['CMD-ABBRUCH', 'ABBRUCH', 'Setzt den Scan-Platz zurück.']
  ];
  function commandsHTML() {
    return `<div class="sheet"><h1>Steuer-Barcodes Scan-Platz</h1>${COMMANDS.map(([code, t, d]) =>
      `<div class="cmd"><b>${t}</b>${barcodeSVG(code, 60)}<div>${esc(code)}</div><div style="margin-top:2mm;font-size:10pt">${d}</div></div>`).join('')}</div>`;
  }

  RS.print = {testLabel, focusScan, printHTML, printPdf, printDocs, openDocs, docHTML, separatorHTML, handoverHTML, commandsHTML};
})(globalThis.RS = globalThis.RS || {});
