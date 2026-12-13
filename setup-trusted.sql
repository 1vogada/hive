-- Hive: trusted accounts and Hive managers.
-- Run this in the Supabase SQL editor AFTER every other setup file except setup-hardening-2.sql (it replaces
-- hive_set, hive__put, hive_note_put and hive_dir_lookup with versions that know about trusted accounts), then run
-- setup-hardening-2.sql again: that one always runs last. Run this AGAIN whenever you re-run
-- setup-accounts-v2.sql, setup-notes.sql or setup-friends.sql. Safe to run more than once: columns and tables are
-- only added when missing, nothing is emptied (12 Dec 2026: the old public.hive__big_ok is dropped, see below).
--
-- What it adds:
--   * hive_users.manager: a Hive manager. Only this SQL editor makes one (no function can):
--       update public.hive_users set manager = true where username = 'your-username';
--   * hive_users.trusted: a trusted account. Only managers can turn it on or off, from the app
--     (Settings menu > Trusted accounts), through hive_mgr_set_trusted. Every change is logged in hive_trust_log.
--     Managers count as trusted themselves.
--   * Bigger limits for trusted accounts. Nothing is unlimited, every one still has a hard cap:
--                                          normal              trusted
--       file size (messages, notes)        10 MB               50 MB (bucket "hive-big", see below)
--       big files                          none                60 per hour, 400 per day, 2 GB per day
--       saved settings per account         20 keys x 256 KB    60 keys x 1 MB
--       notes to self                      10 000, 60/minute   100 000, 300/minute
--       username lookups                   30 per 10 min,      150 per 10 min, 1000 per day
--                                          200 per day
--     Message flood limits stay as they are: messages carry no account (they're end-to-end encrypted and
--     anonymous to the server), so the server can't tell a trusted sender apart.
--   * Big files: a second bucket "hive-big" (50 MB per file; the Supabase Free plan allows 50 MB at most, raise
--     file_size_limit below on Pro if you want). The public key can only add a file there with a one-time
--     upload ticket that hive_big_ticket hands to trusted accounts: the file name starts with the ticket,
--     a ticket works for one file and for 30 minutes.
--
-- Undo: drop policy "hive big upload" on storage.objects;
--       drop function public.hive_my_flags(text), public.hive_mgr_users(text, text),
--         public.hive_mgr_set_trusted(text, text, boolean), public.hive_big_ticket(text), hive_private.hive__big_ok(text),
--         public.hive__trusted(uuid), public.hive__lim(uuid, bigint, bigint);
--       drop table public.hive_trust_log, public.hive_upload_tickets;
--       then re-run setup-accounts-v2.sql, setup-notes.sql and setup-friends.sql (their normal versions).

create extension if not exists pgcrypto with schema extensions;

-- The upload rule for "hive-big" lives in schema hive_private (also used by setup-hardening-2.sql), which the API
-- doesn't serve: storage policies can call it, the public key can't call it as /rpc/... (12 Dec 2026: it was in
-- "public" before, where anyone could call it and mark a ticket used without uploading anything).
create schema if not exists hive_private;
revoke all on schema hive_private from public;
grant usage on schema hive_private to anon, authenticated, service_role;

-- ---------- tables ----------
alter table public.hive_users add column if not exists manager    boolean not null default false;
alter table public.hive_users add column if not exists trusted    boolean not null default false;
alter table public.hive_users add column if not exists trusted_by text;
alter table public.hive_users add column if not exists trusted_at timestamptz;

-- who changed whose trust, when (usernames as they were then)
create table if not exists public.hive_trust_log (
  id      bigint      generated always as identity primary key,
  at      timestamptz not null default now(),
  by_user uuid        references public.hive_users (id) on delete set null,
  by_name text        not null,
  target  text        not null,
  trusted boolean     not null
);
create index if not exists hive_trust_log_by_idx on public.hive_trust_log (by_user, at);

-- one-time upload tickets for the "hive-big" bucket
create table if not exists public.hive_upload_tickets (
  ticket     text        primary key check (ticket ~ '^[0-9a-f]{32}$'),
  user_id    uuid        not null references public.hive_users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 minutes',
  used_at    timestamptz
);
create index if not exists hive_upload_tickets_user_idx on public.hive_upload_tickets (user_id, created_at);

