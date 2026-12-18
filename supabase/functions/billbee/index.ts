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
import {createBillbeeClient, mapOrder, STATE_FOR, BillbeeError} from './billbee.js';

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

    switch (aktion) {
      // Büro: offene und heute versendete Bestellungen aller (oder eines) Kunden
      case 'liste': {
        const heute = new Date(); heute.setUTCHours(0, 0, 0, 0);
        const list = kunde ? [kunde] : [...byId.values()];
        const out = [];
        for (const k of list) {
          const raw = await billbeeFor(k.billbee_secret).openOrders(heute.toISOString());
          out.push(...raw.map(o => mapOrder(o, k.id)));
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
          if (o) out.push(mapOrder(o, k.id));
        }
        return json(req, {bestellungen: out});
      }
      case 'lieferschein': {
        const k = needKunde();
        const pdf = await billbeeFor(k.billbee_secret).deliveryNote(needId());
        return json(req, {pdf});
      }
      case 'status': {
        const k = needKunde();
        const stateId = STATE_FOR[String(body.status) as keyof typeof STATE_FOR];
        if (!stateId) throw new BillbeeError('Unbekannter Status', 400);
        await billbeeFor(k.billbee_secret).setState(needId(), stateId);
        return json(req, {ok: true});
      }
      case 'label': {
        const k = needKunde();
        const providerId = Number(body.providerId), productId = Number(body.productId), weightKg = Number(body.gewichtKg);
        if (!(providerId > 0) || !(productId > 0)) throw new BillbeeError('Versanddienst oder Versandprodukt fehlt in der Bestellung', 400);
        if (!(weightKg > 0)) throw new BillbeeError('Gewicht fehlt', 400);
        const r = await billbeeFor(k.billbee_secret).label(needId(), {providerId, productId, weightKg});
        return json(req, r);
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
          if (o) { const m = mapOrder(o, k.id); bestellung = {id: m.id, no: m.no, status: m.status, billbeeState: m.billbeeState, shipping: m.shipping, weightKg: m.weightKg}; }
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
