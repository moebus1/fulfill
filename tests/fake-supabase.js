// Kleiner Ersatz für den Supabase-Client in Tests: Tabellen im Speicher, nur die Abfragen,
// die js/data/supabase.js benutzt. Prüft Primärschlüssel und den Fremdschlüssel sendungen → bestellungen.
'use strict';

const PK = {kunden: ['id'], bestellungen: ['kunde_id', 'billbee_id']};
const UNIQUE = {sendungen: ['versanddienst', 'sendungsnummer']};
const IDENTITY = {sendungen: true, protokoll: true};

function createFakeSupabase(seed) {
  const db = {kunden: [], bestellungen: [], sendungen: [], protokoll: []};
  Object.assign(db, JSON.parse(JSON.stringify(seed || {})));
  let nextId = 1;
  const calls = [];

  const sameKey = (cols, a, b) => cols.every(c => String(a[c]) === String(b[c]));
  function check(table, row, exceptRow) {
    for (const cols of [PK[table], UNIQUE[table]].filter(Boolean)) {
      if (db[table].some(r => r !== exceptRow && sameKey(cols, r, row))) throw new Error(`doppelter Schlüssel in ${table}`);
    }
    if (table === 'sendungen' && !db.bestellungen.some(b => sameKey(['kunde_id', 'billbee_id'], b, row))) {
      throw new Error('Fremdschlüssel sendungen → bestellungen verletzt');
    }
  }

  function from(table) {
    const q = {op: 'select', filters: [], orders: [], range: null, single: false, payload: null, returning: false};
    const b = {
      select() { if (q.op !== 'select') q.returning = true; return b; },
      insert(p) { q.op = 'insert'; q.payload = p; return b; },
      update(p) { q.op = 'update'; q.payload = p; return b; },
      upsert(p, opt) { q.op = 'upsert'; q.payload = p; q.conflict = (opt && opt.onConflict || '').split(','); return b; },
      eq(c, v) { q.filters.push(r => String(r[c]) === String(v)); return b; },
      in(c, vs) { const s = new Set(vs.map(String)); q.filters.push(r => s.has(String(r[c]))); return b; },
      gte(c, v) { q.filters.push(r => r[c] >= v); return b; },
      lt(c, v) { q.filters.push(r => r[c] < v); return b; },
      is(c, v) { q.filters.push(r => (r[c] == null) === (v == null)); return b; },
      order(c) { q.orders.push(c); return b; },
      range(a, z) { q.range = [a, z]; return b; },
      single() { q.single = true; return b; },
      then(ok, fail) { return Promise.resolve().then(run).then(ok, fail); }
    };
    function run() {
      calls.push({table, op: q.op});
      try {
        const match = r => q.filters.every(f => f(r));
        let data;
        if (q.op === 'select') {
          data = db[table].filter(match);
          q.orders.forEach(c => data.sort((x, y) => (x[c] > y[c]) - (x[c] < y[c])));
          if (q.range) data = data.slice(q.range[0], q.range[1] + 1);
        } else if (q.op === 'insert') {
          const row = Object.assign({}, q.payload);
          if (IDENTITY[table]) row.id = nextId++;
          if (table === 'sendungen') row.erstellt_am = row.erstellt_am || new Date().toISOString();
          if (table === 'protokoll') row.zeit = row.zeit || new Date().toISOString();
          check(table, row); db[table].push(row); data = [row];
        } else if (q.op === 'update') {
          data = db[table].filter(match); data.forEach(r => Object.assign(r, q.payload));
        } else if (q.op === 'upsert') {
          const ex = db[table].find(r => sameKey(q.conflict, r, q.payload));
          if (ex) Object.assign(ex, q.payload); else { check(table, q.payload); db[table].push(Object.assign({}, q.payload)); }
          data = null;
        }
        data = data && JSON.parse(JSON.stringify(data));
        if (q.single) data = data[0];
        return {data, error: null};
      } catch (e) { return {data: null, error: {message: e.message}}; }
    }
    return b;
  }

  return {from, db, calls};
}

module.exports = {createFakeSupabase};
