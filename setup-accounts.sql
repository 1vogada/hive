-- Hive accounts: username + password (no email) and one recovery code.
-- Run this in the Supabase SQL editor (Dashboard > SQL Editor > New query).
-- Safe to run more than once.
--
-- Supabase Auth isn't used (it wants an email and has no recovery codes). Instead:
--   * three tables that the public (anon) key can't touch at all (RLS on, no policies, no grants),
--   * a handful of SECURITY DEFINER functions the app calls with sb.rpc(...).
-- Passwords and recovery codes are stored only as bcrypt hashes, session tokens only as sha256.
--
-- Wrong passwords / recovery codes come back as {"error": "..."} instead of an exception,
-- because an exception would roll back the failed-try counter. Bad input (too short password,
-- taken username, expired session, ...) raises an exception with a readable message.

create extension if not exists pgcrypto with schema extensions;

-- ---------- tables ----------
create table if not exists public.hive_users (
  id            uuid        primary key default gen_random_uuid(),
  username      text        not null unique check (username ~ '^[a-z0-9_.-]{3,24}$'),
  pass_hash     text        not null,
  recovery_hash text        not null,
  failed_count  int         not null default 0,
  locked_until  timestamptz,
  created_at    timestamptz not null default now()
);

create table if not exists public.hive_sessions (
  token_hash text        primary key,              -- sha256 hex of the token, the token itself is never stored
  user_id    uuid        not null references public.hive_users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '90 days'
);
create index if not exists hive_sessions_user_idx    on public.hive_sessions (user_id);
create index if not exists hive_sessions_expires_idx on public.hive_sessions (expires_at);

create table if not exists public.hive_user_data (
  user_id    uuid        not null references public.hive_users (id) on delete cascade,
  key        text        not null check (key ~ '^[a-z0-9_-]{1,40}$'),
  value      jsonb       not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);

alter table public.hive_users     enable row level security;
alter table public.hive_sessions  enable row level security;
alter table public.hive_user_data enable row level security;
-- no policies on purpose: only the functions below (running as their owner) can read or write
revoke all on table public.hive_users, public.hive_sessions, public.hive_user_data from public, anon, authenticated;

-- ---------- internal helpers (not callable by the app) ----------

-- 16 chars from an alphabet without 0/O/1/I, as XXXX-XXXX-XXXX-XXXX (80 bits)
create or replace function public.hive__new_code() returns text
language plpgsql volatile set search_path = '' as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; -- 32 chars, so byte % 32 is unbiased
  b bytea := extensions.gen_random_bytes(16);
  s text := '';
begin
  for i in 0..15 loop
    if i > 0 and i % 4 = 0 then s := s || '-'; end if;
    s := s || substr(alphabet, (get_byte(b, i) % 32) + 1, 1);
  end loop;
  return s;
end $$;

-- recovery codes are compared without dashes/spaces and case-insensitively
create or replace function public.hive__norm_code(p_code text) returns text
language sql immutable set search_path = '' as $$
  select upper(regexp_replace(coalesce(p_code, ''), '[[:space:]-]', '', 'g'))
$$;

create or replace function public.hive__check_password(p_password text) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p_password is null or char_length(p_password) < 8 then
    raise exception 'The password needs at least 8 characters.';
  end if;
  if octet_length(p_password) > 72 then
    raise exception 'The password is too long (at most 72 bytes).';
  end if;
end $$;

-- new session for a user; returns the token (only its hash is stored)
create or replace function public.hive__new_token(p_user uuid) returns text
language plpgsql volatile set search_path = '' as $$
declare
  t text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  delete from public.hive_sessions where expires_at < now();          -- tidy up while we're here
  insert into public.hive_sessions (token_hash, user_id)
    values (encode(extensions.digest(t, 'sha256'), 'hex'), p_user);
  delete from public.hive_sessions s                                  -- keep the newest 20 per user
    where s.user_id = p_user
      and s.token_hash not in (select token_hash from public.hive_sessions
                               where user_id = p_user order by created_at desc limit 20);
  return t;
end $$;

-- user id for a token, or null when the token is unknown or expired
create or replace function public.hive__session_user(p_token text) returns uuid
language plpgsql stable set search_path = '' as $$
declare
  v uuid;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return null; end if;
  select user_id into v from public.hive_sessions
    where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex') and expires_at > now();
  return v;
