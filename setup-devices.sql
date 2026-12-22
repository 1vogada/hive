-- Your devices (list, sign out, erase), deleting an account, and notifications while Hive is closed.
-- Run this in the Supabase SQL editor once, after every other setup file, setup-hardening-2.sql included. Safe to run
-- more than once. It only ADDS things: nothing another setup file makes is replaced, so nothing else has to be run
-- again after it, and running any older file again doesn't undo it. See docs/devices.md, docs/delete-account.md and
-- docs/push.md.
--
--   (a) hive_sessions gets an id, "last seen" and the device's name, sealed with the account's vault key (this
--       database can't read it); hive_device_put, hive_devices
--   (b) hive_device_out signs a device out from another one. The device finds out why with hive_device_why; an "erase
--       everything there too" order is sealed with the vault key as well, so nobody without the password can give one,
--       this database included
--   (c) hive_delete_account: the password once more, then the account and everything saved in it is gone
--   (d) push subscriptions in hive_private: a push address and opaque tags, not tied to an account or a server. Only
--       the Edge Function "push" (supabase/functions/push, service_role) reads them
--
-- Undo: drop the functions below, the tables hive_private.hive_device_outs, hive_push_subs and hive_push_key, and the
-- three columns.

do $$
begin
  if to_regclass('public.hive_sessions') is null or to_regprocedure('public.hive__check_auth(text)') is null then
    raise exception 'Run setup-accounts.sql and setup-accounts-v2.sql first.';
  end if;
  if to_regprocedure('hive_private.hive__rl(text, int, int, bigint, bigint)') is null then
    raise exception 'Run setup-hardening-2.sql first.';
  end if;
end $$;


-- (a) the devices an account is signed in on ------------------------------------------------------------------
alter table public.hive_sessions add column if not exists id      uuid not null default gen_random_uuid();
alter table public.hive_sessions add column if not exists seen_at timestamptz;
alter table public.hive_sessions add column if not exists label   jsonb;
create unique index if not exists hive_sessions_id_idx on public.hive_sessions (id);

-- sealed things a device leaves here: {vid, iv, ct}, small
create or replace function public.hive__check_sealed(p jsonb, p_max int) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p is not null and (jsonb_typeof(p) <> 'object' or octet_length(p::text) > p_max
      or jsonb_typeof(p -> 'iv') is distinct from 'string' or jsonb_typeof(p -> 'ct') is distinct from 'string') then
    raise exception 'Bad device data.';
  end if;
end $$;

-- this device was here just now, and its (sealed) name; returns its id
create or replace function public.hive_device_put(p_token text, p_label jsonb default null) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id  uuid := public.hive__need_user(p_token);
  v_dev uuid;
begin
  perform public.hive__check_sealed(p_label, 1024);
  update public.hive_sessions set seen_at = now(), label = coalesce(p_label, label)
   where user_id = v_id and token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
   returning id into v_dev;
  return json_build_object('id', v_dev);
end $$;

-- every device signed in to this account, newest sign-in first
create or replace function public.hive_devices(p_token text) returns json
language plpgsql stable security definer set search_path = '' as $$
declare
  v_id uuid := public.hive__need_user(p_token);
  v_me text := encode(extensions.digest(p_token, 'sha256'), 'hex');
begin
  return coalesce((select json_agg(json_build_object('id', s.id, 'at', s.created_at, 'seen', s.seen_at, 'label', s.label, 'me', s.token_hash = v_me)
                                   order by s.created_at desc)
                     from public.hive_sessions s where s.user_id = v_id and s.expires_at > now()), '[]'::json);
end $$;


-- (b) signing a device out from another one -------------------------------------------------------------------
-- which sessions were ended from another device, by the hash of their token, so the device itself can ask why
create table if not exists hive_private.hive_device_outs (
  token_hash text        primary key,
  at         timestamptz not null default now(),
  wipe       jsonb
);
alter table hive_private.hive_device_outs enable row level security;
revoke all on table hive_private.hive_device_outs from public, anon, authenticated;

-- p_id: the device (hive_devices), null: every device but this one. p_wipe: "erase everything there", sealed for that
-- one device (never for all of them at once). Returns how many were signed out.
create or replace function public.hive_device_out(p_token text, p_id uuid default null, p_wipe jsonb default null) returns int
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id uuid := public.hive__need_user(p_token);
  v_me text := encode(extensions.digest(p_token, 'sha256'), 'hex');
  n    int;
begin
  perform public.hive__check_sealed(p_wipe, 1024);
  if p_wipe is not null and p_id is null then raise exception 'Bad device data.'; end if;
  delete from hive_private.hive_device_outs where at < now() - interval '180 days';
  with gone as (
    delete from public.hive_sessions
     where user_id = v_id and token_hash <> v_me and (p_id is null or id = p_id)
     returning token_hash
  )
  insert into hive_private.hive_device_outs (token_hash, wipe) select token_hash, p_wipe from gone
    on conflict (token_hash) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- why a token stopped working: {at, wipe} when another device signed this one out, else null
create or replace function public.hive_device_why(p_token text) returns json
language sql stable security definer set search_path = '' as $$
  select json_build_object('at', o.at, 'wipe', o.wipe) from hive_private.hive_device_outs o
   where p_token ~ '^[0-9a-f]{64}$' and o.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
$$;


-- (c) deleting an account ---------------------------------------------------------------------------------------
-- Asks for the password again (as hive_change_auth does: wrong ones count and slow down). The sign-ins, saved data,
-- directory entry, notes and upload tickets go with the account's row ("on delete cascade"). The username is free again.
create or replace function public.hive_delete_account(p_token text, p_auth text) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id uuid := public.hive__need_user(p_token);
  v_ip text := hive_private.hive__ip();
  u    public.hive_users;
begin
  if v_ip is not null and hive_private.hive__rl_peek('authfail:' || v_ip, 900) >= 10 then
    perform hive_private.hive__rl_refuse('Too many wrong tries from your network. Wait 15 minutes and try again.');
  end if;
  select * into u from public.hive_users where id = v_id for update;
  if u.kdf <> 2 then
    raise exception 'This account still uses the old sign-in. Please sign in again first.';
  end if;
  if u.locked_until > now() then
    return json_build_object('error', public.hive__locked_msg(u.locked_until));
  end if;
  if u.pass_hash <> extensions.crypt(coalesce(p_auth, ''), u.pass_hash) then
    return json_build_object('error', public.hive__fail(u.id, 'The password is wrong.'));
  end if;
  delete from public.hive_users where id = u.id;
  delete from hive_private.hive_note_bytes where user_id = u.id;
  if to_regclass('public.hive_trust_log') is not null then
    delete from public.hive_trust_log where target = u.username;
    update public.hive_trust_log set by_name = '(deleted account)' where by_name = u.username;
  end if;
  return json_build_object('ok', true);
end $$;


-- (d) notifications while Hive is closed ------------------------------------------------------------------------
-- One row per browser that turned them on. id: the hash of a random secret only that browser knows. endpoint: the
-- address its browser maker gave it. tags: hashes made from server keys, which only members can work out; what they
-- stand for can't be seen here.
create table if not exists hive_private.hive_push_subs (
  id       text        primary key,
  endpoint text        not null unique,
  tags     text[]      not null,
  put_at   timestamptz not null default now(),
  last_at  timestamptz not null default '-infinity'
);
create index if not exists hive_push_subs_tags_idx on hive_private.hive_push_subs using gin (tags);
-- the key pair the pushes are signed with (made by the Edge Function the first time it runs)
create table if not exists hive_private.hive_push_key (
  one  boolean primary key default true check (one),
  pub  text  not null,
  priv jsonb not null
);
alter table hive_private.hive_push_subs enable row level security;
alter table hive_private.hive_push_key  enable row level security;
revoke all on table hive_private.hive_push_subs, hive_private.hive_push_key from public, anon, authenticated;

-- this browser's subscription; p_endpoint null: turn it off. Only the browser makers' own push servers are accepted,
-- so the Edge Function can't be pointed at anything else.
create or replace function public.hive_push_set(p_secret text, p_endpoint text default null, p_tags text[] default '{}') returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id text;
  v_ip text := hive_private.hive__ip();
begin
  if p_secret is null or p_secret !~ '^[0-9a-f]{64}$' then raise exception 'Bad push data.'; end if;
  v_id := encode(extensions.digest(p_secret, 'sha256'), 'hex');
  if p_endpoint is null then
    delete from hive_private.hive_push_subs where id = v_id;
    return;
  end if;
  if char_length(p_endpoint) > 1024 or p_endpoint !~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)+push\.apple\.com|([a-z0-9-]+\.)+notify\.windows\.com)/[!-~]+$' then
    raise exception 'This browser''s push service isn''t supported.';
  end if;
  if p_tags is null or cardinality(p_tags) > 2000 or exists (select 1 from unnest(p_tags) t where t is null or t !~ '^[A-Za-z0-9_-]{22}$') then
    raise exception 'Bad push data.';
  end if;
  if v_ip is not null and not hive_private.hive__rl('push-set:' || v_ip, 3600, 240) then
    perform hive_private.hive__rl_refuse('Too many changes from your network. Wait a while and try again.');
  end if;
  delete from hive_private.hive_push_subs where (endpoint = p_endpoint and id <> v_id) or put_at < now() - interval '90 days';
  insert into hive_private.hive_push_subs (id, endpoint, tags) values (v_id, p_endpoint, p_tags)
    on conflict (id) do update set endpoint = excluded.endpoint, tags = excluded.tags, put_at = now();