alter table public.hive_trust_log      enable row level security;
alter table public.hive_upload_tickets enable row level security;
-- no policies on purpose: only the functions below (running as their owner) can read or write
revoke all on table public.hive_trust_log, public.hive_upload_tickets from public, anon, authenticated;

-- ---------- internal helpers ----------
create or replace function public.hive__trusted(p_user uuid) returns boolean
language sql stable set search_path = '' as $$
  select coalesce((select trusted or manager from public.hive_users where id = p_user), false)
$$;

-- the normal limit, or the trusted one for a trusted account
create or replace function public.hive__lim(p_user uuid, p_normal bigint, p_trusted bigint) returns bigint
language sql stable set search_path = '' as $$
  select case when public.hive__trusted(p_user) then p_trusted else p_normal end
$$;

create or replace function public.hive__need_manager(p_token text) returns uuid
language plpgsql stable set search_path = '' as $$
declare
  v uuid := public.hive__need_user(p_token);
begin
  if not coalesce((select manager from public.hive_users where id = v), false) then
    raise exception 'Only Hive managers can do that.' using errcode = '42501';
  end if;
  return v;
end $$;

-- ---------- trusted-aware versions of older functions ----------

-- setup-accounts-v2.sql's hive__put: 20 keys x 256 KB, trusted 60 keys x 1 MB
create or replace function public.hive__put(p_user uuid, p_key text, p_value jsonb) returns void
language plpgsql volatile set search_path = '' as $$
declare
  v_max bigint := public.hive__lim(p_user, 262144, 1048576);
begin
  if p_value is null then return; end if;
  if octet_length(p_value::text) > v_max then
    raise exception 'That is too much data to save (% KB at most).', v_max / 1024;
  end if;
  if not exists (select 1 from public.hive_user_data where user_id = p_user and key = p_key)
     and (select count(*) from public.hive_user_data where user_id = p_user) >= public.hive__lim(p_user, 20, 60) then
    raise exception 'Too many saved settings for this account.';
  end if;
  insert into public.hive_user_data (user_id, key, value, updated_at)
    values (p_user, p_key, p_value, now())
    on conflict (user_id, key) do update set value = excluded.value, updated_at = excluded.updated_at;
end $$;

-- setup-accounts-v2.sql's hive_set (the vault guard included), same limits as hive__put
create or replace function public.hive_set(p_token text, p_key text, p_value jsonb) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id uuid := public.hive__need_user(p_token);
begin
  if p_key is null or p_key !~ '^[a-z0-9_-]{1,40}$' then raise exception 'Bad key.'; end if;
  if p_key = 'vault' then raise exception 'The vault can only change together with your password.'; end if;
  if p_value is null then raise exception 'No value.'; end if;
  perform public.hive__put(v_id, p_key, p_value);
end $$;

