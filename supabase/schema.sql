-- Trener — notatnik: schemat synchronizacji (Supabase / Postgres).
-- Uruchom raz w Supabase: SQL Editor → New query → wklej całość → Run.
--
-- Zasady (kontrakt K4): dokument wysyłany w całości, każda zmiana = nowa rewizja.
-- Serwer trzyma WSZYSTKIE rewizje. Brak UPDATE i DELETE dla użytkowników: historia jest nienaruszalna.
-- Izolacja kont (R5): każdy widzi i dopisuje wyłącznie własne wiersze (RLS).

-- ---------- sesje: trener.session/1–3 ----------
create table if not exists public.session_revisions (
  user_id     uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  id          uuid        not null,
  rev         integer     not null check (rev >= 1),
  device_id   text        not null,
  doc         jsonb       not null,
  received_at timestamptz not null default now(),
  primary key (user_id, id, rev),
  constraint session_doc_matches check (
    doc ->> 'schema' in ('trener.session/1', 'trener.session/2', 'trener.session/3')
    and doc ->> 'id' = id::text
    and (doc ->> 'rev')::int = rev
    and doc ->> 'user_id' = user_id::text
  )
);
create index if not exists session_revisions_received on public.session_revisions (user_id, received_at);
-- migracja dla bazy założonej wcześniej (/2: iteracja 10, /3: pominięta seria; idempotentna)
alter table public.session_revisions drop constraint if exists session_doc_matches;
alter table public.session_revisions add constraint session_doc_matches check (
  doc ->> 'schema' in ('trener.session/1', 'trener.session/2', 'trener.session/3')
  and doc ->> 'id' = id::text
  and (doc ->> 'rev')::int = rev
  and doc ->> 'user_id' = user_id::text
);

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

-- ---------- programy: trener.program/1 i /2 (iteracja 8) ----------
create table if not exists public.program_revisions (
  user_id     uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  id          text        not null,
  rev         integer     not null check (rev >= 1),
  device_id   text        not null,
  doc         jsonb       not null,
  received_at timestamptz not null default now(),
  primary key (user_id, id, rev),
  constraint program_doc_matches check (
    doc ->> 'schema' in ('trener.program/1', 'trener.program/2')
    and doc ->> 'id' = id
    and (doc ->> 'rev')::int = rev
    and doc ->> 'user_id' = user_id::text
  )
);
create index if not exists program_revisions_received on public.program_revisions (user_id, received_at);
-- migracja /1 → /2 dla bazy założonej wcześniej (idempotentna)
alter table public.program_revisions drop constraint if exists program_doc_matches;
alter table public.program_revisions add constraint program_doc_matches check (
  doc ->> 'schema' in ('trener.program/1', 'trener.program/2')
  and doc ->> 'id' = id
  and (doc ->> 'rev')::int = rev
  and doc ->> 'user_id' = user_id::text
);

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

-- ---------- ćwiczenia: trener.exercise/1 i /2 (dodane 2026-12-18) ----------
create table if not exists public.exercise_revisions (
  user_id     uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  id          text        not null,
  rev         integer     not null check (rev >= 1),
  device_id   text        not null,
  doc         jsonb       not null,
  received_at timestamptz not null default now(),
  primary key (user_id, id, rev),
  constraint exercise_doc_matches check (
    doc ->> 'schema' in ('trener.exercise/1', 'trener.exercise/2', 'trener.exercise/3')
    and doc ->> 'id' = id
    and (doc ->> 'rev')::int = rev
    and doc ->> 'user_id' = user_id::text
  )
);
-- migracja /1 → /2 dla bazy założonej wcześniej (idempotentna)
alter table public.exercise_revisions drop constraint if exists exercise_doc_matches;
alter table public.exercise_revisions add constraint exercise_doc_matches check (
  doc ->> 'schema' in ('trener.exercise/1', 'trener.exercise/2', 'trener.exercise/3')
  and doc ->> 'id' = id
  and (doc ->> 'rev')::int = rev
  and doc ->> 'user_id' = user_id::text
);
create index if not exists exercise_revisions_received on public.exercise_revisions (user_id, received_at);

alter table public.exercise_revisions enable row level security;
drop policy if exists "ćwiczenia: odczyt własnych" on public.exercise_revisions;
create policy "ćwiczenia: odczyt własnych" on public.exercise_revisions
  for select to authenticated using (user_id = auth.uid());
drop policy if exists "ćwiczenia: dopisywanie własnych" on public.exercise_revisions;
create policy "ćwiczenia: dopisywanie własnych" on public.exercise_revisions
  for insert to authenticated with check (user_id = auth.uid());

create or replace view public.exercise_latest with (security_invoker = true) as
  select distinct on (user_id, id) user_id, id, rev, device_id, doc, received_at
  from public.exercise_revisions
  order by user_id, id, rev desc;

