-- Hive admin tools and "Change username".
-- Run this in the Supabase SQL editor AFTER setup-accounts.sql, setup-accounts-v2.sql and setup-friends.sql.
-- Safe to run more than once: columns and tables are only added when missing, functions and triggers
-- are replaced, nothing is dropped or emptied. Run it AGAIN whenever you re-run setup-accounts.sql or
-- setup-accounts-v2.sql: it replaces three of their functions (hive__session_user, hive__need_user,
-- hive_recover_vault) with versions that know about locked accounts. Without that re-run a locked
-- account still can't sign in or keep a session (the trigger below refuses new sessions and locking
-- signs every session out), it only gets a less clear message.
--
-- Without this file: Settings > Account > Change username and the admin page say "Server setup needed".
-- Everything else works as before.
--
-- What it adds:
--   * Change username (every account): hive_change_username. The username salts the keys the browser
--     derives from the password and the recovery code, so a rename needs new auth hashes, a new recovery
--     code and the vault sealed again, all in one transaction. The old name is held for 30 days so
--     nobody else can take it and pose as you to friends who knew it.
--   * Reserved usernames (admin, hive, root, ...) for new accounts and renames. Existing accounts keep theirs.
--   * Locked accounts (hive_users.disabled): an admin can lock an account. It can't sign in, recover or
--     use a session ("This account has been locked by the person who runs this Hive."). This is separate
--     from the 15-minute lockout after 10 wrong passwords (locked_until).
--   * Admin tools for the person who runs this Hive: list accounts, lock / unlock, sign out all of an
--     account's sessions, delete an account, an audit log. Every admin function takes an admin token.
--
-- Admin tokens: the table keeps only their SHA-256 hashes. No function adds one: you make a token on the
-- admin page (in your browser), which shows the one line to paste here with only the hash in it:
--   insert into public.hive_admin_tokens (token_hash, label) values ('<64 hex characters>', 'my laptop')
--     on conflict (token_hash) do nothing;
-- To take a token away: the admin page (Revoke), or here: delete from public.hive_admin_tokens where label = '...';
-- 10 wrong admin tokens in a row (from anyone) lock all admin functions for 15 minutes. The accounts are
-- not affected by that. To end it early here: update public.hive_admin_guard set locked_until = null, failed_count = 0;
--
-- Same style as the other setup files: RLS on and no policies, no grants on the tables, SECURITY DEFINER
-- functions with an empty search_path, readable errors. Wrong secrets (password, admin token) come back
-- as {"error": "..."} instead of an exception, because an exception would roll back the failure counter.

create extension if not exists pgcrypto with schema extensions;

-- ---------- table changes ----------
alter table public.hive_users add column if not exists disabled    boolean not null default false;
alter table public.hive_users add column if not exists disabled_at timestamptz;

-- former usernames, held for their owner for 30 days after a rename
create table if not exists public.hive_name_holds (
  username text        primary key check (username ~ '^[a-z0-9_.-]{3,24}$'),
  user_id  uuid        not null references public.hive_users (id) on delete cascade,
  until    timestamptz not null
);
create index if not exists hive_name_holds_user_idx on public.hive_name_holds (user_id);

-- SHA-256 (hex) of each admin token; the token itself is never stored
create table if not exists public.hive_admin_tokens (
  id           bigint      generated always as identity primary key,
  token_hash   text        not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  label        text        not null default '' check (char_length(label) <= 60),
  created_at   timestamptz not null default now(),
  last_used_at timestamptz
);

-- one row: wrong admin tokens in a row, from anyone, and the lockout they caused
create table if not exists public.hive_admin_guard (
  id           boolean     primary key default true check (id),
  failed_count int         not null default 0,
  locked_until timestamptz
);
insert into public.hive_admin_guard (id) values (true) on conflict (id) do nothing;

