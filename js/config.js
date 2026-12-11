/* RoFru Scan – Konfiguration.
   Ohne Supabase-Angaben läuft die App als reine Demo (alles nur in diesem Browser).

   Hier stehen nur Angaben, die öffentlich sein dürfen: die Projekt-URL und der Publishable Key
   (Supabase-Dashboard → Settings → API Keys). Der Zugriff auf Daten ist trotzdem nur nach Anmeldung
   möglich (Row Level Security). Niemals hier eintragen: Secret Key, Passwörter, Billbee-Zugangsdaten. */
(function (RS) {
  'use strict';
  RS.config = {
    supabaseUrl: '',        // z. B. 'https://abcdefghijklmnop.supabase.co'
    supabaseKey: '',        // Publishable Key, beginnt mit 'sb_publishable_'
    bestellquelle: 'demo'   // 'demo' = erfundene Bestellungen; später 'billbee' (Edge Function)
  };
})(globalThis.RS = globalThis.RS || {});