end $$;

-- for the Edge Function: who to wake for these tags. Every device at most once in 30 seconds; p_skip: the sender's own
-- tag, so their other devices stay quiet; p_ip: 60 pings a minute per address
create or replace function public.hive_push_take(p_tags text[], p_skip text, p_ip text) returns table (id text, endpoint text)
language plpgsql volatile security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if p_tags is null or cardinality(p_tags) not between 1 and 60 then return; end if;
  if p_ip is not null and not hive_private.hive__rl('push:' || p_ip, 60, 60) then return; end if;
  return query
    update hive_private.hive_push_subs s set last_at = now()
     where s.id in (select x.id from hive_private.hive_push_subs x
                     where x.tags && p_tags and x.last_at < now() - interval '30 seconds'
                       and (p_skip is null or not (x.tags @> array[p_skip]))
                     order by x.last_at limit 500 for update skip locked)
    returning s.id, s.endpoint;
end $$;
-- the public half of the signing key, null until the Edge Function has run once: whether pushes work here at all
create or replace function public.hive_push_info() returns text
language sql stable security definer set search_path = '' as $$ select pub from hive_private.hive_push_key $$;
-- a push address that is gone (the browser was removed, or notifications turned off there)
create or replace function public.hive_push_drop(p_ids text[]) returns void
language sql volatile security definer set search_path = '' as $$
  delete from hive_private.hive_push_subs where id = any(p_ids)