end $$;

create or replace function public.hive__need_user(p_token text) returns uuid
language plpgsql stable set search_path = '' as $$
declare
  v uuid := public.hive__session_user(p_token);
begin
  if v is null then
    raise exception 'You are signed out. Please sign in again.' using errcode = '28000';
  end if;
  return v;
end $$;

create or replace function public.hive__locked_msg(p_until timestamptz) returns text
language sql stable set search_path = '' as $$
  select 'Too many wrong tries. This account is locked for '
         || greatest(1, ceil(extract(epoch from (p_until - now())) / 60))::int
         || ' more minute(s).'
$$;

-- count a wrong password/code; the 10th in a row locks the account for 15 minutes
create or replace function public.hive__fail(p_user uuid, p_msg text) returns text
language plpgsql volatile set search_path = '' as $$
declare
  n int;
begin
  update public.hive_users set failed_count = failed_count + 1 where id = p_user returning failed_count into n;
  if n >= 10 then
    update public.hive_users set failed_count = 0, locked_until = now() + interval '15 minutes' where id = p_user;
    return 'Too many wrong tries. This account is locked for 15 minutes.';
  end if;
  return p_msg;
end $$;

-- ---------- functions the app calls ----------

create or replace function public.hive_signup(p_username text, p_password text) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_name text := lower(btrim(coalesce(p_username, '')));
  v_code text;
  v_id   uuid;
begin
  if v_name !~ '^[a-z0-9_.-]{3,24}$' then
    raise exception 'Usernames are 3 to 24 characters: letters, numbers, dot, dash or underscore.';
  end if;
  perform public.hive__check_password(p_password);
  if (select count(*) from public.hive_users where created_at > now() - interval '1 hour') >= 200 then
    raise exception 'Too many new accounts right now. Please try again later.';
  end if;
  v_code := public.hive__new_code();
  begin
    insert into public.hive_users (username, pass_hash, recovery_hash)
      values (v_name,
              extensions.crypt(p_password, extensions.gen_salt('bf', 10)),
              extensions.crypt(public.hive__norm_code(v_code), extensions.gen_salt('bf', 10)))
      returning id into v_id;
  exception when unique_violation then
    raise exception 'That username is taken.';
  end;
  return json_build_object('token', public.hive__new_token(v_id), 'recovery_code', v_code, 'username', v_name);
end $$;

create or replace function public.hive_login(p_username text, p_password text) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_name text := lower(btrim(coalesce(p_username, '')));
  u public.hive_users;
begin
  select * into u from public.hive_users where username = v_name for update;
  if not found then
    perform extensions.crypt(coalesce(p_password, ''), extensions.gen_salt('bf', 10)); -- same time as a real check
    return json_build_object('error', 'Wrong username or password.');
  end if;
  if u.locked_until > now() then
    return json_build_object('error', public.hive__locked_msg(u.locked_until));
  end if;
  if u.pass_hash <> extensions.crypt(coalesce(p_password, ''), u.pass_hash) then
    return json_build_object('error', public.hive__fail(u.id, 'Wrong username or password.'));
  end if;
  update public.hive_users set failed_count = 0, locked_until = null where id = u.id;
  return json_build_object('token', public.hive__new_token(u.id), 'username', u.username);
end $$;

-- new password with the recovery code; gives a NEW recovery code (the old one stops working)
-- and signs out every other session
create or replace function public.hive_recover(p_username text, p_code text, p_new_password text) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_name text := lower(btrim(coalesce(p_username, '')));
  u public.hive_users;
  v_code text;
begin
  perform public.hive__check_password(p_new_password);
  select * into u from public.hive_users where username = v_name for update;
  if not found then
    perform extensions.crypt(public.hive__norm_code(p_code), extensions.gen_salt('bf', 10));
    return json_build_object('error', 'Wrong username or recovery code.');
  end if;
  if u.locked_until > now() then
    return json_build_object('error', public.hive__locked_msg(u.locked_until));
  end if;
  if u.recovery_hash <> extensions.crypt(public.hive__norm_code(p_code), u.recovery_hash) then
    return json_build_object('error', public.hive__fail(u.id, 'Wrong username or recovery code.'));
  end if;
  v_code := public.hive__new_code();
  update public.hive_users
     set pass_hash     = extensions.crypt(p_new_password, extensions.gen_salt('bf', 10)),
         recovery_hash = extensions.crypt(public.hive__norm_code(v_code), extensions.gen_salt('bf', 10)),
         failed_count  = 0,
         locked_until  = null
   where id = u.id;
  delete from public.hive_sessions where user_id = u.id;
  return json_build_object('token', public.hive__new_token(u.id), 'recovery_code', v_code, 'username', u.username);
