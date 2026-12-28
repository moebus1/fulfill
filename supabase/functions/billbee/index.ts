// RoFru Scan – Edge Function „billbee“: einzige Stelle, die mit Billbee spricht und die Zugangsdaten kennt.
// Aufruf aus der App: supabase.functions.invoke('billbee', {body: {aktion, kunde, ...}})
// Die Anmeldung prüft die Plattform (verify_jwt bleibt an). Kundendaten liest die Function im Namen
// des angemeldeten Benutzers, damit die RLS-Regeln gelten. Adressen werden nur durchgereicht, nie gespeichert.
//
// Secrets (Dashboard → Edge Functions → Secrets):
//   BILLBEE_API_KEY                       Entwickler-Schlüssel der App
//   BILLBEE_USER, BILLBEE_API_PASSWORD    Billbee-Zugang (erster Kunde)
//   BILLBEE_<KUNDE>_USER / _API_PASSWORD  optional je weiterem Kunde, <KUNDE> = kunden.billbee_secret
//   ALLOWED_ORIGINS                       optional, kommagetrennt; Standard: GitHub Pages + localhost

import {createClient} from 'npm:@supabase/supabase-js@2';
import {createBillbeeClient, mapOrder, mapReportOrder, shopName, shopOverview, STATE_FOR, BillbeeError} from './billbee.js';

const DEFAULT_ORIGINS = ['https://moebus1.github.io', 'http://localhost:8000', 'http://127.0.0.1:8000'];
const origins = (Deno.env.get('ALLOWED_ORIGINS') || '').split(',').map(s => s.trim()).filter(Boolean);
const allowed = origins.length ? origins : DEFAULT_ORIGINS;

function cors(req: Request): Record<string, string> {
  const o = req.headers.get('Origin') || '';
  return {
    'Access-Control-Allow-Origin': allowed.includes(o) ? o : allowed[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin'
  };
}
const json = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {status, headers: {...cors(req), 'Content-Type': 'application/json'}});

function publishableKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') || '{}');
    const first = keys.default || Object.values(keys)[0];
    if (first) return String(first);
  } catch (_) { /* weiter mit altem Schlüssel */ }
  return Deno.env.get('SUPABASE_ANON_KEY') || '';
}

// Secrets lesen; Leerzeichen/Zeilenumbrüche am Rand (z. B. beim Einfügen) werden entfernt
const env = (name: string) => (Deno.env.get(name) || '').trim();
function secretsFor(p: string) {
  const userName = env(`BILLBEE_${p}_USER`) ? `BILLBEE_${p}_USER` : 'BILLBEE_USER';
  const pwName = env(`BILLBEE_${p}_API_PASSWORD`) ? `BILLBEE_${p}_API_PASSWORD` : 'BILLBEE_API_PASSWORD';
  return {apiKey: env('BILLBEE_API_KEY'), user: env(userName), password: env(pwName), userName, pwName};
}
// Für die Diagnose: nur Form der Secrets, nie ihr Inhalt
function secretInfo(name: string, wert: string) {
  const roh = Deno.env.get(name) || '';
  return {name, gesetzt: !!wert, laenge: wert.length, leerzeichenAmRand: roh !== roh.trim(),
          enthaeltLeerzeichen: /\s/.test(wert)};
}

// Billbee-Zugang je Kunde: erst kundeneigene Secrets, sonst die allgemeinen
const clients = new Map<string, ReturnType<typeof createBillbeeClient>>();
function billbeeFor(secretName: string) {
  const p = String(secretName || '').toUpperCase().replace(/[^A-Z0-9_]/g, '');
  if (clients.has(p)) return clients.get(p)!;
  const {apiKey, user, password} = secretsFor(p);
  if (!apiKey || !user || !password) throw new BillbeeError('Billbee-Zugangsdaten fehlen in den Supabase-Secrets', 500);
  const c = createBillbeeClient({apiKey, user, password});
  clients.set(p, c);
  return c;
}

type Kunde = {id: string; billbee_secret: string; aktiv: boolean};

