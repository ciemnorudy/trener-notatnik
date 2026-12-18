-- Trener — notatnik: schemat synchronizacji (Supabase / Postgres).
-- Uruchom raz w Supabase: SQL Editor → New query → wklej całość → Run.
--
-- Zasady (kontrakt K4): dokument wysyłany w całości, każda zmiana = nowa rewizja.
-- Serwer trzyma WSZYSTKIE rewizje. Brak UPDATE i DELETE dla użytkowników: historia jest nienaruszalna.
-- Izolacja kont (R5): każdy widzi i dopisuje wyłącznie własne wiersze (RLS).

-- ---------- sesje: trener.session/1 ----------
create table if not exists public.session_revisions (
  user_id     uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  id          uuid        not null,
  rev         integer     not null check (rev >= 1),
  device_id   text        not null,
  doc         jsonb       not null,
  received_at timestamptz not null default now(),
  primary key (user_id, id, rev),
  constraint session_doc_matches check (
    doc ->> 'schema' = 'trener.session/1'
    and doc ->> 'id' = id::text
    and (doc ->> 'rev')::int = rev
    and doc ->> 'user_id' = user_id::text
  )
);
create index if not exists session_revisions_received on public.session_revisions (user_id, received_at);

alter table public.session_revisions enable row level security;
drop policy if exists "sesje: odczyt własnych" on public.session_revisions;
create policy "sesje: odczyt własnych" on public.session_revisions
  for select to authenticated using (user_id = auth.uid());
drop policy if exists "sesje: dopisywanie własnych" on public.session_revisions;
create policy "sesje: dopisywanie własnych" on public.session_revisions
  for insert to authenticated with check (user_id = auth.uid());

-- Najnowsza rewizja każdej sesji (widok działa z uprawnieniami pytającego → RLS obowiązuje).
create or replace view public.session_latest with (security_invoker = true) as
  select distinct on (user_id, id) user_id, id, rev, device_id, doc, received_at
  from public.session_revisions
  order by user_id, id, rev desc;

-- ---------- programy: trener.program/1 ----------
create table if not exists public.program_revisions (
  user_id     uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  id          text        not null,
  rev         integer     not null check (rev >= 1),
  device_id   text        not null,
  doc         jsonb       not null,
  received_at timestamptz not null default now(),
  primary key (user_id, id, rev),
  constraint program_doc_matches check (
    doc ->> 'schema' = 'trener.program/1'
    and doc ->> 'id' = id
    and (doc ->> 'rev')::int = rev
    and doc ->> 'user_id' = user_id::text
  )
);
create index if not exists program_revisions_received on public.program_revisions (user_id, received_at);

alter table public.program_revisions enable row level security;
drop policy if exists "programy: odczyt własnych" on public.program_revisions;
create policy "programy: odczyt własnych" on public.program_revisions
  for select to authenticated using (user_id = auth.uid());
drop policy if exists "programy: dopisywanie własnych" on public.program_revisions;
create policy "programy: dopisywanie własnych" on public.program_revisions
  for insert to authenticated with check (user_id = auth.uid());

-- Uprawnienia: tylko odczyt i dopisywanie. Anonimowi nie mają dostępu.
revoke all on public.session_revisions, public.program_revisions, public.session_latest from anon;
-- Supabase domyślnie nadaje wszystko nowym tabelom i widokom — zabieramy i dajemy tylko to, co potrzebne.
revoke all on public.session_revisions, public.program_revisions, public.session_latest from authenticated;
grant select, insert on public.session_revisions, public.program_revisions to authenticated;
grant select on public.session_latest to authenticated;