end $$;

-- keeps this session, signs out the others
create or replace function public.hive_change_password(p_token text, p_old text, p_new text) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id uuid := public.hive__need_user(p_token);
  u public.hive_users;
begin
  perform public.hive__check_password(p_new);
  select * into u from public.hive_users where id = v_id for update;
  if u.locked_until > now() then
    return json_build_object('error', public.hive__locked_msg(u.locked_until));
  end if;
  if u.pass_hash <> extensions.crypt(coalesce(p_old, ''), u.pass_hash) then
    return json_build_object('error', public.hive__fail(u.id, 'The current password is wrong.'));
  end if;
  update public.hive_users
     set pass_hash = extensions.crypt(p_new, extensions.gen_salt('bf', 10)), failed_count = 0, locked_until = null
   where id = u.id;
  delete from public.hive_sessions
   where user_id = u.id and token_hash <> encode(extensions.digest(p_token, 'sha256'), 'hex');
  return json_build_object('ok', true);
end $$;

create or replace function public.hive_logout(p_token text) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return; end if;
  delete from public.hive_sessions where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');
end $$;

-- {"username": "..."} or null when the token is unknown or expired
create or replace function public.hive_whoami(p_token text) returns json
language plpgsql stable security definer set search_path = '' as $$
declare
  v_id uuid := public.hive__session_user(p_token);
begin
  if v_id is null then return null; end if;
  return (select json_build_object('username', username) from public.hive_users where id = v_id);
end $$;

create or replace function public.hive_get(p_token text, p_key text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_id uuid := public.hive__need_user(p_token);
begin
  if p_key is null or p_key !~ '^[a-z0-9_-]{1,40}$' then raise exception 'Bad key.'; end if;
  return (select value from public.hive_user_data where user_id = v_id and key = p_key);
end $$;

create or replace function public.hive_set(p_token text, p_key text, p_value jsonb) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id uuid := public.hive__need_user(p_token);
begin
  if p_key is null or p_key !~ '^[a-z0-9_-]{1,40}$' then raise exception 'Bad key.'; end if;
  if p_value is null then raise exception 'No value.'; end if;
  if octet_length(p_value::text) > 262144 then raise exception 'That is too much data to save (256 KB at most).'; end if;
  if not exists (select 1 from public.hive_user_data where user_id = v_id and key = p_key)
     and (select count(*) from public.hive_user_data where user_id = v_id) >= 20 then
    raise exception 'Too many saved settings for this account.';
  end if;
  insert into public.hive_user_data (user_id, key, value, updated_at)
    values (v_id, p_key, p_value, now())
    on conflict (user_id, key) do update set value = excluded.value, updated_at = excluded.updated_at;
end $$;

-- ---------- who may call what ----------
-- Postgres lets everyone (PUBLIC) execute new functions and Supabase adds anon/authenticated,
-- so take it all away first, then give the public (anon) key just the app's functions.
revoke all on function
  public.hive__new_code(), public.hive__norm_code(text), public.hive__check_password(text),
  public.hive__new_token(uuid), public.hive__session_user(text), public.hive__need_user(text),
  public.hive__locked_msg(timestamptz), public.hive__fail(uuid, text),
  public.hive_signup(text, text), public.hive_login(text, text), public.hive_recover(text, text, text),
  public.hive_change_password(text, text, text), public.hive_logout(text), public.hive_whoami(text),
  public.hive_get(text, text), public.hive_set(text, text, jsonb)
from public, anon, authenticated;

grant execute on function
  public.hive_signup(text, text), public.hive_login(text, text), public.hive_recover(text, text, text),
  public.hive_change_password(text, text, text), public.hive_logout(text), public.hive_whoami(text),
  public.hive_get(text, text), public.hive_set(text, text, jsonb)
to anon;
