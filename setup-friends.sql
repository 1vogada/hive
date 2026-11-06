-- Hive friends: a username directory, so people can add each other by account username.
-- Run this in the Supabase SQL editor AFTER setup-accounts.sql and setup-accounts-v2.sql.
-- Safe to run more than once: tables are only created when missing, functions are replaced.
-- Without it the app keeps working: adding a friend by username says "Server setup needed",
-- adding someone from a server you share and direct messages work as before.
--
-- Everything else about friends and direct messages needs no new SQL:
--   * friend requests, accepts and "I started a DM with you" are rows in public.messages, in the
--     recipient's inbox room (an id derived from their ECDH public key), sealed to that key and
--     signed: the database only sees ciphertext under an opaque id;
--   * a 1-on-1 DM is a protected server (setup-servers.sql's hive_servers / hive_post) at key
--     version 0, registered by whichever of the two opens it first, with tokens both derive from
--     their shared secret: the database takes its rows from nobody else;
--   * a group DM is an ordinary protected server (kicks change the key).
--
-- What this file adds:
--   hive_directory     one row per account that published its card: the account's identity keys
--                      {v, u: username, uid, pk: signing public key, ek: ECDH public key, ts, sig},
--                      signed in the browser with the identity's private key (so the app can check
--                      that the keys belong together), and whether the account takes friend requests
--                      from people who only know its username ("open").
--   hive_dir_lookups   who looked something up when (for the rate limit), kept for a day.
--
-- What the database (and whoever runs it) learns: which accounts published a card, their public
-- keys and whether they are open, and who looked up which username when (the lookups table keeps
-- the asker and the time, not the name asked for). It never sees friend lists, requests or messages.
-- The operator COULD hand out a fake card (their own keys under your name): the app shows a
-- safety number on every profile card; compare it in person when it matters.
--
-- Enumeration: only signed-in accounts may look up (30 lookups per 10 minutes, 200 per day each),
-- an unknown username and an account that isn't open give the same answer, and a card only holds
-- public keys. Signing up still says "That username is taken", as before.
--
-- Same style as the other setup files: RLS on and no policies (the public key can't touch the
-- tables), SECURITY DEFINER functions with an empty search_path, readable errors.

create extension if not exists pgcrypto with schema extensions;

-- ---------- tables ----------
create table if not exists public.hive_directory (
  user_id    uuid primary key references public.hive_users (id) on delete cascade,
  card       jsonb not null check (jsonb_typeof(card) = 'object' and octet_length(card::text) <= 2048),
  open       boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.hive_dir_lookups (
  user_id uuid not null references public.hive_users (id) on delete cascade,
  at      timestamptz not null default now()
);
create index if not exists hive_dir_lookups_user_idx on public.hive_dir_lookups (user_id, at);

alter table public.hive_directory   enable row level security;
alter table public.hive_dir_lookups enable row level security;
revoke all on table public.hive_directory, public.hive_dir_lookups from public, anon, authenticated;


-- ---------- functions the app calls ----------

-- Publishes (or replaces) this account's card. p_card must name this account's username and carry
-- well-formed keys; the signature is checked by the people who look it up (Postgres has no P-256).
-- p_open: whether people who only know the username may get the card. Returns {ok: true}.
create or replace function public.hive_dir_publish(p_token text, p_card jsonb, p_open boolean) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id   uuid := public.hive__need_user(p_token);
  v_name text;
begin
  select username into v_name from public.hive_users where id = v_id;
  if p_card is null or jsonb_typeof(p_card) <> 'object' or octet_length(p_card::text) > 2048
     or p_card ->> 'u' is distinct from v_name
     or coalesce(p_card ->> 'uid', '') !~ '^[A-Za-z0-9_-]{22}$'
     or coalesce(p_card ->> 'pk', '')  !~ '^[A-Za-z0-9_-]{87}$'
     or coalesce(p_card ->> 'ek', '')  !~ '^[A-Za-z0-9_-]{87}$'
     or coalesce(p_card ->> 'sig', '') !~ '^[A-Za-z0-9_-]{40,200}$' then
    raise exception 'Bad directory card. This needs the newest version of Hive, please reload the page.';
  end if;
  if exists (select 1 from public.hive_directory where user_id = v_id and updated_at > now() - interval '2 seconds') then
    raise exception 'Too many changes at once. Wait a moment and try again.';
  end if;
  insert into public.hive_directory (user_id, card, open, updated_at)
    values (v_id, p_card, coalesce(p_open, false), now())
    on conflict (user_id) do update set card = excluded.card, open = excluded.open, updated_at = excluded.updated_at;
  return json_build_object('ok', true);
end $$;

-- Takes this account's card out of the directory. Returns {ok: true}.
create or replace function public.hive_dir_unpublish(p_token text) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id uuid := public.hive__need_user(p_token);
begin
  delete from public.hive_directory where user_id = v_id;
  return json_build_object('ok', true);
end $$;

-- The card of an open account by username (exactly, any case), for a signed-in account.
-- At most 30 lookups per 10 minutes and 200 per day per account. Unknown and closed usernames
-- get the same error, so a lookup can't tell them apart.
create or replace function public.hive_dir_lookup(p_token text, p_username text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id   uuid := public.hive__need_user(p_token);
  v_name text := lower(btrim(coalesce(p_username, '')));
  v_card jsonb;
begin
  if v_name !~ '^[a-z0-9_.-]{3,24}$' then
    raise exception 'Usernames are 3 to 24 characters: letters, numbers, dot, dash or underscore.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('hive-dir:' || v_id::text, 0));
  delete from public.hive_dir_lookups where user_id = v_id and at < now() - interval '1 day';
  if (select count(*) from public.hive_dir_lookups where user_id = v_id and at > now() - interval '10 minutes') >= 30
     or (select count(*) from public.hive_dir_lookups where user_id = v_id) >= 200 then
    raise exception 'Too many username lookups. Wait a few minutes and try again.';
  end if;
  insert into public.hive_dir_lookups (user_id) values (v_id);
  select d.card into v_card
    from public.hive_directory d join public.hive_users u on u.id = d.user_id
   where u.username = v_name and d.open;
  if v_card is null then
    raise exception 'Nobody with that username takes friend requests by username. Check the spelling, or add them from a server you share.';
  end if;
  return v_card;
end $$;


-- ---------- who may call what ----------
revoke all on function
  public.hive_dir_publish(text, jsonb, boolean), public.hive_dir_unpublish(text), public.hive_dir_lookup(text, text)
from public, anon, authenticated;

grant execute on function
  public.hive_dir_publish(text, jsonb, boolean), public.hive_dir_unpublish(text), public.hive_dir_lookup(text, text)
to anon;

-- reset-everything.sql needs no change: deleting hive_users takes hive_directory and
-- hive_dir_lookups with it (on delete cascade).