$$;
-- the signing key: the stored one, or this one when there is none yet
create or replace function public.hive_push_keys(p_pub text default null, p_priv jsonb default null) returns json
language plpgsql volatile security definer set search_path = '' as $$
begin
  if p_pub is not null and p_priv is not null then
    insert into hive_private.hive_push_key (pub, priv) values (p_pub, p_priv) on conflict (one) do nothing;
  end if;
  return (select json_build_object('pub', k.pub, 'priv', k.priv) from hive_private.hive_push_key k);
end $$;


-- ---------- who may call what ----------
revoke all on function
  public.hive__check_sealed(jsonb, int), public.hive_device_put(text, jsonb), public.hive_devices(text),
  public.hive_device_out(text, uuid, jsonb), public.hive_device_why(text), public.hive_delete_account(text, text),
  public.hive_push_set(text, text, text[]), public.hive_push_take(text[], text, text), public.hive_push_drop(text[]),
  public.hive_push_keys(text, jsonb), public.hive_push_info()
from public, anon, authenticated;
grant execute on function
  public.hive_device_put(text, jsonb), public.hive_devices(text), public.hive_device_out(text, uuid, jsonb),
  public.hive_device_why(text), public.hive_delete_account(text, text), public.hive_push_set(text, text, text[]),
  public.hive_push_info()
to anon;
grant execute on function
  public.hive_push_take(text[], text, text), public.hive_push_drop(text[]), public.hive_push_keys(text, jsonb)
to service_role;

notify pgrst, 'reload schema';

-- check: should say 7
select count(*) as should_be_7 from pg_catalog.pg_proc p
 where p.pronamespace = 'public'::regnamespace and pg_catalog.has_function_privilege('anon', p.oid, 'execute')
   and p.proname in ('hive_device_put', 'hive_devices', 'hive_device_out', 'hive_device_why', 'hive_delete_account', 'hive_push_set', 'hive_push_info');