-- who (first 8 hex characters of the admin token's hash, or "guard"), what, which account, when
create table if not exists public.hive_admin_log (
  id     bigint      generated always as identity primary key,
  at     timestamptz not null default now(),
  who    text        not null,
  action text        not null,
  target text,
  detail text
);

alter table public.hive_name_holds   enable row level security;
alter table public.hive_admin_tokens enable row level security;
alter table public.hive_admin_guard  enable row level security;
alter table public.hive_admin_log    enable row level security;
-- no policies on purpose: only the functions below (running as their owner) can read or write
revoke all on table public.hive_name_holds, public.hive_admin_tokens, public.hive_admin_guard, public.hive_admin_log
  from public, anon, authenticated;

-- ---------- guards (triggers) ----------

-- New usernames (sign-up and rename): not a reserved name, not a name someone else renamed away from
-- in the last 30 days. Existing accounts keep their names.
create or replace function public.hive__name_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.username = old.username then return new; end if;
  if new.username = any (array['admin', 'administrator', 'admins', 'hive', 'hiveadmin', 'root', 'system',
                               'support', 'help', 'moderator', 'mod', 'mods', 'staff', 'official', 'security',
                               'owner', 'operator', 'sysop', 'superuser', 'null', 'undefined', 'anonymous']) then
    raise exception 'That username is reserved. Please pick another one.';
  end if;
  if exists (select 1 from public.hive_name_holds h
              where h.username = new.username and h.until > now() and h.user_id <> new.id) then
    raise exception 'That username is taken.';
  end if;
  return new;
end $$;
drop trigger if exists hive_name_guard on public.hive_users;
create trigger hive_name_guard before insert or update of username on public.hive_users
  for each row execute function public.hive__name_guard();

-- A locked account gets no new session, whichever function asks (sign-in, sign-up, recovery). Every
-- function that hands out a token goes through hive__new_token, which inserts here; the exception rolls
-- back everything that function did.
create or replace function public.hive__session_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.hive_users where id = new.user_id and disabled) then
    raise exception 'This account has been locked by the person who runs this Hive.';
  end if;
  return new;
end $$;
drop trigger if exists hive_session_guard on public.hive_sessions;
create trigger hive_session_guard before insert on public.hive_sessions
  for each row execute function public.hive__session_guard();