revoke all on public.exercise_revisions, public.exercise_latest from anon, authenticated;
grant select, insert on public.exercise_revisions to authenticated;
grant select on public.exercise_latest to authenticated;

-- ---------- pomiary ciała: trener.measurement/1 (dodane 2026-12-18, iteracja 6) ----------
create table if not exists public.measurement_revisions (
  user_id     uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  id          text        not null,
  rev         integer     not null check (rev >= 1),
  device_id   text        not null,
  doc         jsonb       not null,
  received_at timestamptz not null default now(),
  primary key (user_id, id, rev),
  constraint measurement_doc_matches check (
    doc ->> 'schema' = 'trener.measurement/1'
    and doc ->> 'id' = id
    and (doc ->> 'rev')::int = rev
    and doc ->> 'user_id' = user_id::text
  )
);
create index if not exists measurement_revisions_received on public.measurement_revisions (user_id, received_at);

alter table public.measurement_revisions enable row level security;
drop policy if exists "pomiary: odczyt własnych" on public.measurement_revisions;
create policy "pomiary: odczyt własnych" on public.measurement_revisions
  for select to authenticated using (user_id = auth.uid());
drop policy if exists "pomiary: dopisywanie własnych" on public.measurement_revisions;
create policy "pomiary: dopisywanie własnych" on public.measurement_revisions
  for insert to authenticated with check (user_id = auth.uid());

create or replace view public.measurement_latest with (security_invoker = true) as
  select distinct on (user_id, id) user_id, id, rev, device_id, doc, received_at
  from public.measurement_revisions
  order by user_id, id, rev desc;

revoke all on public.measurement_revisions, public.measurement_latest from anon, authenticated;
grant select, insert on public.measurement_revisions to authenticated;
grant select on public.measurement_latest to authenticated;

-- ---------- fazy: trener.phase/1 (iteracja 7) ----------
create table if not exists public.phase_revisions (
  user_id     uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  id          text        not null,
  rev         integer     not null check (rev >= 1),
  device_id   text        not null,
  doc         jsonb       not null,
  received_at timestamptz not null default now(),
  primary key (user_id, id, rev),
  constraint phase_doc_matches check (
    doc ->> 'schema' = 'trener.phase/1'
    and doc ->> 'id' = id
    and (doc ->> 'rev')::int = rev
    and doc ->> 'user_id' = user_id::text
  )
);
create index if not exists phase_revisions_received on public.phase_revisions (user_id, received_at);

alter table public.phase_revisions enable row level security;
drop policy if exists "fazy: odczyt własnych" on public.phase_revisions;
create policy "fazy: odczyt własnych" on public.phase_revisions
  for select to authenticated using (user_id = auth.uid());
drop policy if exists "fazy: dopisywanie własnych" on public.phase_revisions;
create policy "fazy: dopisywanie własnych" on public.phase_revisions
  for insert to authenticated with check (user_id = auth.uid());

create or replace view public.phase_latest with (security_invoker = true) as
  select distinct on (user_id, id) user_id, id, rev, device_id, doc, received_at
  from public.phase_revisions
  order by user_id, id, rev desc;

revoke all on public.phase_revisions, public.phase_latest from anon, authenticated;
grant select, insert on public.phase_revisions to authenticated;
grant select on public.phase_latest to authenticated;

-- ---------- zakładanie kont: tylko z kodem zaproszenia ----------
-- Rejestracja jest włączona (Authentication → Sign In / Providers), potwierdzanie e-mailem wyłączone.
-- Aplikacja wysyła kod w metadanych (options.data.invite); bez ważnego kodu serwer odrzuca założenie konta.
-- Uwaga: dotyczy też „Add user” w panelu — konto ręcznie zakłada się przez aplikację z kodem.
create schema if not exists private;
revoke all on schema private from anon, authenticated;

create table if not exists private.invite_codes (
  code       text primary key,
  uses_left  integer not null check (uses_left >= 0),
  note       text,
  created_at timestamptz not null default now()
);
alter table private.invite_codes enable row level security;

create or replace function private.check_invite() returns trigger
language plpgsql security definer set search_path = '' as $$
declare c text := upper(trim(coalesce(new.raw_user_meta_data ->> 'invite', '')));
begin
  update private.invite_codes set uses_left = uses_left - 1 where code = c and uses_left > 0;
  if not found then
    raise exception 'INVITE_INVALID' using errcode = 'P0001';
  end if;
  new.raw_user_meta_data := new.raw_user_meta_data - 'invite';
  return new;
end $$;

drop trigger if exists require_invite on auth.users;
create trigger require_invite before insert on auth.users
  for each row execute function private.check_invite();

-- Nowy kod (SQL Editor):
--   insert into private.invite_codes (code, uses_left, note)
--   values (upper(substr(md5(gen_random_uuid()::text), 1, 8)), 1, 'dla kogo') returning code;
-- Stan kodów: select * from private.invite_codes;
