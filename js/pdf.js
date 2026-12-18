/* RoFru Scan – PDFs zusammenstellen (Lieferscheine und Labels aus Billbee).
   Die Original-PDFs werden unverändert übernommen; die App fügt nur eigene, interne Trennblätter
   als zusätzliche Seiten davor ein. Benutzt pdf-lib (js/vendor, MIT). */
(function (RS) {
  'use strict';
  const L = RS.logic;

  const lib = () => {
    const P = globalThis.PDFLib;
    if (!P) throw new Error('PDF-Bibliothek konnte nicht geladen werden.');
    return P;
  };
  const b64ToBytes = b64 => {
    const bin = atob(String(b64).replace(/^data:[^,]*,/, '').replace(/\s/g, ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };

  // Standardschrift kennt nur WinAnsi: alles andere ersetzen, damit der Druck nie abbricht
  const WIN_ANSI_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
  const safe = s => String(s == null ? '' : s).replace(/[\r\n\t]+/g, ' ')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, c => (WIN_ANSI_EXTRA.includes(c) ? c : '?'));

  function wrap(text, font, size, maxWidth) {
    const words = safe(text).split(' '), lines = [];
    let line = '';
    for (const w of words) {
      const t = line ? line + ' ' + w : w;
      if (font.widthOfTextAtSize(t, size) <= maxWidth || !line) line = t;
      else { lines.push(line); line = w; }
    }
    if (line) lines.push(line);
    return lines;
  }

  // Internes Trennblatt (A4) wie in print.js, aber als PDF-Seite(n)
  async function addSeparator(doc, stack, orders, custOf, when) {
    const {StandardFonts, rgb} = lib();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const W = 595.28, H = 841.89, M = 42;
    let page = doc.addPage([W, H]), y = H - M;
    const text = (s, x, size, f) => page.drawText(safe(s), {x, y, size, font: f || font, color: rgb(0, 0, 0)});

    page.drawRectangle({x: M, y: y - 22, width: 330, height: 26, borderWidth: 1.5, borderColor: rgb(0, 0, 0)});
    y -= 14; text('INTERN – TRENNBLATT – NICHT BEILEGEN', M + 8, 12, bold);
    y -= 60;
    page.drawRectangle({x: M, y: y - 14, width: W - 2 * M, height: 56, color: rgb(0, 0, 0)});
    page.drawText(safe('STAPEL: ' + stack.title), {x: M + 14, y, size: 30, font: bold, color: rgb(1, 1, 1)});
    y -= 44;
    const names = [...new Set(orders.map(o => custOf(o).name))].join(', ');
    text(`${orders.length} Lieferschein(e) · ${names} · gedruckt ${new Date(when).toLocaleString('de-DE')}`, M, 12);
    y -= 22; text(stack.text, M, 13);
    y -= 30;
    const cols = [M, M + 85, M + 290, M + 355], size = 10;
    const head = () => { ['Bestellung', 'Empfänger', 'Pakete', 'Hinweis'].forEach((h, i) => text(h, cols[i], size, bold)); y -= 16; };
    head();
    for (const o of orders) {
      const c = custOf(o), n = L.pkgCount(o.weightKg, c.limitKg);
      const noteLines = wrap(o.note || '', font, size, W - M - cols[3]);
      const need = 14 * Math.max(1, noteLines.length) + 4;
      if (y - need < M) { page = doc.addPage([W, H]); y = H - M; head(); }
      text(o.no, cols[0], size, bold);
      text(`${o.rcpt.name}, ${o.rcpt.city}`.slice(0, 42), cols[1], size);
      text(stack.key === 'palette' ? 'Palette' : (n ? n + ' Paket(e)' : '–'), cols[2], size);
      noteLines.forEach((l, i) => page.drawText(l, {x: cols[3], y: y - i * 14, size, font, color: rgb(0, 0, 0)}));
      y -= need;
    }
  }

  async function appendPdf(doc, base64) {
    const {PDFDocument} = lib();
    const src = await PDFDocument.load(b64ToBytes(base64));
    const pages = await doc.copyPages(src, src.getPageIndices());
    pages.forEach(p => doc.addPage(p));
  }

  /* parts: [{sep: {stack, orders, custOf}} | {kind: 'pdf', base64}] → Uint8Array */
  async function build(parts, when) {
    const {PDFDocument} = lib();
    const doc = await PDFDocument.create();
    for (const p of parts) {
      if (p.sep) await addSeparator(doc, p.sep.stack, p.sep.orders, p.sep.custOf, when || Date.now());
      else if (p.kind === 'pdf') await appendPdf(doc, p.base64);
      else throw new Error('Unbekanntes Dokument im PDF-Druck');
    }
    return doc.save();
  }

  RS.pdf = {build, b64ToBytes, safe};
})(globalThis.RS = globalThis.RS || {});
