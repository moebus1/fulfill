/* RoFru Scan – Konfiguration.
   Ohne Supabase-Angaben läuft die App als reine Demo (alles nur in diesem Browser).

   Hier stehen nur Angaben, die öffentlich sein dürfen: die Projekt-URL und der Publishable Key
   (Supabase-Dashboard → Settings → API Keys). Der Zugriff auf Daten ist trotzdem nur nach Anmeldung
   möglich (Row Level Security). Niemals hier eintragen: Secret Key, Passwörter, Billbee-Zugangsdaten. */
(function (RS) {
  'use strict';
  RS.config = {
    supabaseUrl: 'https://hlhoybmqixhokxphpujs.supabase.co',
    supabaseKey: 'sb_publishable_o7HfkJBd5P11nQy_5gny6Q_5JTUZFLK',  // Publishable Key (öffentlich)
    etikettMm: '103x199',           // Etikett am Zebra (Breite x Höhe in mm); Labels werden darauf eingepasst
    bestellungenAb: '2026-12-15',   // ältere Bestellungen zeigt die App nicht und versendet sie nicht
    bestellquelle: 'billbee'   // 'billbee' = echte Bestellungen über die Edge Function; 'demo' = erfundene Bestellungen
  };
})(globalThis.RS = globalThis.RS || {});
