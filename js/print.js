/* RoFru Scan – Drucken: interne Blätter (Trennblatt, Übergabeliste, Steuer-Barcodes) und Ausgabe.
   Lieferscheine und Labels selbst kommen als Dokument aus dem Datenzugriff und werden unverändert gedruckt. */
(function (RS) {
  'use strict';
  const {esc, fmtDT, fmtD, fmtKg, barcodeSVG} = RS.util;
  const L = RS.logic;

  // Druck über den Browser-Dialog. Später: Labels über Zebra Browser Print ohne Dialog.
  function printHTML(html, kind) {
    document.getElementById('print-area').innerHTML = html;
    document.getElementById('page-style').textContent = kind === 'label' ? '@page{size:100mm 150mm;margin:0}' : '@page{size:A4;margin:10mm}';
    setTimeout(() => window.print(), 30);
  }
  function docHTML(doc) {
    if (doc.kind === 'html') return doc.html;
    throw new Error('PDF-Druck ist noch nicht eingebaut (kommt mit der Billbee-Anbindung).');
  }
  const printDocs = (docs, kind) => printHTML(docs.map(docHTML).join(''), kind);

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

  RS.print = {printHTML, printDocs, docHTML, separatorHTML, handoverHTML, commandsHTML};
})(globalThis.RS = globalThis.RS || {});