-- ---------- session checks that know about locked accounts (replace setup-accounts.sql's) ----------

-- user id for a token, or null when the token is unknown or expired, or its account is locked
create or replace function public.hive__session_user(p_token text) returns uuid
language plpgsql stable set search_path = '' as $$
declare
  v uuid;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return null; end if;
  select s.user_id into v from public.hive_sessions s join public.hive_users u on u.id = s.user_id
    where s.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex') and s.expires_at > now() and not u.disabled;
  return v;
end $$;

create or replace function public.hive__need_user(p_token text) returns uuid
language plpgsql stable set search_path = '' as $$
declare
  v uuid := public.hive__session_user(p_token);
begin
  if v is null then
    if p_token ~ '^[0-9a-f]{64}$' and exists (
         select 1 from public.hive_sessions s join public.hive_users u on u.id = s.user_id
          where s.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex') and u.disabled) then
      raise exception 'This account has been locked by the person who runs this Hive.' using errcode = '28000';
    end if;
    raise exception 'You are signed out. Please sign in again.' using errcode = '28000';
  end if;
  return v;
end $$;

-- setup-accounts-v2.sql's recovery step 1, plus: a locked account is refused once the code is right
-- (step 2, hive_recover_v2, is refused by the session trigger)
create or replace function public.hive_recover_vault(p_username text, p_rc_auth text) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_name text := lower(btrim(coalesce(p_username, '')));
  u public.hive_users;
begin
  select * into u from public.hive_users where username = v_name for update;
  if not found then
    perform extensions.crypt(coalesce(p_rc_auth, ''), extensions.gen_salt('bf', 10)); -- same time as a real check
    return json_build_object('error', 'Wrong username or recovery code.');
  end if;
  if u.kdf <> 2 then
    raise exception 'This account still uses the old sign-in. Please reload the page and try again.';
  end if;
  if u.locked_until > now() then
    return json_build_object('error', public.hive__locked_msg(u.locked_until));
  end if;
  if u.recovery_hash <> extensions.crypt(coalesce(p_rc_auth, ''), u.recovery_hash) then
    return json_build_object('error', public.hive__fail(u.id, 'Wrong username or recovery code.'));
  end if;
  if u.disabled then
    return json_build_object('error', 'This account has been locked by the person who runs this Hive.');
  end if;
  update public.hive_users set failed_count = 0, locked_until = null where id = u.id;
  return json_build_object('vault', (select value from public.hive_user_data where user_id = u.id and key = 'vault'));
end $$;

-- ---------- Change username ----------
-- Everything the browser derived from (password, NEW username): auth for the password, rc auth for a NEW
-- recovery code it made, and the vault key sealed again under both. Checks the session and the current
-- password (old auth, counted like every wrong password: the 10th in a row locks the account for 15
-- minutes), then in one transaction: renames, replaces both hashes and the vault, holds the old name for
-- 30 days, takes the old directory card out (it is signed for the old name; the browser publishes a new
-- one), and signs out the account's other sessions. At most 5 renames per 30 days.
-- Returns {ok: true, username} (this session stays signed in) or {error}.
create or replace function public.hive_change_username(p_token text, p_old_auth text, p_new_username text,
                                                       p_new_auth text, p_new_rc_auth text, p_vault jsonb) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id   uuid := public.hive__need_user(p_token);
  v_name text := lower(btrim(coalesce(p_new_username, '')));
  u public.hive_users;
begin
  if v_name !~ '^[a-z0-9_.-]{3,24}$' then
    raise exception 'Usernames are 3 to 24 characters: letters, numbers, dot, dash or underscore.';
  end if;
  perform public.hive__check_auth(p_new_auth);
  perform public.hive__check_auth(p_new_rc_auth);
  if p_vault is null then raise exception 'Bad vault.'; end if;
  perform public.hive__check_vault(p_vault);
  select * into u from public.hive_users where id = v_id for update;
  if u.kdf <> 2 then
    raise exception 'This account still uses the old sign-in. Please sign in again first.';
  end if;
  if u.locked_until > now() then
    return json_build_object('error', public.hive__locked_msg(u.locked_until));
  end if;
  if u.pass_hash <> extensions.crypt(coalesce(p_old_auth, ''), u.pass_hash) then
    return json_build_object('error', public.hive__fail(u.id, 'The current password is wrong.'));
  end if;
  if v_name = u.username then
    raise exception 'That is already your username.';
  end if;
  delete from public.hive_name_holds where until < now();
  if (select count(*) from public.hive_name_holds where user_id = u.id) >= 5   -- taking back an own old name is fine
     and not exists (select 1 from public.hive_name_holds where username = v_name and user_id = u.id) then
    raise exception 'You changed your username 5 times in the last 30 days. Please try again later.';
  end if;
  begin
    update public.hive_users
       set username      = v_name,
           pass_hash     = extensions.crypt(p_new_auth, extensions.gen_salt('bf', 10)),
           recovery_hash = extensions.crypt(p_new_rc_auth, extensions.gen_salt('bf', 10)),
           failed_count  = 0,
           locked_until  = null
     where id = u.id;
  exception when unique_violation then
    raise exception 'That username is taken.';
  end;
  delete from public.hive_name_holds where username = v_name;            -- taking back one of my own old names
  insert into public.hive_name_holds (username, user_id, until) values (u.username, u.id, now() + interval '30 days')
    on conflict (username) do update set user_id = excluded.user_id, until = excluded.until;
  delete from public.hive_directory where user_id = u.id;
  delete from public.hive_sessions
   where user_id = u.id and token_hash <> encode(extensions.digest(p_token, 'sha256'), 'hex');
  perform public.hive__put(u.id, 'vault', p_vault);
  return json_build_object('ok', true, 'username', v_name);
end $$;

-- ---------- admin: internal helpers (not callable by the app) ----------

-- Checks an admin token. who = first 8 hex characters of its hash; err = why not (then who is null).
-- A malformed token and an unknown one get the same answer and both count: 10 in a row lock every
-- admin function for 15 minutes. While locked nothing is checked, so guessing gets nowhere.
-- Callers must RETURN the error as json, not raise it: raising would roll back the counter.
create or replace function public.hive__admin(p_admin text, out who text, out err text)
language plpgsql volatile set search_path = '' as $$
declare
  g      public.hive_admin_guard;
  v_hash text;
  v_id   bigint;
  n      int;
begin
  insert into public.hive_admin_guard (id) values (true) on conflict (id) do nothing;
  select * into g from public.hive_admin_guard where id for update;
  if g.locked_until > now() then
    err := 'Too many wrong admin tokens. The admin tools are locked for '
           || greatest(1, ceil(extract(epoch from (g.locked_until - now())) / 60))::int || ' more minute(s).';
    return;
  end if;
  if p_admin is not null and p_admin ~ '^[0-9a-f]{64}$' then
    v_hash := encode(extensions.digest(p_admin, 'sha256'), 'hex');
    update public.hive_admin_tokens set last_used_at = now() where token_hash = v_hash returning id into v_id;
  end if;
  if v_id is null then
    update public.hive_admin_guard set failed_count = failed_count + 1 where id returning failed_count into n;
    if n >= 10 then
      update public.hive_admin_guard set failed_count = 0, locked_until = now() + interval '15 minutes' where id;
      perform public.hive__admin_log('guard', 'lockout', null, '10 wrong admin tokens in a row');
      err := 'Too many wrong admin tokens. The admin tools are locked for 15 minutes.';
    else
      err := 'That admin token was not accepted.';
    end if;
    return;
  end if;
  if g.failed_count <> 0 then update public.hive_admin_guard set failed_count = 0 where id; end if;
  who := left(v_hash, 8);
end $$;

create or replace function public.hive__admin_log(p_who text, p_action text, p_target text, p_detail text) returns void
language plpgsql volatile set search_path = '' as $$
begin
  insert into public.hive_admin_log (who, action, target, detail) values (p_who, p_action, p_target, left(p_detail, 200));
  delete from public.hive_admin_log where id < (select max(id) - 5000 from public.hive_admin_log); -- keep the newest 5000
end $$;

-- ---------- admin: functions the admin page calls ----------
-- All take p_admin (the admin token) first and return {error} when it isn't accepted.

-- Is this token accepted? {ok: true, who}
create or replace function public.hive_admin_check(p_admin text) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  a record;
begin
  select * into a from public.hive__admin(p_admin);
  if a.err is not null then return json_build_object('error', a.err); end if;
  return json_build_object('ok', true, 'who', a.who);
end $$;

-- Accounts, newest first, p_limit (1-100) from p_offset, optionally only usernames containing p_search.
-- {total, accounts: [{username, created_at, last_sign_in, sessions, disabled, disabled_at, locked_until,
--   kdf, in_directory, former: [old usernames held for it]}]}. last_sign_in = the newest session still
-- stored (sessions last 90 days, the newest 20 per account are kept), so it can be null.
create or replace function public.hive_admin_accounts(p_admin text, p_search text, p_offset int, p_limit int) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  a     record;
  v_q   text := left(lower(btrim(coalesce(p_search, ''))), 24);
  v_off int  := greatest(0, coalesce(p_offset, 0));
  v_lim int  := least(100, greatest(1, coalesce(p_limit, 25)));
  v_total bigint;
  v_rows  json;
begin
  select * into a from public.hive__admin(p_admin);
  if a.err is not null then return json_build_object('error', a.err); end if;
  select count(*) into v_total from public.hive_users u where v_q = '' or strpos(u.username, v_q) > 0;
  select coalesce(json_agg(r order by r.created_at desc, r.username), '[]'::json) into v_rows from (
    select u.username, u.created_at, u.disabled, u.disabled_at,
           case when u.locked_until > now() then u.locked_until end as locked_until,
           u.kdf,
           (select max(s.created_at) from public.hive_sessions s where s.user_id = u.id) as last_sign_in,
           (select count(*) from public.hive_sessions s where s.user_id = u.id and s.expires_at > now()) as sessions,
           exists (select 1 from public.hive_directory d where d.user_id = u.id) as in_directory,
           (select coalesce(json_agg(h.username order by h.until desc), '[]'::json)
              from public.hive_name_holds h where h.user_id = u.id and h.until > now()) as former
      from public.hive_users u
     where v_q = '' or strpos(u.username, v_q) > 0
     order by u.created_at desc, u.username
     offset v_off limit v_lim) r;
  return json_build_object('total', v_total, 'accounts', v_rows);
end $$;

-- Lock (p_locked true) or unlock an account. Locking also signs out all its sessions.
-- {ok: true, username, locked}
create or replace function public.hive_admin_set_locked(p_admin text, p_username text, p_locked boolean) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  a      record;
  v_name text := lower(btrim(coalesce(p_username, '')));
  v_id   uuid;
  n      int := 0;
begin
  select * into a from public.hive__admin(p_admin);
  if a.err is not null then return json_build_object('error', a.err); end if;
  if p_locked is null then return json_build_object('error', 'Lock or unlock?'); end if;
  update public.hive_users
     set disabled = p_locked, disabled_at = case when p_locked then now() end
   where username = v_name returning id into v_id;
  if v_id is null then return json_build_object('error', 'No account with that username.'); end if;
  if p_locked then
    delete from public.hive_sessions where user_id = v_id;
    get diagnostics n = row_count;
  end if;
  perform public.hive__admin_log(a.who, case when p_locked then 'lock' else 'unlock' end, v_name,
                                 case when p_locked then n || ' session(s) signed out' end);
  return json_build_object('ok', true, 'username', v_name, 'locked', p_locked);
end $$;

-- Signs out every session of an account. {ok: true, username, sessions: how many}
create or replace function public.hive_admin_signout(p_admin text, p_username text) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  a      record;
  v_name text := lower(btrim(coalesce(p_username, '')));
  v_id   uuid;
  n      int;
begin
  select * into a from public.hive__admin(p_admin);
  if a.err is not null then return json_build_object('error', a.err); end if;
  select id into v_id from public.hive_users where username = v_name;
  if v_id is null then return json_build_object('error', 'No account with that username.'); end if;
  delete from public.hive_sessions where user_id = v_id;
  get diagnostics n = row_count;
  perform public.hive__admin_log(a.who, 'signout', v_name, n || ' session(s)');
  return json_build_object('ok', true, 'username', v_name, 'sessions', n);
end $$;

-- Deletes an account: its row, sessions, saved data (vault, identity, servers, settings), directory card,
-- lookups and held names (all "on delete cascade"). Messages are encrypted rows of servers, not of the
-- account, and stay. p_confirm must be the username again. {ok: true, username}
create or replace function public.hive_admin_delete(p_admin text, p_username text, p_confirm text) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  a      record;
  v_name text := lower(btrim(coalesce(p_username, '')));
  v_id   uuid;
begin
  select * into a from public.hive__admin(p_admin);
  if a.err is not null then return json_build_object('error', a.err); end if;
  if lower(btrim(coalesce(p_confirm, ''))) is distinct from v_name or v_name = '' then
    return json_build_object('error', 'Type the username to confirm.');
  end if;
  delete from public.hive_users where username = v_name returning id into v_id;
  if v_id is null then return json_build_object('error', 'No account with that username.'); end if;
  perform public.hive__admin_log(a.who, 'delete', v_name, null);
  return json_build_object('ok', true, 'username', v_name);
end $$;

-- The audit log, newest first: p_limit (1-200) entries older than id p_before (null = from the newest).
-- {entries: [{id, at, who, action, target, detail}]}
create or replace function public.hive_admin_audit(p_admin text, p_before bigint, p_limit int) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  a     record;
  v_lim int := least(200, greatest(1, coalesce(p_limit, 50)));
  v_rows json;
begin
  select * into a from public.hive__admin(p_admin);
  if a.err is not null then return json_build_object('error', a.err); end if;
  select coalesce(json_agg(r order by r.id desc), '[]'::json) into v_rows from (
    select l.id, l.at, l.who, l.action, l.target, l.detail from public.hive_admin_log l
     where p_before is null or l.id < p_before
     order by l.id desc limit v_lim) r;
  return json_build_object('entries', v_rows);
end $$;

-- The admin tokens (never the hashes in full): {tokens: [{id, who, label, created_at, last_used_at, mine}]}
create or replace function public.hive_admin_tokens(p_admin text) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  a record;
  v_rows json;
begin
  select * into a from public.hive__admin(p_admin);
  if a.err is not null then return json_build_object('error', a.err); end if;
  select coalesce(json_agg(r order by r.created_at, r.id), '[]'::json) into v_rows from (
    select t.id, left(t.token_hash, 8) as who, t.label, t.created_at, t.last_used_at, left(t.token_hash, 8) = a.who as mine
      from public.hive_admin_tokens t order by t.created_at) r;
  return json_build_object('tokens', v_rows);
end $$;

-- Takes an admin token away (adding one is only possible in the SQL editor). {ok: true}
create or replace function public.hive_admin_revoke_token(p_admin text, p_id bigint) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  a      record;
  v_who  text;
begin
  select * into a from public.hive__admin(p_admin);
  if a.err is not null then return json_build_object('error', a.err); end if;
  delete from public.hive_admin_tokens where id = p_id returning left(token_hash, 8) into v_who;
  if v_who is null then return json_build_object('error', 'No such admin token.'); end if;
  perform public.hive__admin_log(a.who, 'revoke token', null, v_who);
  return json_build_object('ok', true);
end $$;

-- ---------- who may call what ----------
revoke all on function
  public.hive__name_guard(), public.hive__session_guard(),
  public.hive__session_user(text), public.hive__need_user(text), public.hive_recover_vault(text, text),
  public.hive_change_username(text, text, text, text, text, jsonb),
  public.hive__admin(text), public.hive__admin_log(text, text, text, text),
  public.hive_admin_check(text), public.hive_admin_accounts(text, text, int, int),
  public.hive_admin_set_locked(text, text, boolean), public.hive_admin_signout(text, text),
  public.hive_admin_delete(text, text, text), public.hive_admin_audit(text, bigint, int),
  public.hive_admin_tokens(text), public.hive_admin_revoke_token(text, bigint)
from public, anon, authenticated;

grant execute on function
  public.hive_recover_vault(text, text),
  public.hive_change_username(text, text, text, text, text, jsonb),
  public.hive_admin_check(text), public.hive_admin_accounts(text, text, int, int),
  public.hive_admin_set_locked(text, text, boolean), public.hive_admin_signout(text, text),
  public.hive_admin_delete(text, text, text), public.hive_admin_audit(text, bigint, int),
  public.hive_admin_tokens(text), public.hive_admin_revoke_token(text, bigint)
to anon;

-- reset-everything.sql: deleting hive_users takes hive_name_holds with it (on delete cascade). The admin
-- tokens, guard and log stay (they aren't accounts); empty them here by hand if you want to.
