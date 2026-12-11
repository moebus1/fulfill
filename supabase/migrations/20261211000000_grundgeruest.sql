-- RoFru Scan – Grundgerüst der Datenbank (Schritt 2)
-- Ausführen: Supabase-Dashboard → SQL Editor → New query → diesen Inhalt einfügen → Run.
-- Enthält keine Endkundenadressen und keine Zugangsdaten.

-- ---------------------------------------------------------------------------
-- Kunden und Einstellungen
-- ---------------------------------------------------------------------------
create table public.kunden (
  id                  text primary key check (id ~ '^[a-z0-9_-]+$'),
  name                text not null,
  farbe               text not null default '#2f6b3a',
  gewichtsgrenze_kg   numeric(5,2) not null default 21 check (gewichtsgrenze_kg > 0),
  palette_tag         text not null default 'Palette',
  palette_kennzeichen text not null default '#PALETTE',
  statuswechsel       boolean not null default true,
  billbee_secret      text not null,   -- nur der Name, z. B. 'SESES' → Secrets BILLBEE_SESES_USER / BILLBEE_SESES_PASSWORD
  aktiv               boolean not null default true,
  erstellt_am         timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Bestellstatus der App (was die App mit einer Billbee-Bestellung gemacht hat)
-- ---------------------------------------------------------------------------
create table public.bestellungen (
  kunde_id                 text not null references public.kunden(id),
  billbee_id               text not null,   -- Text, weil sehr große Zahlen im Browser ungenau werden
  bestellnummer            text,
  lieferschein_gedruckt_am timestamptz,
  hinweis_bestaetigt_am    timestamptz,
  palette_am               timestamptz,
  dsv_nummer               text,
  dsv_am                   timestamptz,
  versendet_am             timestamptz,
  aktualisiert_am          timestamptz not null default now(),
  primary key (kunde_id, billbee_id)
);

-- ---------------------------------------------------------------------------
-- Paketlabels (auch stornierte)
-- ---------------------------------------------------------------------------
create table public.sendungen (
  id             bigint generated always as identity primary key,
  kunde_id       text not null,
  billbee_id     text not null,
  paket_nr       int not null,
  versanddienst  text not null,
  sendungsnummer text not null,
  gewicht_kg     numeric(6,2) not null,
  erstellt_am    timestamptz not null default now(),
  storniert_am   timestamptz,
  foreign key (kunde_id, billbee_id) references public.bestellungen(kunde_id, billbee_id),
  unique (versanddienst, sendungsnummer)
);
create index sendungen_bestellung on public.sendungen (kunde_id, billbee_id);

-- ---------------------------------------------------------------------------
-- Protokoll für die Abrechnung – wird nur ergänzt, nie geändert
-- ---------------------------------------------------------------------------
create table public.protokoll (
  id             bigint generated always as identity primary key,
  zeit           timestamptz not null default now(),
  kunde_id       text not null references public.kunden(id),
  billbee_id     text not null,
  bestellnummer  text,
  art            text not null check (art in ('paket','palette','storno','dsv')),
  paket_nr       int,
  versanddienst  text,
  sendungsnummer text,
  gewicht_kg     numeric(6,2),
  artikelmenge   int,
  benutzer       uuid default auth.uid() references auth.users(id)
);
create index protokoll_kunde_zeit on public.protokoll (kunde_id, zeit);

-- ---------------------------------------------------------------------------
-- Zugriff: nur angemeldete Benutzer. Gelöscht wird nie.
-- ---------------------------------------------------------------------------
alter table public.kunden       enable row level security;
alter table public.bestellungen enable row level security;
alter table public.sendungen    enable row level security;
alter table public.protokoll    enable row level security;

-- Supabase gibt neuen Tabellen standardmäßig alle Rechte; hier auf das Nötige beschränken
revoke all on public.kunden, public.bestellungen, public.sendungen, public.protokoll from anon, authenticated;

grant select, update         on public.kunden       to authenticated;
grant select, insert, update on public.bestellungen to authenticated;
grant select, insert, update on public.sendungen    to authenticated;
grant select, insert         on public.protokoll    to authenticated;

create policy "angemeldet lesen"   on public.kunden       for select to authenticated using (true);
create policy "angemeldet aendern" on public.kunden       for update to authenticated using (true) with check (true);

create policy "angemeldet lesen"   on public.bestellungen for select to authenticated using (true);
create policy "angemeldet anlegen" on public.bestellungen for insert to authenticated with check (true);
create policy "angemeldet aendern" on public.bestellungen for update to authenticated using (true) with check (true);

create policy "angemeldet lesen"   on public.sendungen    for select to authenticated using (true);
create policy "angemeldet anlegen" on public.sendungen    for insert to authenticated with check (true);
create policy "angemeldet aendern" on public.sendungen    for update to authenticated using (true) with check (true);

create policy "angemeldet lesen"   on public.protokoll    for select to authenticated using (true);
create policy "angemeldet anlegen" on public.protokoll    for insert to authenticated with check (benutzer = auth.uid());

-- ---------------------------------------------------------------------------
-- Erster Kunde
-- ---------------------------------------------------------------------------
insert into public.kunden (id, name, billbee_secret) values ('seses', 'SESES', 'SESES');