// Bestellnummer je Billbee-ID aus den letzten Abrufen (liste, scan), damit die Prüfung vor dem Schreiben
// meist ohne zusätzlichen Billbee-Aufruf auskommt (Limit: 6 Abrufe je Minute und Bestellung).
const bekannt = new Map<string, {no: string; at: number}>();
const merke = (kunde: string, m: {id: string; no: string}) => {
  bekannt.set(kunde + ':' + m.id, {no: m.no, at: Date.now()});
  if (bekannt.size > 5000) bekannt.delete(bekannt.keys().next().value as string);
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', {headers: cors(req)});
  if (req.method !== 'POST') return json(req, {fehler: 'Nur POST'}, 405);

  try {
    const supa = createClient(Deno.env.get('SUPABASE_URL')!, publishableKey(), {
      global: {headers: {Authorization: req.headers.get('Authorization') || ''}},
      auth: {persistSession: false}
    });
    const {data: kunden, error} = await supa.from('kunden').select('id, billbee_secret, aktiv').eq('aktiv', true);
    if (error) return json(req, {fehler: 'Nicht angemeldet oder keine Berechtigung'}, 401);
    const byId = new Map((kunden as Kunde[]).map(k => [k.id, k]));

    const body = await req.json().catch(() => ({}));
    const aktion = String(body.aktion || '');
    const kunde = body.kunde ? byId.get(String(body.kunde)) : null;
    const needKunde = () => { if (!kunde) throw new BillbeeError('Unbekannter Kunde', 400); return kunde; };
    const id = body.id != null ? String(body.id).replace(/\D/g, '') : '';
    const needId = () => { if (!id) throw new BillbeeError('Bestell-ID fehlt', 400); return id; };
    // Absicherung vor jeder schreibenden Aktion: Die Bestellung zur ID muss die erwartete Bestellnummer haben.
    // So trifft eine falsche ID (z. B. gerundet) nie eine andere Bestellung.
    const pruefe = async (bb: ReturnType<typeof billbeeFor>, k: Kunde) => {
      const nr = String(body.nr ?? '').trim();
      if (!nr) throw new BillbeeError('Bestellnummer fehlt (App bitte neu laden)', 400);
      const c = bekannt.get(k.id + ':' + needId());
      if (c && Date.now() - c.at < 15 * 60e3) {
        if (c.no !== nr) throw new BillbeeError('Sicherheitsstopp: Billbee-ID ' + id + ' gehört zu Bestellung ' + c.no + ', nicht zu ' + nr + ' – nichts geändert', 409);
        return;
      }
      const o = await bb.order(id);
      if (!o) throw new BillbeeError('Bestellung ' + id + ' in Billbee nicht gefunden', 404);
      const m = mapOrder(o, k.id);
      if (m.id !== id || m.no !== nr) throw new BillbeeError('Sicherheitsstopp: Billbee-ID ' + id + ' gehört zu Bestellung ' + m.no + ', nicht zu ' + nr + ' – nichts geändert', 409);
      merke(k.id, m);
    };

    switch (aktion) {
      // Büro: offene und heute versendete Bestellungen aller (oder eines) Kunden
      case 'liste': {
        const heute = new Date(); heute.setUTCHours(0, 0, 0, 0);
        const list = kunde ? [kunde] : [...byId.values()];
        const out = [];
        for (const k of list) {
          const raw = await billbeeFor(k.billbee_secret).openOrders(heute.toISOString());
          for (const o of raw) { const m = mapOrder(o, k.id); merke(k.id, m); out.push(m); }
        }
        return json(req, {bestellungen: out});
      }
      // Scan-Platz: Bestellung per Billbee-ID frisch aus Billbee, bei allen Kunden suchen
      case 'scan': {
        const code = String(body.code || '').trim();
        if (!/^\d{1,20}$/.test(code)) return json(req, {bestellungen: []});
        const out = [];
        for (const k of byId.values()) {
          const o = await billbeeFor(k.billbee_secret).order(code);
          if (o) { const m = mapOrder(o, k.id); merke(k.id, m); out.push(m); }
        }
        return json(req, {bestellungen: out});
      }
      case 'lieferschein': {
        const k = needKunde(), bb = billbeeFor(k.billbee_secret);
        await pruefe(bb, k);
        const pdf = await bb.deliveryNote(needId());
        return json(req, {pdf});
      }
      case 'status': {
        const k = needKunde();
        const stateId = STATE_FOR[String(body.status) as keyof typeof STATE_FOR];
        if (!stateId) throw new BillbeeError('Unbekannter Status', 400);
        const bb = billbeeFor(k.billbee_secret);
        await pruefe(bb, k);
        await bb.setState(needId(), stateId);
        return json(req, {ok: true});
      }
      case 'label': {
        const k = needKunde();
        const providerId = String(body.providerId ?? '').trim(), productId = String(body.productId ?? '').trim(), weightKg = Number(body.gewichtKg);
        if (!/^[1-9]\d*$/.test(providerId) || !/^[1-9]\d*$/.test(productId)) throw new BillbeeError('Versanddienst oder Versandprodukt fehlt in der Bestellung', 400);
        if (!(weightKg > 0)) throw new BillbeeError('Gewicht fehlt', 400);
        const bb = billbeeFor(k.billbee_secret);
        await pruefe(bb, k);
        const r = await bb.label(needId(), {providerId, productId, weightKg});
        return json(req, r);
      }
      // Auswertung: seitenweise alle seit einem Zeitpunkt geänderten Bestellungen (nur lesend, ohne Adressen)
      case 'auswertung': {
        const k = needKunde(), seit = new Date(String(body.seit || '')), seite = Number(body.seite) || 1;
        if (isNaN(seit.getTime()) || !Number.isInteger(seite) || seite < 1) throw new BillbeeError('Zeitraum fehlt', 400);
        const r = await billbeeFor(k.billbee_secret).modifiedOrders(seit.toISOString(), seite);
        return json(req, {bestellungen: r.orders.map((o: unknown) => mapReportOrder(o, k.id)), seiten: r.seiten, gesamt: r.gesamt});
      }
      // Shop-Prüfung: Anzahl Bestellungen je Shop und Status (nur lesend, nur Zahlen)
      case 'shops': {
        const k = needKunde(), bb = billbeeFor(k.billbee_secret);
        const seit = new Date(String(body.seit || ''));
        if (isNaN(seit.getTime())) throw new BillbeeError('Datum fehlt', 400);
        const {orders, vollstaendig} = await bb.ordersSince(seit.toISOString());
        const states = await bb.call('GET', '/enums/orderstates').catch(() => null);   // nur für Namen, darf fehlen
        return json(req, {zeilen: shopOverview(orders, states), vollstaendig});
      }
      // Für die Einrichtung: Status-IDs und Versanddienste des Accounts, Versandfelder einer Bestellung
      case 'diagnose': {
        const k = needKunde(), bb = billbeeFor(k.billbee_secret);
        const sec = secretsFor(String(k.billbee_secret || '').toUpperCase().replace(/[^A-Z0-9_]/g, ''));
        const zugang = {
          apiKey: {...secretInfo('BILLBEE_API_KEY', sec.apiKey),
                   siehtAusWieEntwicklerSchluessel: /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i.test(sec.apiKey)},
          benutzer: {...secretInfo(sec.userName, sec.user), istEmail: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(sec.user)},
          passwort: secretInfo(sec.pwName, sec.password)
        };
        // Jeder Aufruf einzeln: ein Fehler stoppt die übrigen nicht
        const versuch = async (path: string) => {
          try { const r = await bb.call('GET', path); return r; }
          catch (e) { return {fehler: e instanceof Error ? e.message : String(e)}; }
        };
        // Bestellliste mit verschiedenen Parametern, um eine Ablehnung (Fehler 400) einzugrenzen
        const heute = new Date(); heute.setUTCHours(0, 0, 0, 0);
        const tag = heute.toISOString().replace(/\.\d+Z$/, 'Z');
        const listenTest: Record<string, string> = {};
        for (const q of ['pageSize=1', 'page=1&pageSize=1', 'orderStateId=2&pageSize=1',
                         'orderStateId=2&orderStateId=16&pageSize=1', 'orderStateId%5B%5D=2&pageSize=1',
                         'pageSize=250&page=1', 'modifiedAtMin=' + encodeURIComponent(tag) + '&pageSize=1',
                         'minOrderDate=' + encodeURIComponent(tag) + '&pageSize=1']) {
          const r = await versuch('/orders?' + q);
          listenTest[q] = r && r.fehler ? r.fehler : 'ok (' + ((r && r.Data) || []).length + ' Bestellungen, ' + ((r && r.Paging && r.Paging.TotalRows) ?? '?') + ' gesamt)';
        }
        const status = await versuch('/enums/orderstates');
        const versand = await versuch('/shipment/shippingproviders');
        let bestellung = null;
        if (id) {
          const o = await bb.order(id);
          if (o) { const m = mapOrder(o, k.id); bestellung = {id: m.id, no: m.no, shop: shopName(o), bestelldatum: o.OrderDate || null, status: m.status, billbeeState: m.billbeeState, shipping: m.shipping, weightKg: m.weightKg}; }
        }
        return json(req, {zugang, listenTest, status, versand, bestellung});
      }
      default:
        return json(req, {fehler: 'Unbekannte Aktion'}, 400);
    }
  } catch (e) {
    const status = e instanceof BillbeeError && e.status >= 400 && e.status < 600 ? e.status : 500;
    return json(req, {fehler: e instanceof Error ? e.message : String(e)}, status === 401 || status === 403 ? 502 : status);
  }
});
