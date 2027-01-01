/* RoFru Scan – Scan-Platz: was nach einem Scan passiert.
   Ablauf und Farben wie in CLAUDE.md („Scan-Platz – Verhalten“). Kein direkter Zugriff auf die Seite:
   die Anzeige liest den Zustand (state) und wird über onChange neu gezeichnet. */
(function (RS) {
  'use strict';
  const {esc, fmtKg} = RS.util;
  const L = RS.logic;

  /* deps:
       ds            Datenzugriff (Schnittstelle)
       customerOf    (customerId) → Kunde mit Einstellungen
       onChange      () → Anzeige neu zeichnen (nach jeder Änderung)
       printLabels   (labelDocs) → Labels drucken (Demo: Vorschau oder Druckdialog)
       beep          (art) → Ton ('ok' | 'warn' | 'info' | 'err')
       now, sleep    Zeit in ms, Warten in ms (für Tests austauschbar) */
  const RETRY_MS = [2000, 5000];       // Status „Versendet“ bei Fehler wiederholen
  function createScanStation(deps) {
    const now = deps.now || Date.now;
    const beep = deps.beep || (() => {});
    const sleep = deps.sleep || (ms => new Promise(r => setTimeout(r, ms)));
    const state = {
      armed: null,       // 'PALETTE' | 'STORNO' nach Steuer-Barcode
      pending: null,     // {type: 'note'|'extra', id, until} – wartet auf erneuten Scan
      last: null,        // {code, at} für Doppelscan
      busy: false,
      again: false,      // während der Verarbeitung nochmal gescannt (wird ignoriert)
      queued: 0,         // weitere Scans in der Warteschlange
      alerts: [],        // Störungen, die stehen bleiben, bis jemand sie bestätigt
      panel: {cls: 'idle', t: 'Bereit', s: 'Lieferschein scannen', d: ''},
      labels: [],        // [{tracking, doc}] zuletzt erzeugte Labels
      recent: []         // letzte Scans
    };

    const secs = since => ((now() - since) / 1000).toFixed(1).replace('.', ',') + ' s';   // Scan bis Druck
    const panel = (cls, t, s, d, sound) => { state.panel = {cls, t, s, d: d || ''}; if (sound) beep(sound); };
    const recent = (code, cls, text) => { state.recent.unshift({at: now(), code, cls, text}); state.recent = state.recent.slice(0, 12); };
    const log = (type, o, cust, s) => deps.ds.addLog({
      at: now(), customerId: o.customerId, customer: cust.name, orderId: o.id, no: o.no, type,
      pkg: s ? s.pkg : '', carrier: s ? s.carrier : (type === 'palette' || type === 'dsv' ? 'Spedition' : ''),
      tracking: s ? s.tracking : (o.dsv || ''), weightKg: s ? s.weightKg : o.weightKg, items: L.qtySum(o)
    });

    const wait = text => { state.busy = true; panel('wait', 'Bitte warten …', text, 'Nicht nochmal scannen.'); deps.onChange(); };
    const alert = text => { state.alerts.push(text); beep('err'); deps.onChange(); };

    // Nach dem Druck im Hintergrund: Protokoll und Status „Versendet“. Der nächste Lieferschein muss darauf
    // nicht warten; ein erneuter Scan derselben Bestellung schon (settling, Schlüssel = Barcode-Inhalt).
    const settling = new Map();
    function finish(o, logs, ship) {
      const run = (async () => {
        const res = await Promise.allSettled(logs);
        if (res.some(r => r.status === 'rejected')) alert(`Bestellung ${o.no}: Label ist gedruckt, fehlt aber im Protokoll. Büro informieren (Abrechnung).`);
        for (let i = 0; ship; i++) {
          try { await deps.ds.markShipped(o); return; }
          catch (e) {
            if (i < RETRY_MS.length) { await sleep(RETRY_MS[i]); continue; }
            alert(`Bestellung ${o.no}: Label ist gedruckt, aber der Status „Versendet“ fehlt in Billbee. Paket normal verschicken, Büro informieren. (${e && e.message || e})`);
            return;
          }
        }
      })();
      const keys = [String(o.id), String(o.no)];
      keys.forEach(k => settling.set(k, run));
      run.then(() => keys.forEach(k => { if (settling.get(k) === run) settling.delete(k); }));
    }

    // Scans nacheinander abarbeiten, auch wenn der Scanner schneller ist als Billbee
    let queue = Promise.resolve();
    const open = new Set();      // Lieferscheine in Arbeit oder in der Warteschlange
    function handleScan(raw) {
      // Scanner mit US-Tastaturlayout an deutschem Windows: aus „-“ wird „ß“ (Steuer-Barcodes CMD-…)
      const code = String(raw || '').trim().replace(/ß/g, '-');
      if (!code) return queue;
      const t = now();
      if (L.isDoubleScan(state.last, code, t)) return queue;   // versehentlicher Doppelscan
      state.last = {code, at: t};
      // Ungeduldiger Mehrfachscan: Der Lieferschein ist schon dran. Ohne diese Sperre gäbe es Zusatzlabels.
      const isCmd = /^CMD-/i.test(code);
      if (!isCmd && open.has(code)) { state.again = true; deps.onChange(); return queue; }
      if (!isCmd) open.add(code);
      if (state.busy) { state.queued++; deps.onChange(); }
      let waiting = state.busy;
      queue = queue.then(() => { if (waiting) state.queued--; waiting = false; state.again = false; return process(code, t); }).catch(err => {
        state.armed = null; state.pending = null;
        panel('red', 'Fehler', esc(err && err.message || err), 'Nochmal scannen. Wenn es wieder passiert: Büro informieren.', 'err');
        recent(code, 'red', 'Fehler');
      }).then(() => {
        open.delete(code);
        // Doppelscan-Sperre ab jetzt: ein Scan genau beim Fertigwerden zählt nicht als Bestätigung
        if (!isCmd && state.last && state.last.code === code) state.last = {code, at: now()};
        state.busy = false; state.again = false; deps.onChange();
      });
      return queue;
    }
    // Simulierter Scan aus den Demo-Werkzeugen: ohne Doppelscan-Sperre
    const simulate = code => { state.last = null; return handleScan(code); };

    function showLabels(made) {
      state.labels = made.map(m => ({tracking: m.shipment.tracking, doc: m.label}));
      deps.printLabels(made.map(m => m.label));
    }

    async function process(code, scannedAt) {
      const t = now();
      if (state.pending && t > state.pending.until) state.pending = null;
      const up = code.toUpperCase();

      if (up === 'CMD-ABBRUCH') { state.armed = null; state.pending = null; return panel('idle', 'Abgebrochen', 'Bereit für den nächsten Lieferschein', '', 'info'); }
      if (up === 'CMD-PALETTE') { state.armed = 'PALETTE'; state.pending = null; return panel('blue', 'Palette-Modus', 'Jetzt den Lieferschein scannen – es wird kein Label erzeugt', '', 'info'); }
      if (up === 'CMD-STORNO')  { state.armed = 'STORNO';  state.pending = null; return panel('orange', 'Storno-Modus', 'Jetzt den Lieferschein scannen – das zuletzt erzeugte Label wird storniert', '', 'warn'); }

      wait('Bestellung wird geladen');
      await settling.get(code);      // Status derselben Bestellung wird noch gesetzt
      const hits = await deps.ds.findOrdersByCode(code);
      if (!hits.length) {
        state.armed = null;
        panel('red', 'Unbekannte Bestellung', `„${esc(code)}“ wurde nicht gefunden`, 'Lieferschein prüfen oder im Büro nachfragen.', 'err');
        return recent(code, 'red', 'nicht gefunden');
      }
      if (hits.length > 1) {
        // Später: kurz nachfragen, welcher Kunde gemeint ist (Billbee-ID evtl. nicht accountübergreifend eindeutig)
        state.armed = null;
        panel('red', 'Mehrdeutig', `„${esc(code)}“ passt zu ${hits.length} Bestellungen`, hits.map(o => `${esc(deps.customerOf(o.customerId).name)} · Bestellung ${esc(o.no)}`).join('<br>'), 'err');
        return recent(code, 'red', 'mehrdeutig');
      }
      let o = hits[0];
      const cust = deps.customerOf(o.customerId);
      const tag = `Bestellung ${esc(o.no)}`;

      if (o.status === 'storniert') {
        state.armed = null;
        panel('red', 'Bestellung storniert', `${tag} ist storniert – nicht versenden`, 'Ware zurück ins Lager, Lieferschein ins Büro.', 'err');
        return recent(o.no, 'red', 'storniert');
      }

      if (!L.inScope(o, deps.minDate)) {
        state.armed = null;
        panel('red', 'Alte Bestellung', `${tag} ist vom ${new Date(L.orderDate(o)).toLocaleDateString('de-DE')} – vor dem Start der App`, 'Nicht über die App versenden. Büro informieren.', 'err');
        return recent(o.no, 'red', 'vor Stichtag');
      }

      if (!L.scannable(o)) {
        state.armed = null;
        panel('red', 'Nicht freigegeben', `${tag} hat in Billbee den Status „${esc(o.billbeeState || o.status)}“`, 'Nur Bestätigt, Bezahlt, Im Fulfillment oder Versendet. Büro informieren.', 'err');
        return recent(o.no, 'red', 'Status nicht freigegeben');
      }

      const armed = state.armed; state.armed = null;

      // Storno: letztes aktives Label
      if (armed === 'STORNO') {
        const act = L.activeShip(o);
        if (!act.length) { panel('red', 'Nichts zu stornieren', `${tag} hat kein aktives Label`, '', 'err'); return recent(o.no, 'red', 'Storno: kein Label'); }
        const s = act[act.length - 1];
        o = await deps.ds.cancelLabel(o, s.tracking);
        await log('storno', o, cust, s);
        const left = L.activeShip(o).length;
        state.labels = state.labels.filter(l => l.tracking !== s.tracking);
        panel('orange', 'Label storniert', `${tag}, Paket ${s.pkg} · ${esc(s.tracking)}`, (left ? `${left} Label(s) bleiben aktiv.` : 'Bestellung steht wieder auf „Im Fulfillment“.') + ' Label wegwerfen.', 'warn');
        return recent(o.no, 'orange', `Storno Paket ${s.pkg}`);
      }

      // Palette (vom Kunden gekennzeichnet oder am Packplatz umgestellt)
      if (armed === 'PALETTE' || L.goesOnPalette(o, cust)) {
        if (o.dsv) { panel('blue', 'Bereits per Spedition versendet', `${tag} · DSV ${esc(o.dsv)}`, '', 'info'); return recent(o.no, 'blue', 'Spedition, bereits versendet'); }
        if (L.activeShip(o).length) { panel('red', 'Hat schon Paketlabels', `${tag}: erst mit STORNO die Labels stornieren, dann PALETTE`, '', 'err'); return recent(o.no, 'red', 'Palette nicht möglich'); }
        const first = !o.spedition;
        if (first) { o = await deps.ds.setPalette(o); await log('palette', o, cust); }
        panel('blue', 'Palette – kein Label', `${tag} steht im Büro unter „Spedition offen“`,
          (armed === 'PALETTE' ? 'Am Packplatz auf Palette umgestellt.' : (first ? 'Vom Kunden als Palette gekennzeichnet.' : 'War schon erfasst.')) + (o.note ? '<br>Hinweis: ' + esc(o.note) : ''), 'info');
        return recent(o.no, 'blue', 'Palette');
      }

      if (L.shippingMissing(o)) {
        panel('red', 'Versanddienst fehlt', `${tag} hat in Billbee keinen Versanddienst`, 'Büro informieren – Versandregel in Billbee prüfen.', 'err');
        return recent(o.no, 'red', 'Versand fehlt');
      }

      if (o.weightKg == null) {
        const miss = L.missingWeightItems(o).map(i => esc(i.name)).join(', ');
        panel('red', 'Gewicht fehlt', `${tag} kann kein Label bekommen`, `Ohne Gewicht in Billbee: ${miss}. Büro informieren – der Kunde muss das Gewicht pflegen.`, 'err');
        return recent(o.no, 'red', 'Gewicht fehlt');
      }

      // Labels sind schon da, nur der Status fehlt (z. B. Verbindung abgebrochen): Status nachholen, keine neuen Labels
      const weights = L.splitWeights(o.weightKg, cust.limitKg), n = weights.length;
      if (o.status !== 'versendet' && L.activeShip(o).length >= n) o = await deps.ds.markShipped(o);

      // Hinweis muss bestätigt werden (erneuter Scan innerhalb 60 s)
      if (o.note && !o.ack && o.status !== 'versendet') {
        if (state.pending && state.pending.type === 'note' && state.pending.id === o.id) { state.pending = null; o = await deps.ds.ackNote(o); }
        else {
          state.pending = {type: 'note', id: o.id, until: now() + L.NOTE_CONFIRM_MS};
          panel('yellow', 'Hinweis beachten', esc(o.note), 'Gelesen? Lieferschein erneut scannen, dann kommt das Label.' + (L.paletteWarn(o, cust) ? '<br><b>Palette erwähnt:</b> Falls Palette, zuerst ABBRUCH, dann PALETTE und Lieferschein scannen.' : ''), 'warn');
          return recent(o.no, 'yellow', 'Hinweis angezeigt');
        }
      }

      // Bereits versendet → Zusatzpaket nur nach erneutem Scan innerhalb 30 s; gleiches Gewicht wie das erste Label
      if (o.status === 'versendet') {
        if (state.pending && state.pending.type === 'extra' && state.pending.id === o.id) {
          state.pending = null;
          const cnt = L.activeShip(o).length;
          wait('Weiteres Label wird erstellt');
          const m = await deps.ds.createLabel(o, {weightKg: weights[0], caption: (cnt + 1) + ' (Zusatz)'});
          showLabels([m]);
          finish(o, [log('paket', o, cust, m.shipment)], false);
          panel('green', 'Weiteres Label gedruckt', `${tag} · Paket ${m.shipment.pkg} · ${fmtKg(m.shipment.weightKg)}`, `${esc(o.carrier)} · ${esc(o.rcpt.name)} · Gewicht ggf. im Büro korrigieren`, 'ok');
          return recent(o.no, 'green', `Zusatzpaket ${m.shipment.pkg} · ${secs(scannedAt)}`);
        }
        state.pending = {type: 'extra', id: o.id, until: now() + L.EXTRA_CONFIRM_MS};
        panel('orange', 'Bereits versendet', `${tag} hat schon ${L.activeShip(o).length} Label(s)`, 'Weiteres Paket nötig? Lieferschein innerhalb von 30 Sekunden erneut scannen.', 'warn');
        return recent(o.no, 'orange', 'bereits versendet');
      }

      // Normalfall: Labels nach Gewichtsgrenze
      // Gab es beim letzten Versuch schon einen Teil der Labels, kommen nur die fehlenden dazu
      const made = [], logs = [], have = L.activeShip(o).length;
      try {
        for (let i = have; i < n; i++) {
          wait(n > 1 ? `Label ${i + 1} von ${n} wird erstellt` : 'Label wird erstellt');
          const m = await deps.ds.createLabel(o, {weightKg: weights[i], caption: (i + 1) + ' von ' + n});
          made.push(m);
          logs.push(log('paket', o, cust, m.shipment));
          logs[logs.length - 1].catch(() => {});   // ausgewertet in finish()
        }
      } catch (err) {
        if (made.length) { showLabels(made); finish(o, logs, false); }
        throw new Error(`${have + made.length} von ${n} Labels erstellt – ${err && err.message || err}`);
      }
      state.pending = null;
      showLabels(made);
      finish(o, logs, true);
      panel('green', made.length > 1 ? `${made.length} Labels gedruckt` : 'Label gedruckt',
        n > 1 ? `${n} Pakete à ${fmtKg(weights[0])} · ${tag}` : `1 Paket · ${fmtKg(o.weightKg)} · ${tag}`,
        `${esc(o.carrier)} · ${esc(o.rcpt.name)}, ${esc(o.rcpt.city)}`, 'ok');
      recent(o.no, 'green', (n > 1 ? `${n} Pakete` : '1 Paket') + ' · ' + secs(scannedAt));
    }

    function reset() {
      state.armed = null; state.pending = null; state.labels = []; state.recent = []; state.alerts = [];
      panel('idle', 'Bereit', 'Lieferschein scannen', '');
    }

    // Warten, bis auch alles im Hintergrund erledigt ist (Tests)
    const idle = async () => { await queue; await Promise.all(settling.values()); };

    return {state, handleScan, simulate, reset, alert, idle};
  }

  RS.scan = {createScanStation};
})(globalThis.RS = globalThis.RS || {});
