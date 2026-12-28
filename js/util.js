/* RoFru Scan – allgemeine Helfer (Formatierung, Barcode). Keine Fachlogik, kein Datenzugriff. */
(function (RS) {
  'use strict';

  // ---------- Code 128 (Zeichensatz B) ----------
  const C128 = ["212222","222122","222221","121223","121322","131222","122213","122312","132212","221213","221312","231212","112232","122132","122231","113222","123122","123221","223211","221132","221231","213212","223112","312131","311222","321122","321221","312212","322112","322211","212123","212321","232121","111323","131123","131321","112313","132113","132311","211313","231113","231311","112133","112331","132131","113123","113321","133121","313121","211331","231131","213113","213311","213131","311123","311321","331121","312113","312311","332111","314111","221411","431111","111224","111422","121124","121421","141122","141221","112214","112412","122114","122411","142112","142211","241211","221114","413111","241112","134111","111242","121142","121241","114212","124112","124211","411212","421112","421211","212141","214121","412121","111143","111341","131141","114113","114311","411113","411311","113141","114131","311141","411131","211412","211214","211232","2331112"];

  function barcodeSVG(text, h) {
    h = h || 60;
    const codes = [104];
    for (const ch of String(text)) { let c = ch.charCodeAt(0) - 32; if (c < 0 || c > 94) c = 0; codes.push(c); }
    let sum = 104;
    for (let i = 1; i < codes.length; i++) sum += codes[i] * i;
    codes.push(sum % 103); codes.push(106);
    const widths = codes.map(c => C128[c]).join('');
    let x = 10, rects = '';
    for (let i = 0; i < widths.length; i++) {
      const w = +widths[i];
      if (i % 2 === 0) rects += `<rect x="${x}" y="0" width="${w}" height="${h}"/>`;
      x += w;
    }
    return `<svg viewBox="0 0 ${x + 10} ${h}" preserveAspectRatio="none" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="${x + 10}" height="${h}" fill="#fff"/><g fill="#000">${rects}</g></svg>`;
  }

  // ---------- Formatierung ----------
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const round1 = n => Math.round(n * 10) / 10;
  const fmtKg = n => (n == null ? '–' : round1(n).toFixed(1).replace('.', ',') + ' kg');
  const fmtDT = ts => new Date(ts).toLocaleString('de-DE', {day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit'});
  const fmtD = ts => new Date(ts).toLocaleDateString('de-DE');
  const dayStart = ts => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const nextDay = ts => { const d = new Date(ts); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + 1); return d.getTime(); };   // auch bei Zeitumstellung richtig
  const isToday = ts => !!ts && dayStart(ts) === dayStart(Date.now());
  const isoDay = ts => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

  function age(ts, now) {
    now = now || Date.now();
    const h = (now - ts) / 36e5;
    const days = Math.round((dayStart(now) - dayStart(ts)) / 864e5);
    if (days === 0) return h < 1 ? 'seit ' + Math.max(1, Math.round(h * 60)) + ' Min.' : 'seit ' + Math.round(h) + ' Std.';
    return days === 1 ? 'seit gestern' : 'seit ' + days + ' Tagen';
  }

  function rnd(n, chars) {
    chars = chars || '0123456789';
    let s = '';
    for (let i = 0; i < n; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s;
  }

  RS.util = {barcodeSVG, esc, round1, fmtKg, fmtDT, fmtD, dayStart, nextDay, isToday, isoDay, age, rnd};
})(globalThis.RS = globalThis.RS || {});