-- setup-notes.sql's hive_note_put: 10 000 notes and 60 a minute, trusted 100 000 and 300 a minute
create or replace function public.hive_note_put(p_token text, p_id uuid, p_body jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id uuid := public.hive__need_user(p_token);
  v_max bigint := public.hive__lim(v_id, 10000, 100000);
  v_rate bigint := public.hive__lim(v_id, 60, 300);
  r record;
begin
  if p_id is null then raise exception 'Bad note.'; end if;
  perform public.hive__check_note(p_body);
  if not exists (select 1 from public.hive_notes where user_id = v_id and id = p_id) then
    if (select count(*) from public.hive_notes where user_id = v_id) >= v_max then
      raise exception 'You have too many notes (% at most). Delete some first.', v_max;
    end if;
    if (select count(*) from public.hive_notes where user_id = v_id and created_at > now() - interval '1 minute') >= v_rate then
      raise exception 'Slow down: at most % notes a minute.', v_rate;
    end if;
  end if;
  insert into public.hive_notes (user_id, id, body) values (v_id, p_id, p_body)
    on conflict (user_id, id) do update set body = excluded.body, updated_at = now()
    returning created_at, updated_at into r;
  return jsonb_build_object('at', r.created_at, 'up', r.updated_at);
end $$;

-- setup-friends.sql's hive_dir_lookup: 30 per 10 minutes and 200 a day, trusted 150 and 1000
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
  if (select count(*) from public.hive_dir_lookups where user_id = v_id and at > now() - interval '10 minutes') >= public.hive__lim(v_id, 30, 150)
     or (select count(*) from public.hive_dir_lookups where user_id = v_id) >= public.hive__lim(v_id, 200, 1000) then
    raise exception 'Too many username lookups. Wait a few minutes and try again.';
  end if;
  insert into public.hive_dir_lookups (user_id) values (v_id);
  select d.card into v_card
    from public.hive_directory d join public.hive_users u on u.id = d.user_id
   where u.username = v_name and d.open;
  -- a miss returns null instead of raising (raising would roll back the insert above)
  return v_card;
end $$;

-- ---------- functions the app calls ----------

-- {manager, trusted} for the signed-in account, or null when the token is unknown or expired
create or replace function public.hive_my_flags(p_token text) returns json
language plpgsql stable security definer set search_path = '' as $$
declare
  v_id uuid := public.hive__session_user(p_token);
begin
  if v_id is null then return null; end if;
  return (select json_build_object('manager', manager, 'trusted', trusted or manager) from public.hive_users where id = v_id);
end $$;

-- Managers only. p_query empty: every trusted account and manager. Otherwise usernames starting with p_query.
-- [{username, trusted, manager, by, at}] (at most 200)
create or replace function public.hive_mgr_users(p_token text, p_query text) returns json
language plpgsql stable security definer set search_path = '' as $$
declare
  v_id uuid := public.hive__need_manager(p_token);
  v_q  text := lower(btrim(coalesce(p_query, '')));
begin
  if v_q <> '' and v_q !~ '^[a-z0-9_.-]{1,24}$' then return '[]'::json; end if;
  return coalesce((select json_agg(json_build_object('username', u.username, 'trusted', u.trusted, 'manager', u.manager,
                                                     'by', u.trusted_by, 'at', u.trusted_at) order by u.username)
    from (select * from public.hive_users
           where case when v_q = '' then trusted or manager
                      else left(username, char_length(v_q)) = v_q end
           order by username limit 200) u), '[]'::json);
end $$;

-- Managers only: turn trusted on or off for an account. Returns {username, trusted}.
-- At most 200 changes per manager per hour. A manager's own flag is left alone (managers are always trusted).
create or replace function public.hive_mgr_set_trusted(p_token text, p_username text, p_on boolean) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id   uuid := public.hive__need_manager(p_token);
  v_me   text := (select username from public.hive_users where id = v_id);
  v_name text := lower(btrim(coalesce(p_username, '')));
  u record;
begin
  if p_on is null then raise exception 'Say on or off.'; end if;
  select id, username, manager into u from public.hive_users where username = v_name for update;
  if u.id is null then raise exception 'There is no account called %.', v_name; end if;
  if u.manager then raise exception '% is a Hive manager, and managers are always trusted.', u.username; end if;
  if (select count(*) from public.hive_trust_log where by_user = v_id and at > now() - interval '1 hour') >= 200 then
    raise exception 'That is a lot of changes: wait a while and try again.';
  end if;
  update public.hive_users
     set trusted = p_on, trusted_by = case when p_on then v_me end, trusted_at = case when p_on then now() end
   where id = u.id;
  insert into public.hive_trust_log (by_user, by_name, target, trusted) values (v_id, v_me, u.username, p_on);
  delete from public.hive_trust_log where at < now() - interval '1 year';
  return json_build_object('username', u.username, 'trusted', p_on);
end $$;

-- Trusted accounts only: a one-time ticket for one file in the "hive-big" bucket, good for 30 minutes.
-- Upload it as <folder>/<ticket>-<anything>. Returns {ticket, max} (max: bytes per file).
create or replace function public.hive_big_ticket(p_token text) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id uuid := public.hive__need_user(p_token);
  t    text := encode(extensions.gen_random_bytes(16), 'hex');
  v_bytes bigint;
begin
  if not public.hive__trusted(v_id) then
    raise exception 'Files over 10 MB are only for trusted accounts.' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('hive-big:' || v_id::text, 0));
  delete from public.hive_upload_tickets where created_at < now() - interval '2 days';
  if (select count(*) from public.hive_upload_tickets where user_id = v_id and created_at > now() - interval '1 hour') >= 60
     or (select count(*) from public.hive_upload_tickets where user_id = v_id and created_at > now() - interval '1 day') >= 400 then
    raise exception 'Too many big files for now. Wait a while and try again.';
  end if;
  -- bytes today: used tickets count their file's size, tickets still open count as a full file (12 Dec 2026: before,
  -- only used ones counted, so taking 60 tickets first and uploading afterwards got past the 2 GB)
  select coalesce(sum(case
           when k.used_at is null then 52428800
           else coalesce((select (o.metadata ->> 'size')::bigint from storage.objects o
                           where o.bucket_id = 'hive-big' and split_part(o.name, '/', 2) like k.ticket || '-%' limit 1), 0)
         end), 0) into v_bytes
    from public.hive_upload_tickets k
   where k.user_id = v_id and k.created_at > now() - interval '1 day'
     and (k.used_at is not null or k.expires_at > now());
  if v_bytes >= 2147483648 then
    raise exception 'You have uploaded 2 GB of big files today. Wait a while and try again.';
  end if;
  insert into public.hive_upload_tickets (ticket, user_id) values (t, v_id);
  return json_build_object('ticket', t, 'max', (select coalesce(file_size_limit, 52428800) from storage.buckets where id = 'hive-big'));
