/* RoFru Scan – Start, Anmeldung, Zwischenstand, Ereignisse.
   Hier wird festgelegt, welcher Datenzugriff benutzt wird (js/config.js):
   ohne Supabase-Angaben die reine Demo, sonst Supabase mit Anmeldung. */
(function (RS) {
  'use strict';
  const $ = s => document.querySelector(s);
  const {dayStart, nextDay} = RS.util;
  const L = RS.logic;

  // ---------- Datenzugriff wählen ----------
  const cfg = RS.config || {};
  // Projekt-URL ohne angehängten Pfad (z. B. „/rest/v1/“ aus dem Dashboard kopiert)
  const supabaseUrl = String(cfg.supabaseUrl || '').trim().replace(/\/(rest|auth)\/v1\/?$/, '').replace(/\/+$/, '');
  const useSupabase = !!(supabaseUrl && cfg.supabaseKey);
  // Stichtag: nur Bestellungen ab diesem Tag (Ortszeit), z. B. '2026-12-15'
  const minDate = /^\d{4}-\d{2}-\d{2}$/.test(String(cfg.bestellungenAb || '')) ? new Date(cfg.bestellungenAb + 'T00:00:00').getTime() : null;
  let client = null, ds = null, station = null, user = null;

  function createQuelle() {
    if (cfg.bestellquelle === 'demo' || !cfg.bestellquelle) return RS.data.createDemoQuelle(window.localStorage);
    if (cfg.bestellquelle === 'billbee') return RS.data.createBillbeeQuelle({client});
    throw new Error('Bestellquelle „' + cfg.bestellquelle + '“ ist noch nicht eingebaut.');
  }
  function createDataSource() {
    if (!useSupabase) return RS.data.check(RS.data.createDemoDataSource(window.localStorage));
    return RS.data.check(RS.data.createSupabaseDataSource({client, quelle: createQuelle()}));
  }

  // ---------- Geräte-Einstellungen (nur dieser Browser) ----------
  const DEV_KEY = 'rofruscan_geraet';
  const device = Object.assign({printMode: useSupabase ? 'dialog' : 'preview', customerId: null},   // echt: Labels sofort drucken
    (() => { try { return JSON.parse(localStorage.getItem(DEV_KEY)) || {}; } catch (e) { return {}; } })());
  const saveDevice = () => { try { localStorage.setItem(DEV_KEY, JSON.stringify(device)); } catch (e) {} };

  // ---------- Zwischenstand ----------
  const ctx = {demo: false, canAddDemo: false, canReset: false, source: '', user: null, login: null, device, customers: [], orders: [], log: [], selected: new Set(), cust: null, range: null, scan: null,
               custOf: o => customerOf(o.customerId)};
  function customerOf(id) { return L.withDefaults(ctx.customers.find(c => c.id === id) || {id, name: id}); }

  function defaultRange() { const d = new Date(); return {from: new Date(d.getFullYear(), d.getMonth(), 1).getTime(), to: dayStart(Date.now())}; }
  ctx.range = defaultRange();
  ctx.report = Object.assign(defaultRange(), {data: null, onlyApp: false, error: ''});

  async function refresh() {
    if (!ds) return;
    // Der Scan-Platz braucht keine Listen (die langsame Bestellliste aus Billbee würde nur bremsen)
    const nurKunden = view() === 'scan' && !ctx.demo;
    // Einzeln laden: schlägt z. B. die Bestellliste fehl, bleiben Einstellungen und Protokoll erreichbar
    const [cu, or, lg] = await Promise.allSettled(nurKunden ? [ds.getCustomers()]
      : [ds.getCustomers(), ds.listOrders(), ds.listLog(ctx.range.from, ctx.range.to + 864e5)]);
    const errs = [[cu, 'Kunden'], [or, 'Bestellungen'], [lg, 'Protokoll']].filter(([r]) => r && r.status === 'rejected')
      .map(([r, what]) => what + ': ' + ((r.reason && r.reason.message) || r.reason));
    ctx.loadError = errs.length ? errs.join(' · ') : '';
    if (cu.status === 'rejected') throw cu.reason;
    const customers = cu.value;
    ctx.customers = customers;
    if (!nurKunden) { ctx.orders = or.status === 'fulfilled' ? or.value.filter(o => L.inScope(o, minDate)) : []; ctx.log = lg.status === 'fulfilled' ? lg.value : []; }
    // Auswahl bleibt beim Aktualisieren erhalten; was nicht mehr „Neu“ ist, fällt heraus
    if (or && or.status === 'fulfilled') {
      const open = new Set(ctx.orders.filter(L.isNew).map(o => o.id));
      ctx.selected.forEach(id => { if (!open.has(id)) ctx.selected.delete(id); });
    }
    if (!customers.some(c => c.id === device.customerId)) { device.customerId = customers.length ? customers[0].id : null; saveDevice(); }
    ctx.cust = customerOf(device.customerId);
  }
  async function refreshAndRender() {
    try { await refresh(); } catch (e) { console.error(e); ctx.loadError = (e && e.message) || String(e); }
    render();
  }
  function showError(e) { console.error(e); alert('Fehler: ' + (e && e.message || e)); }

  // ---------- Ton am Scan-Platz ----------
  let audio = null;
  function beep(kind) {
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      const seq = {ok:[[880,.12],[1320,.14]], warn:[[520,.25]], info:[[660,.09],[660,.09]], err:[[220,.15],[220,.15],[220,.15]]}[kind] || [];
      let t = audio.currentTime;
      seq.forEach(([f, d]) => {
        const o = audio.createOscillator(), g = audio.createGain();
        o.frequency.value = f; o.type = 'square'; g.gain.value = .08;
        o.connect(g); g.connect(audio.destination); o.start(t); o.stop(t + d); t += d + .06;
      });
    } catch (e) {}
  }

  // ---------- Start mit Datenzugriff und Scan-Platz ----------
  function startWith(dataSource) {
    ds = dataSource;
    Object.assign(ctx, {demo: !!ds.demo, canAddDemo: typeof ds.addDemoOrders === 'function',
                        canReset: typeof ds.reset === 'function', canDiagnose: typeof ds.diagnose === 'function', canCheckShops: typeof ds.checkShops === 'function',
                        source: ds.label || ''});
    station = RS.scan.createScanStation({
      ds, beep, minDate,
      customerOf,
      // Sofort zeichnen, nicht erst nach dem Neuladen; nur die Demo zeigt am Scan-Platz auch Bestellungen
      onChange: () => { if (view() === 'scan') render(); if (ctx.demo && !station.state.busy) refreshAndRender(); },
      printLabels: docs => { if (device.printMode === 'dialog' && docs.length) RS.print.printDocs(docs, 'label').catch(e => { console.error(e); station.alert('Label wurde nicht gedruckt: ' + (e && e.message || e) + ' – unten „Labels drucken“ klicken.'); }); }
    });
    ctx.scan = station.state;
  }
  function stop() { ds = null; station = null; ctx.scan = null; ctx.customers = []; ctx.orders = []; ctx.log = []; ctx.cust = null; ctx.report.data = null; ctx.selected.clear(); }

  // ---------- Anmeldung (nur mit Supabase) ----------
  async function boot() {
    if (!useSupabase) { startWith(createDataSource()); return refreshAndRender(); }
    if (!window.supabase || !window.supabase.createClient) {
      $('#app').innerHTML = '<div class="empty">Supabase-Bibliothek konnte nicht geladen werden.</div>'; return;
    }
    client = window.supabase.createClient(supabaseUrl, String(cfg.supabaseKey).trim());
    client.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') { user = null; ctx.user = null; stop(); render(); }
      else if (session) { user = session.user; ctx.user = user.email; }
    });
    const {data} = await client.auth.getSession();
    if (data && data.session) { user = data.session.user; ctx.user = user.email; startWith(createDataSource()); }
    refreshAndRender(); warmUp();
  }
  async function login(email, password) {
    ctx.login = {email, error: '', busy: true}; render();
    const {data, error} = await client.auth.signInWithPassword({email, password});
    if (error) { ctx.login = {email, error: 'Anmeldung fehlgeschlagen. E-Mail und Passwort prüfen.', busy: false}; return render(); }
    user = data.user; ctx.user = user.email; ctx.login = null;
    startWith(createDataSource());
    refreshAndRender(); warmUp();
  }

  // ---------- Anzeige ----------
  const view = () => (location.hash || '#buero').slice(1);
  function render() {
    const v = view();
    document.querySelectorAll('nav a').forEach(a => a.classList.toggle('on', a.dataset.v === v));
    $('.demo').style.display = ctx.demo ? '' : 'none';
    if (!ds) { $('#cust').innerHTML = ''; $('#app').innerHTML = RS.views.login(ctx); const e = $('#login-email'); if (e && !e.value) e.focus(); return; }
    const c = ctx.cust;
    $('#cust').innerHTML = c ? (ctx.customers.length > 1
      ? `Kunde: <select id="cust-sel">${ctx.customers.map(x => `<option value="${RS.util.esc(x.id)}" ${x.id === c.id ? 'selected' : ''}>${RS.util.esc(x.name)}</option>`).join('')}</select>`
      : 'Kunde: ' + RS.util.esc(c.name)) + ' · Grenze ' + String(c.limitKg).replace('.', ',') + ' kg' : '';
    if (!c) { $('#app').innerHTML = ctx.loadError ? `<div class="loaderr">Fehler beim Laden – ${RS.util.esc(ctx.loadError)}</div>` : '<div class="empty">Kein Kunde angelegt.</div>'; return; }
    const app = $('#app');
    const keepFocus = v === 'scan';
    // Was der Scanner gerade tippt, darf beim Neuzeichnen nicht verloren gehen
    const typed = keepFocus && $('#scanin') ? $('#scanin').value : '';
    // Ladefehler als roter Hinweis statt Meldungsfenster (das der Browser unterdrücken kann)
    app.innerHTML = (ctx.loadError ? `<div class="loaderr">Fehler beim Laden – ${RS.util.esc(ctx.loadError)}</div>` : '')
                  + (v === 'scan' ? RS.views.scan(ctx) : v === 'protokoll' ? RS.views.protokoll(ctx) : v === 'auswertung' ? RS.views.auswertung(ctx)
                  : v === 'einstellungen' ? RS.views.einstellungen(ctx) : RS.views.buero(ctx));
    if (v === 'buero') syncSelection();
    if (keepFocus) { const i = $('#scanin'); if (i) { i.value = typed; i.focus(); } }
  }

  // ---------- Aktionen im Büro ----------
  // Neue Bestellungen des gewählten Kunden: 'neu' (ohne Notiz) oder 'hinweis' (mit Notiz)
  function newOrders(key) {
    const s = L.splitNew(ctx.orders.filter(o => o.customerId === ctx.cust.id));
    return key === 'hinweis' ? s.mit : s.ohne;
  }
  // Häkchen, Zeilenfarbe und Zähler anpassen, ohne die Seite neu zu zeichnen
  function syncSelection() {
    document.querySelectorAll('table[data-list]').forEach(t => {
      const boxes = [...t.querySelectorAll('[data-sel]')], n = boxes.filter(b => ctx.selected.has(b.dataset.sel)).length;
      boxes.forEach(b => { b.checked = ctx.selected.has(b.dataset.sel); b.closest('tr').classList.toggle('sel', b.checked); });
      const all = t.querySelector('[data-selall]');
      all.checked = n === boxes.length; all.indeterminate = n > 0 && n < boxes.length;
      const count = document.querySelector(`[data-count="${t.dataset.list}"]`);
      count.textContent = n; count.closest('button').disabled = !n;
    });
  }
  // Lieferscheine in Stapeln mit internem Trennblatt; Demo als HTML-Muster, Billbee als Original-PDF
  // Eine fehlerhafte Bestellung hält den Stapel nicht auf: sie wird übersprungen, bleibt „Neu“ und wird am Ende gemeldet.
  async function printDeliveryNotes(list, withStacks) {
    if (!list.length || document.getElementById('busy')) return;   // läuft schon ein Druck, nicht doppelt starten
    busy(`Lieferscheine werden geholt … (0 von ${list.length})`);
    const notes = new Map(), failed = [];
    let done = 0;
    try {
      for (const o of list) {
        try { notes.set(o, await ds.getDeliveryNote(o)); }
        catch (e) { failed.push({o, msg: (e && e.message) || String(e)}); }
        busy(`Lieferscheine werden geholt … (${++done} von ${list.length})`);
      }
      const ok = list.filter(o => notes.has(o));
      if (ok.length) {
        const groups = withStacks ? L.groupStacks(ok, ctx.custOf) : [{stack: null, orders: L.sortForPrint(ok)}];
        const parts = [];
        for (const g of groups) {
          if (g.stack) parts.push({sep: {stack: g.stack, orders: g.orders, custOf: ctx.custOf}});
          g.orders.forEach(o => parts.push(notes.get(o)));
        }
        if (parts.every(p => p.sep || p.kind === 'html')) {
          RS.print.printHTML(parts.map(p => p.sep ? RS.print.separatorHTML(p.sep.stack, p.sep.orders, p.sep.custOf) : p.html).join(''), 'a4');
        } else {
          RS.print.printPdf(await RS.pdf.build(parts));
        }
        await ds.markPrinted(ok);
      }
    } finally { busy(''); }
    if (failed.length) {
      await refreshAndRender();   // Gedrucktes verschwindet aus „Neu“, Fehlgeschlagenes bleibt markiert
      throw new Error(`${failed.length} von ${list.length} Lieferscheinen nicht gedruckt (bleiben bei „Neu“):\n`
        + failed.map(f => `• ${f.o.no || f.o.id} (Billbee-ID ${f.o.id}): ${f.msg}`).join('\n'));
    }
  }
  // Hinweis „bitte warten“ während langsamer Billbee-Abrufe
  function busy(text) {
    let el = document.getElementById('busy');
    if (!text) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement('div'); el.id = 'busy'; el.className = 'busy'; document.body.appendChild(el); }
    el.textContent = text;
  }
  function printHandover() {
    const ships = [];
    ctx.orders.filter(o => o.customerId === ctx.cust.id)
      .forEach(o => L.activeShip(o).forEach(s => { if (RS.util.isToday(s.at)) ships.push({o, s}); }));
    RS.print.printHTML(RS.print.handoverHTML(ships, ctx.cust.name), 'a4');
  }
  async function setDsv(id) {
    const inp = document.getElementById('dsv-' + id), val = inp ? inp.value.trim() : '';
    if (!val) { if (inp) { inp.focus(); inp.style.borderColor = 'var(--red)'; } return; }
    const cur = ctx.orders.find(x => x.id === id && x.customerId === ctx.cust.id);
    if (!cur) return;
    const o = await ds.setDsv(cur, val), c = customerOf(o.customerId);
    await ds.addLog({at: Date.now(), customerId: o.customerId, customer: c.name, orderId: o.id, no: o.no, type: 'dsv',
                     pkg: '', carrier: 'Spedition', tracking: val, weightKg: o.weightKg, items: L.qtySum(o)});
  }
  async function exportCSV() {
    const r = ctx.range;
    const log = (await ds.listLog(r.from, r.to + 864e5)).filter(l => l.customerId === ctx.cust.id);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([L.csv(RS.views.csvRows(log))], {type: 'text/csv;charset=utf-8'}));
    a.download = `rofru-scan-protokoll_${ctx.cust.id}_${RS.util.isoDay(r.from)}_${RS.util.isoDay(r.to)}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
  }

  // ---------- Auswertung (Abrechnung) ----------
  function presetRange(key) {
    const n = new Date(), day = (y, m, d) => new Date(y, m, d).getTime(), y = n.getFullYear(), m = n.getMonth(), d = n.getDate();
    return {heute: {from: day(y, m, d), to: day(y, m, d)}, gestern: {from: day(y, m, d - 1), to: day(y, m, d - 1)},
            monat: {from: day(y, m, 1), to: day(y, m, d)}, vormonat: {from: day(y, m - 1, 1), to: day(y, m, 0)}}[key];
  }
  async function createReport(range) {
    if (document.getElementById('busy')) return;   // Druck oder andere Auswertung läuft
    const a = ctx.report, customerId = ctx.cust.id;
    Object.assign(a, range, {data: null, error: ''});
    if (!(a.from <= a.to)) { a.error = 'Das Bis-Datum liegt vor dem Von-Datum.'; return render(); }
    render();
    busy('Bestellungen werden aus Billbee geholt …');
    try {
      const r = await ds.listShipped(customerId, a.from, nextDay(a.to),
        (p, n) => busy(`Bestellungen werden aus Billbee geholt …${n > 1 ? ` (Seite ${p} von ${n})` : ''}`));
      a.data = Object.assign({customerId, from: range.from, to: range.to}, r);
    } catch (e) { console.error(e); a.error = (e && e.message) || String(e); }
    finally { busy(''); }
    render();
  }
  function exportReport() {
    const d = ctx.report.data, only = ctx.report.onlyApp;
    if (!d) return;
    const r = L.report(d.orders, d.from, nextDay(d.to), ctx.cust, only);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([L.csv(RS.views.reportCsvRows(ctx.cust, d, r, only))], {type: 'text/csv;charset=utf-8'}));
    a.download = `rofru-auswertung_${ctx.cust.id}_${RS.util.isoDay(d.from)}_${RS.util.isoDay(d.to)}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
  }

  // ---------- Ereignisse ----------
  async function onAction(b) {
    const id = b.dataset.id;
    switch (b.dataset.act) {
      case 'print-new': await printDeliveryNotes(newOrders('neu'), true); break;
      case 'print-selected': await printDeliveryNotes(newOrders(id).filter(o => ctx.selected.has(o.id)), true); break;
      case 'print-one': { const o = ctx.orders.find(x => x.id === id && x.customerId === ctx.cust.id); if (o) await printDeliveryNotes([o], false); break; }
      case 'handover': printHandover(); return;
      case 'demo-add': await ds.addDemoOrders(3); break;
      case 'dsv-done': await setDsv(id); break;
      case 'scan-demo': return station.simulate($('#demo-sel').value);
      case 'cmd': return station.simulate(id);
      case 'print-labels': if (station.state.labels.length) await RS.print.printDocs(station.state.labels.map(l => l.doc), 'label'); return;
      case 'open-labels': {
        // Fenster sofort (noch im Klick) öffnen, sonst blockiert der Browser es als Popup
        const w = window.open('', '_blank');
        if (station.state.labels.length) await RS.print.openDocs(station.state.labels.map(l => l.doc), 'label', w);
        return;
      }
      case 'alert-ok': station.state.alerts.splice(Number(id), 1); render(); return;
      case 'test-label': await RS.print.testLabel(); return;
      case 'copy-kiosk': {
        const t = $('#kiosk-cmd'); t.select();
        try { await navigator.clipboard.writeText(t.value); } catch (e) { document.execCommand('copy'); }
        b.textContent = 'Kopiert'; return;
      }
      case 'print-cmds': RS.print.printHTML(RS.print.commandsHTML(), 'a4'); return;
      case 'range': {
        const f = $('#r-from').value, t = $('#r-to').value;
        if (f && t) ctx.range = {from: new Date(f + 'T00:00').getTime(), to: new Date(t + 'T00:00').getTime()};
        break;
      }
      case 'export-csv': await exportCSV(); return;
      case 'report': {
        const f = $('#a-from').value, t = $('#a-to').value;
        if (f && t) await createReport({from: new Date(f + 'T00:00').getTime(), to: new Date(t + 'T00:00').getTime()});
        return;
      }
      case 'report-preset': await createReport(presetRange(id)); return;
      case 'report-csv': exportReport(); return;
      case 'reset':
        if (!ds.reset || !confirm('Alle Demo-Daten und das Protokoll zurücksetzen?')) return;
        await ds.reset(); station.reset(); break;
      case 'logout': await client.auth.signOut(); return;
      case 'check-shops': {
        const out = $('#shops-out'), seit = minDate || Date.now() - 14 * 864e5;
        b.disabled = true; out.innerHTML = '<div class="hint">Bitte warten …</div>';
        try { out.innerHTML = RS.views.shops(await ds.checkShops(ctx.cust.id, seit), seit); }
        catch (e) { out.innerHTML = `<div class="loaderr">Fehler: ${RS.util.esc(e && e.message || e)}</div>`; }
        b.disabled = false;
        return;
      }
      case 'diagnose': {
        const out = $('#diag-out');
        out.style.display = ''; out.textContent = 'Bitte warten …';
        try { out.textContent = JSON.stringify(await ds.diagnose(ctx.cust.id, $('#diag-id').value.trim() || null), null, 2); }
        catch (e) { out.textContent = 'Fehler: ' + (e && e.message || e); }
        return;
      }
      default: return;
    }
    await refreshAndRender();
  }

  window.addEventListener('hashchange', () => {
    // Scan-Platz und Einstellungen sofort zeigen; Listen erst, wenn sie frisch sind (nichts Veraltetes drucken)
    if (ds && ctx.cust) {
      if (view() === 'scan' || view() === 'einstellungen') render();
      else {
        document.querySelectorAll('nav a').forEach(a => a.classList.toggle('on', a.dataset.v === view()));
        $('#app').innerHTML = '<div class="empty">Wird geladen …</div>';
      }
    }
    refreshAndRender(); warmUp();
  });
  document.addEventListener('submit', e => {
    if (e.target.id === 'loginform') {
      e.preventDefault();
      login($('#login-email').value.trim(), $('#login-pw').value).catch(showError);
      return;
    }
    if (e.target.id !== 'scanform' || !station) return;
    e.preventDefault();
    const v = $('#scanin').value; $('#scanin').value = '';
    station.handleScan(v);
  });
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (!b) {
      if (view() === 'scan' && !e.target.closest('input,select,button,summary,details')) { const i = $('#scanin'); if (i) i.focus(); }
      return;
    }
    onAction(b).catch(showError);
  });
  document.addEventListener('change', e => {
    const t = e.target;
    if (t.id === 'cust-sel') { device.customerId = t.value; saveDevice(); refreshAndRender(); return; }
    if (t.id === 'a-only') { ctx.report.onlyApp = !!t.value; render(); return; }
    if (t.dataset.sel) { ctx.selected[t.checked ? 'add' : 'delete'](t.dataset.sel); syncSelection(); return; }
    if (t.dataset.selall) {
      newOrders(t.dataset.selall).forEach(o => ctx.selected[t.checked ? 'add' : 'delete'](o.id));
      syncSelection(); return;
    }
    if (t.dataset.dev) { device[t.dataset.dev] = t.value; saveDevice(); render(); return; }
    const k = t.dataset.cust;
    if (!k) return;
    let v = t.value;
    if (k === 'limitKg') { v = parseFloat(String(v).replace(',', '.')); if (!(v > 0)) return; }
    if (k === 'name' && !String(v).trim()) return;
    ds.saveCustomer({id: ctx.cust.id, [k]: v}).then(refreshAndRender).catch(showError);
  });
  // Büro: Listen alle 2 Minuten frisch aus Billbee holen (nicht während Druck oder Eingabe)
  setInterval(() => {
    if (!ds || view() !== 'buero' || document.hidden || document.getElementById('busy')) return;
    const a = document.activeElement;
    if (a && a.type !== 'checkbox' && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)) return;
    refreshAndRender();
  }, 120000);
  // Scan-Platz: Verbindung jede Minute wach halten und Kundeneinstellungen auffrischen
  function warmUp() { if (ds && ds.warmUp && view() === 'scan') ds.warmUp().catch(e => console.warn(e)); }
  setInterval(() => {
    if (!ds || ctx.demo || view() !== 'scan' || document.hidden || station.state.busy) return;
    warmUp(); refreshAndRender();
  }, 60000);
  // Fokus am Scan-Platz halten (Scanner tippt wie eine Tastatur)
  setInterval(() => { if (view() === 'scan') RS.print.focusScan(); }, 500);

  boot().catch(showError);
})(globalThis.RS = globalThis.RS || {});