end $$;

-- the "hive-big" upload rule: <64 hex folder>/<ticket>-<name>, the ticket unused, not expired, its account still trusted.
-- Marks the ticket used (only sticks when the upload goes through: a failed one rolls back).
create or replace function hive_private.hive__big_ok(p_name text) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare
  t text;
  k record;
begin
  if p_name is null or p_name !~ '^[0-9a-f]{64}/[0-9a-f]{32}-[A-Za-z0-9_-]{4,31}$' then return false; end if;
  t := left(split_part(p_name, '/', 2), 32);
  select * into k from public.hive_upload_tickets where ticket = t for update;
  if k.ticket is null or k.used_at is not null or k.expires_at < now() or not public.hive__trusted(k.user_id) then return false; end if;
  if exists (select 1 from storage.objects o where o.bucket_id = 'hive-big' and split_part(o.name, '/', 2) like t || '-%') then
    return false;
  end if;
  update public.hive_upload_tickets set used_at = now() where ticket = t;
  return true;
end $$;

-- ---------- the big files bucket ----------
-- Only content types a browser won't run as a page (the bucket is public; the app always uploads
-- application/octet-stream and keeps the real type inside the message). Same list as setup-hardening-2.sql's.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('hive-big', 'hive-big', true, 52428800,  -- 50 MB per file (the Free plan's most)
        array['application/octet-stream', 'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif',
              'audio/*', 'video/*', 'application/pdf', 'text/plain'])
on conflict (id) do update set public = true, file_size_limit = 52428800, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "hive big upload" on storage.objects;
create policy "hive big upload" on storage.objects
  for insert to anon
  with check (bucket_id = 'hive-big' and hive_private.hive__big_ok(name));
-- the old place of the upload rule (before 12 Dec 2026), callable through the API
drop function if exists public.hive__big_ok(text);

-- ---------- who may call what ----------
revoke all on function
  public.hive__trusted(uuid), public.hive__lim(uuid, bigint, bigint), public.hive__need_manager(text),
  public.hive__put(uuid, text, jsonb), public.hive_set(text, text, jsonb), public.hive_note_put(text, uuid, jsonb),
  public.hive_dir_lookup(text, text), public.hive_my_flags(text), public.hive_mgr_users(text, text),
  public.hive_mgr_set_trusted(text, text, boolean), public.hive_big_ticket(text), hive_private.hive__big_ok(text)
from public, anon, authenticated;
grant execute on function
  public.hive_set(text, text, jsonb), public.hive_note_put(text, uuid, jsonb), public.hive_dir_lookup(text, text),
  public.hive_my_flags(text), public.hive_mgr_users(text, text), public.hive_mgr_set_trusted(text, text, boolean),
  public.hive_big_ticket(text)
to anon;
-- the upload rule runs as whoever uploads (not through the API: hive_private isn't served)
grant execute on function hive_private.hive__big_ok(text) to anon, authenticated;
