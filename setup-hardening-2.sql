-- Hive hardening, part 2 (security audit of 23 Nov 2026, brought up to date on 12 Dec 2026 for Notes to self and
-- trusted accounts). Run this in the Supabase SQL editor LAST, after every other setup file (setup-notes.sql and
-- setup-trusted.sql included). Safe to run again, and run it again whenever you re-run any other setup file
-- (setup-accounts*.sql, setup-viewonce.sql, setup-storage.sql, setup-trusted.sql, ...), because some of them put back
-- older versions of what this file replaces. It never replaces anything setup-trusted.sql makes.
--
-- What it does (each part says which finding it fixes; the write-up is docs/reports/2026-11-23-secaudit.md):
--
--   (a) a small rate limiter keyed on the caller's IP address (hive_rl, hive__ip, hive__rl)
--   (b) per-IP limits on the API's write functions: sign-in, sign-up, recovery, registering servers,
--       opening invites, username lookups, everything else (PostgREST "pre-request" hook)      [S1, S2, S3]
--   (c) per-IP limits on rows and bytes added to public.messages (trigger)                    [S2, S4]
--   (d) wrong passwords: the attacker's IP is slowed down, the account is only locked when
--       many different addresses fail on it (so one person can't keep anyone locked out)       [S3]
--   (e) hive_expire_early can no longer delete friend requests and other inbox rows            [S5]
--   (f) sign-up checks a taken username before the expensive bcrypt                           [S1]
--   (g) the old (version 1) sign-up and password change are no longer callable                [S6]
--   (h) the file buckets: per-IP / global upload limits, only harmless content types         [S7, S8]
--   (i) new tables and functions in "public" are not reachable with the public key by default [S9]
--   (j) Notes to self: at most 25 MB per account (trusted 100 MB), growing by at most 8 MB an
--       hour and 32 MB a day per IP (12 Dec 2026)                                              [S11]
--
-- Undo (each part is independent):
--   (b) alter role authenticator reset pgrst.db_pre_request; notify pgrst, 'reload config';
--   (c) drop trigger hive_ip_brake on public.messages;
--   (e)(f)(d) run setup-viewonce.sql / setup-accounts-v2.sql / setup-accounts.sql again
--   (h) run setup-storage.sql (and setup-trusted.sql) again
--   (j) drop trigger hive_note_brake on public.hive_notes;
--
-- How the IP address is found: Supabase's API gateway passes the request headers to Postgres
-- (current_setting('request.headers')). hive__ip() takes cf-connecting-ip (set by Cloudflare, which
-- fronts *.supabase.co; a client can't choose it), else the right-most public address in
-- x-forwarded-for (the one the proxy added; the left-most is whatever the client sent). IPv6 addresses
-- count per /64, since one machine usually has a whole /64. When there is no address at all (the SQL
-- editor, pg_cron, a direct connection) nothing is limited by IP.
--
-- Every limit is generous for a person and their bots; they are written as constants in the functions
-- below, so change them there if they ever get in the way. A refused call is an ordinary error with a
-- readable message (HTTP 400, hint 'hive-rate'), never a 429: a 429 would make the app stop all its
-- requests for a minute (the "database brake" in app.js).


-- (a) the rate limiter ------------------------------------------------------------------------------------
-- Everything here lives in its own schema, hive_private, which the API doesn't serve (Supabase's Data API
-- only serves "public"), so none of it can be called or read with the public key; triggers and policies
-- still can call it. One row per (key, window start). UNLOGGED: no WAL, emptied after a crash, which is fine for counters.
create schema if not exists hive_private;
revoke all on schema hive_private from public;
grant usage on schema hive_private to anon, authenticated, service_role;

create unlogged table if not exists hive_private.hive_rl (
  k     text        not null,
  win   timestamptz not null,
  n     int         not null default 0,
  bytes bigint      not null default 0,
  primary key (k, win)
);
create index if not exists hive_rl_win_idx on hive_private.hive_rl (win);
alter table hive_private.hive_rl enable row level security;
revoke all on table hive_private.hive_rl from public, anon, authenticated;

-- The caller's address as text ('203.0.113.7' or '2001:db8:1:2::/64'), or null when there is none.
create or replace function hive_private.hive__ip() returns text
language plpgsql stable set search_path = '' as $$
declare
  h   json;
  v   text;
  a   inet;
  xs  text[];
  i   int;
begin
  begin
    h := nullif(pg_catalog.current_setting('request.headers', true), '')::json;
  exception when others then
    return null;
  end;
  if h is null then return null; end if;
  -- candidates: cf-connecting-ip first, then x-forwarded-for from the right
  v := pg_catalog.btrim(coalesce(h ->> 'cf-connecting-ip', ''));
  xs := pg_catalog.string_to_array(coalesce(h ->> 'x-forwarded-for', ''), ',');
  for i in 0 .. coalesce(pg_catalog.array_length(xs, 1), 0) loop
    if i > 0 then v := pg_catalog.btrim(xs[pg_catalog.array_length(xs, 1) - i + 1]); end if;
    if v = '' then continue; end if;
    begin
      a := v::inet;
    exception when others then
      continue;
    end;
    -- skip private, loopback and link-local addresses (internal proxies)
    if a << '10.0.0.0/8'::inet or a << '172.16.0.0/12'::inet or a << '192.168.0.0/16'::inet
       or a << '127.0.0.0/8'::inet or a << '169.254.0.0/16'::inet or a << '100.64.0.0/10'::inet
       or a <<= '::1/128'::inet or a << 'fc00::/7'::inet or a << 'fe80::/10'::inet then
      continue;
    end if;
    if pg_catalog.family(a) = 6 then
      return pg_catalog.network(pg_catalog.set_masklen(a, 64))::text;
    end if;
    return pg_catalog.host(a);
  end loop;
  return null;
end $$;

-- Counts one hit (and p_bytes) for key p_key in the current fixed window of p_secs seconds and says
-- whether the totals are still within p_max_n hits and p_max_bytes bytes (null: no byte limit).
-- The count is kept even when it says no, unless the caller's transaction is rolled back.
create or replace function hive_private.hive__rl(p_key text, p_secs int, p_max_n int,
                                          p_bytes bigint default 0, p_max_bytes bigint default null)
returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare
  w timestamptz := pg_catalog.to_timestamp(pg_catalog.floor(extract(epoch from pg_catalog.now()) / p_secs) * p_secs);
  r hive_private.hive_rl;
begin
  insert into hive_private.hive_rl as t (k, win, n, bytes) values (p_key, w, 1, coalesce(p_bytes, 0))
    on conflict (k, win) do update set n = t.n + 1, bytes = t.bytes + coalesce(p_bytes, 0)
    returning * into r;
  if pg_catalog.random() < 0.002 then  -- tidy up now and then
    delete from hive_private.hive_rl where win < pg_catalog.now() - interval '2 days';
  end if;
  return r.n <= p_max_n and (p_max_bytes is null or r.bytes <= p_max_bytes);
end $$;

-- Hits so far for p_key in the current window of p_secs seconds, without counting one.
create or replace function hive_private.hive__rl_peek(p_key text, p_secs int) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce((select n from hive_private.hive_rl
                    where k = p_key
                      and win = pg_catalog.to_timestamp(pg_catalog.floor(extract(epoch from pg_catalog.now()) / p_secs) * p_secs)), 0)
$$;

-- The one error every limit raises.
create or replace function hive_private.hive__rl_refuse(p_what text) returns void
language plpgsql immutable set search_path = '' as $$
begin
  raise exception '%', p_what using errcode = 'P0001', hint = 'hive-rate';
end $$;


-- (b) per-IP limits on API calls: the PostgREST pre-request hook --------------------------------------------
-- PostgREST runs this before every API request, in the same transaction. Only POST /rpc/<function> calls in
-- read-write transactions are counted (reads and stable functions run read-only, and can't be counted;
-- they are cheap). A call that ends in an error rolls its count back, so mostly successful work counts.
--
-- Anything unexpected inside is swallowed: a bug here must never take the whole API down. Only the limits'
-- own refusal gets through.
create or replace function hive_private.hive_pre_request() returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_ip   text;
  v_fn   text;
  v_why  text;
begin
  begin
    if pg_catalog.current_setting('transaction_read_only', true) = 'on' then return; end if;
    if coalesce(pg_catalog.current_setting('request.method', true), '') <> 'POST' then return; end if;
    v_fn := coalesce(pg_catalog.current_setting('request.path', true), '');
    if v_fn not like '/rpc/%' then return; end if;
    v_fn := pg_catalog.substr(v_fn, 6);
    v_ip := hive_private.hive__ip();
    if v_ip is null then return; end if;

    -- every write call, whatever it is: 600 a minute
    if not hive_private.hive__rl('api:' || v_ip, 60, 600) then
      v_why := 'Too many requests from your network. Wait a minute and try again.';
    elsif v_fn in ('hive_login', 'hive_recover', 'hive_recover_vault', 'hive_recover_v2',
                   'hive_change_auth', 'hive_upgrade_kdf', 'hive_change_password', 'hive_change_username') then
      -- (d): 10 wrong passwords or codes from this address in 15 minutes stop its tries for the rest of them
      if hive_private.hive__rl_peek('authfail:' || v_ip, 900) >= 10 then
        v_why := 'Too many wrong tries from your network. Wait 15 minutes and try again.';
      elsif not hive_private.hive__rl('auth:' || v_ip, 600, 60) or not hive_private.hive__rl('auth-d:' || v_ip, 86400, 400) then
        v_why := 'Too many sign-in attempts from your network. Wait a few minutes and try again.';
      end if;
    elsif v_fn in ('hive_signup', 'hive_signup_v2') then
      if not hive_private.hive__rl('signup:' || v_ip, 3600, 5) or not hive_private.hive__rl('signup-d:' || v_ip, 86400, 10) then
        v_why := 'Too many new accounts from your network. Please try again later.';
      end if;
    elsif v_fn = 'hive_server_register' then
      if not hive_private.hive__rl('reg:' || v_ip, 3600, 60) or not hive_private.hive__rl('reg-d:' || v_ip, 86400, 300) then
        v_why := 'Too many new protected servers from your network. Please try again later.';
      end if;
    elsif v_fn = 'hive_invite_open' then
      if not hive_private.hive__rl('inv:' || v_ip, 600, 60) then
        v_why := 'Too many invite links opened from your network. Wait a few minutes and try again.';
      end if;
    elsif v_fn = 'hive_invite_create' then
      if not hive_private.hive__rl('invc:' || v_ip, 3600, 120) then
        v_why := 'Too many new invites from your network. Wait a while and try again.';
      end if;
    elsif v_fn = 'hive_dir_lookup' then
      if not hive_private.hive__rl('dir:' || v_ip, 600, 60) or not hive_private.hive__rl('dir-d:' || v_ip, 86400, 400) then
        v_why := 'Too many username lookups from your network. Wait a few minutes and try again.';
      end if;
    elsif v_fn like 'hive\_admin\_%' then
      -- the admin page (setup-admin.sql): a person clicking, never more than this
      if not hive_private.hive__rl('admin:' || v_ip, 600, 120) then
        v_why := 'Too many admin requests from your network. Wait a few minutes and try again.';
      end if;
    elsif v_fn in ('hive_set', 'hive_dir_publish') then
      if not hive_private.hive__rl('set:' || v_ip, 60, 120) then
        v_why := 'Too many saves from your network. Wait a minute and try again.';
      end if;
    end if;
  exception when others then
    return;  -- fail open
  end;
  if v_why is not null then perform hive_private.hive__rl_refuse(v_why); end if;
end $$;

-- the hook runs as the request's role (anon, authenticated), so they may call it; it can't do anything else
revoke all on function hive_private.hive_pre_request() from public, anon, authenticated;
grant execute on function hive_private.hive_pre_request() to anon, authenticated, service_role;

do $$
begin
  alter role authenticator set pgrst.db_pre_request = 'hive_private.hive_pre_request';
  notify pgrst, 'reload config';
exception when others then
  raise warning 'Could not set the pre-request hook (%). Part (b) is off; everything else still applies.', sqlerrm;
end $$;


-- (c) per-IP limits on rows added to public.messages ----------------------------------------------------------
-- The flood brake (setup-hardening.sql) limits rows per server and room, but anyone can make up new server
-- ids, so nothing limited what one client could pour into the table in total: enough to fill the free
-- plan's 500 MB (the project then turns read-only) in an afternoon. This counts rows and bytes per address.
--
-- Two kinds of rows:
--   direct  added with the public key (inboxes, legacy servers): 15 in 10 seconds, 60 a minute, 600 and 4 MB an
--           hour, 16 MB a day. The 10-second limit is below the flood brake's 60 per (server, room), so one
--           address can no longer freeze somebody's inbox (its ids follow from the public ECDH key)
--   gated   added through hive_post / hive_post2 (protected servers, which already needed a token):
--           120 a minute, 3000 and 16 MB an hour, 64 MB a day
-- The function runs as the caller (not security definer), so current_user tells the two apart: 'anon' for a
-- direct insert, the table owner inside hive_post.
create or replace function hive_private.hive_ip_brake() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_ip  text := hive_private.hive__ip();
  v_b   bigint;
  v_d   boolean;
  ok    boolean;
begin
  if v_ip is null then return new; end if;
  v_b := pg_catalog.octet_length(new.ct) + pg_catalog.octet_length(new.iv) + 200;
  v_d := current_user in ('anon', 'authenticated');
  if v_d then
    ok := hive_private.hive__rl('rows-s:' || v_ip, 10, 15)
      and hive_private.hive__rl('rows-m:' || v_ip, 60, 60)
      and hive_private.hive__rl('rows-h:' || v_ip, 3600, 600, v_b, 4 * 1048576)
      and hive_private.hive__rl('rows-d:' || v_ip, 86400, 100000, v_b, 16 * 1048576);
  else
    ok := hive_private.hive__rl('grows-m:' || v_ip, 60, 120)
      and hive_private.hive__rl('grows-h:' || v_ip, 3600, 3000, v_b, 16 * 1048576)
      and hive_private.hive__rl('grows-d:' || v_ip, 86400, 100000, v_b, 64 * 1048576);
  end if;
  if not ok then
    perform hive_private.hive__rl_refuse('Too many messages from your network. Wait a few minutes and try again.');
  end if;
  return new;
end $$;

drop trigger if exists hive_ip_brake on public.messages;
create trigger hive_ip_brake
  before insert on public.messages
  for each row execute function hive_private.hive_ip_brake();


-- (d) wrong passwords: slow down the address, lock the account only for many addresses ------------------------
-- Before: the 10th wrong password in a row locked the account for 15 minutes, so anyone who knew a username
-- (the directory hands them out) could keep that account locked forever with 10 tries every 15 minutes.
-- Now, when the caller's address is known:
--   * the address is refused for 15 minutes after 10 wrong tries (checked in the pre-request hook, (b)),
--   * the account is locked for 15 minutes after 60 wrong tries within the hour, which takes several
--     addresses (one address can make at most 40 an hour).
-- Without an address (no API headers) the old rule applies unchanged.
-- Same signature and return value as in setup-accounts.sql; every sign-in function calls it.
create or replace function public.hive__fail(p_user uuid, p_msg text) returns text
language plpgsql volatile set search_path = '' as $$
declare
  n    int;
  v_ip text := hive_private.hive__ip();
begin
  if v_ip is null then
    update public.hive_users set failed_count = failed_count + 1 where id = p_user returning failed_count into n;
    if n >= 10 then
      update public.hive_users set failed_count = 0, locked_until = now() + interval '15 minutes' where id = p_user;
      return 'Too many wrong tries. This account is locked for 15 minutes.';
    end if;
    return p_msg;
  end if;
  perform hive_private.hive__rl('authfail:' || v_ip, 900, 1000000);
  update public.hive_users set failed_count = failed_count + 1 where id = p_user;
  if not hive_private.hive__rl('acctfail:' || p_user::text, 3600, 59) then
    update public.hive_users set failed_count = 0, locked_until = now() + interval '15 minutes' where id = p_user;
    return 'Too many wrong tries. This account is locked for 15 minutes.';
  end if;
  return p_msg;
end $$;
revoke all on function public.hive__fail(uuid, text) from public, anon, authenticated;


-- (e) hive_expire_early: not for inbox rows ------------------------------------------------------------------
-- hive_expire_early (setup-viewonce.sql) lets anyone with the public key move a disappearing row of an
-- unprotected server forward to "now", and every row's id and expires_at can be read with that key. Inbox
-- rows (friend requests, accepts, "you were added to a group" with the group's secret, block notices) are
-- such rows: one loop over the table deleted every pending one in the whole Hive.
-- View-once and disappearing messages never live longer than 7 days (VO_MAX, the disappearing timer);
-- inbox rows live 30. So the function now only touches rows that were set to expire within 8 days of being
-- written. Same signature, same answers.
create or replace function public.hive_expire_early(p_ids bigint[], p_until timestamptz)
returns json
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  n int;
  v_until timestamptz;
begin
  if p_ids is null or p_until is null then
    raise exception 'Bad call: message ids and a time are needed.';
  end if;
  if pg_catalog.cardinality(p_ids) > 200 then
    raise exception 'At most 200 message ids per call.';
  end if;
  v_until := greatest(p_until, pg_catalog.now() + interval '1 second');
  update public.messages m
     set expires_at = v_until
   where m.id = any (p_ids)
     and m.expires_at is not null
     and m.expires_at > v_until
     and m.expires_at <= m.created_at + interval '8 days'   -- view-once / disappearing only, never inbox rows
     and public.hive__open(m.server);                         -- not a protected server (setup-servers.sql)
  get diagnostics n = row_count;
  return json_build_object('updated', n);
end;
$$;
revoke all on function public.hive_expire_early(bigint[], timestamptz) from public, anon, authenticated;
grant execute on function public.hive_expire_early(bigint[], timestamptz) to anon;


-- (f) sign-up: a taken username is refused before bcrypt ----------------------------------------------------
-- hive_signup_v2 hashed both secrets (two bcrypt rounds, the most expensive thing the database does) before
-- it found out the name was taken, and the error rolled back any count of it, so "sign up as an existing
-- name" was free CPU load for anyone, and free username probing. Same function otherwise (setup-accounts-v2.sql).
create or replace function public.hive_signup_v2(p_username text, p_auth text, p_rc_auth text, p_vault jsonb default null) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_name text := lower(btrim(coalesce(p_username, '')));
  v_id   uuid;
begin
  if v_name !~ '^[a-z0-9_.-]{3,24}$' then
    raise exception 'Usernames are 3 to 24 characters: letters, numbers, dot, dash or underscore.';
  end if;
  perform public.hive__check_auth(p_auth);
  perform public.hive__check_auth(p_rc_auth);
  perform public.hive__check_vault(p_vault);
  if exists (select 1 from public.hive_users where username = v_name) then
    -- an answer, not an exception, so the call still counts towards the sign-up limit (b) and guessing
    -- which names exist isn't free; the app shows {error} exactly like the exception it replaces
    return json_build_object('error', 'That username is taken.');
  end if;
  if (select count(*) from public.hive_users where created_at > now() - interval '1 hour') >= 200 then
    raise exception 'Too many new accounts right now. Please try again later.';
  end if;
  begin
    insert into public.hive_users (username, pass_hash, recovery_hash, kdf)
      values (v_name,
              extensions.crypt(p_auth, extensions.gen_salt('bf', 10)),
              extensions.crypt(p_rc_auth, extensions.gen_salt('bf', 10)),
              2)
      returning id into v_id;
  exception when unique_violation then
    raise exception 'That username is taken.';
  end;
  perform public.hive__put(v_id, 'vault', p_vault);
  return json_build_object('token', public.hive__new_token(v_id), 'username', v_name);
end $$;
revoke all on function public.hive_signup_v2(text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.hive_signup_v2(text, text, text, jsonb) to anon;


-- (g) the old sign-up and password change ----------------------------------------------------------------
-- hive_signup (version 1) makes accounts whose password is sent to the database as it is; the app has used
-- hive_signup_v2 since setup-accounts-v2.sql and only its demo mode knows the old name. hive_change_password
-- is the version 1 password change, which the app no longer calls either (on a version 2 account it would
-- even store a hash the app can't sign in with). Signing in to and recovering an old account (hive_login,
-- hive_recover, then hive_upgrade_kdf) keep working.
revoke all on function public.hive_signup(text, text), public.hive_change_password(text, text, text)
  from public, anon, authenticated;


-- (h) the file bucket --------------------------------------------------------------------------------------
-- 1. Only content types a browser won't run. The bucket is public: before, anyone could upload an HTML or SVG
--    page into it and get a link on this project's supabase.co address (phishing, malware hosting, and
--    reasons for Supabase to suspend the project). The app reads every file with fetch() and makes its own
--    blob with its own type, so it never needed the stored type; it now always uploads
--    application/octet-stream. The image, audio, video, PDF and text types stay allowed for a while, for
--    apps that are still open from before.
--    The big files bucket of trusted accounts (setup-trusted.sql) gets the same list.
update storage.buckets
   set allowed_mime_types = array['application/octet-stream',
                                  'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif',
                                  'audio/*', 'video/*', 'application/pdf', 'text/plain']
 where id in ('hive', 'hive-big');

-- 2. Upload limits, checked by the upload policy: per address 60 files in 10 minutes and 300 a day (when the
--    Storage API passes the address on), and 600 files an hour for the whole Hive. With 10 MB per file the
--    free plan's 1 GB was a hundred uploads away from full. Anything unexpected lets the upload through.
create or replace function hive_private.hive__upload_ok() returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_ip text;
begin
  begin
    v_ip := hive_private.hive__ip();
    if v_ip is not null then
      if not hive_private.hive__rl('up:' || v_ip, 600, 60) or not hive_private.hive__rl('up-d:' || v_ip, 86400, 300) then
        return false;
      end if;
    end if;
    return hive_private.hive__rl('up-all', 3600, 600);
  exception when others then
    return true;
  end;
end $$;
revoke all on function hive_private.hive__upload_ok() from public, anon, authenticated;
grant execute on function hive_private.hive__upload_ok() to anon, authenticated;

drop policy if exists "hive upload" on storage.objects;
create policy "hive upload" on storage.objects
  for insert to anon
  with check (
    bucket_id = 'hive'
    and (storage.foldername(name))[1] ~ '^[0-9a-f]{64}$'
    and hive_private.hive__upload_ok()
  );


-- (i) new objects in "public" are not reachable with the public key by default ----------------------------
-- Every setup file revokes and grants explicitly, but Supabase's defaults give anon and authenticated
-- everything on new tables and functions in "public". A future table that forgets its revoke would be
-- readable and writable by anyone. These defaults only apply to objects made from now on by the role that
-- runs this file (postgres, in the SQL editor); nothing that exists changes.
alter default privileges in schema public revoke all on tables    from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from public, anon, authenticated;
-- Postgres itself also lets PUBLIC (so anon too) execute every new function, in every schema; that default
-- isn't per schema, so it is taken away for the role that runs this file as a whole.
alter default privileges revoke execute on functions from public;


-- (j) Notes to self: bytes per account and per address ------------------------------------------------------
-- Notes (setup-notes.sql) are rows in public.hive_notes, written only through hive_note_put. Its limits were counts
-- (10 000 notes and 60 a minute; trusted accounts 100 000 and 300) of up to 64 KB each: one free account could store
-- about 650 MB, more than the free plan's whole 500 MB database, in about two hours, and the messages limits of (c)
-- don't see this table. Now a trigger on the table checks, whatever version of hive_note_put is installed:
--   * per account: 25 MB of stored notes (trusted accounts and managers, setup-trusted.sql: 100 MB). The total is
--     kept in hive_private.hive_note_bytes and counted again from scratch every time this file runs. Deleting or
--     shortening notes always works, also over the limit.
--   * per address: notes may grow by 8 MB an hour and 32 MB a day (new notes, and edits that make a note longer;
--     an edit of the same size, like a hidden notes password change sealing every note again, costs nothing).
-- AFTER triggers, so an insert that turns into an update (hive_note_put's "on conflict") is counted once.
-- Skipped when setup-notes.sql isn't installed; run this file again after installing it.
create table if not exists hive_private.hive_note_bytes (
  user_id uuid   primary key,
  bytes   bigint not null default 0
);
alter table hive_private.hive_note_bytes enable row level security;
revoke all on table hive_private.hive_note_bytes from public, anon, authenticated;

create or replace function hive_private.hive_note_brake() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_new  bigint := 0;
  v_old  bigint := 0;
  v_user uuid;
  v_ip   text;
  v_tot  bigint;
  v_cap  bigint := 26214400;  -- 25 MB
begin
  if tg_op <> 'DELETE' then v_new := pg_catalog.octet_length(new.body::text); v_user := new.user_id; end if;
  if tg_op <> 'INSERT' then v_old := pg_catalog.octet_length(old.body::text); v_user := coalesce(v_user, old.user_id); end if;
  if v_new > v_old then
    v_ip := hive_private.hive__ip();
    if v_ip is not null
       and not (hive_private.hive__rl('notes-h:' || v_ip, 3600, 1000000, v_new - v_old, 8388608)
                and hive_private.hive__rl('notes-d:' || v_ip, 86400, 1000000, v_new - v_old, 33554432)) then
      perform hive_private.hive__rl_refuse('Too many notes saved from your network. Wait a while and try again.');
    end if;
  end if;
  insert into hive_private.hive_note_bytes as t (user_id, bytes) values (v_user, greatest(v_new - v_old, 0))
    on conflict (user_id) do update set bytes = greatest(t.bytes + v_new - v_old, 0)
    returning bytes into v_tot;
  if v_new > v_old then
    begin
      v_cap := public.hive__lim(v_user, 26214400, 104857600);  -- trusted: 100 MB (setup-trusted.sql)
    exception when undefined_function then
      null;  -- no trusted accounts installed: everyone has 25 MB
    end;
    if v_tot > v_cap then
      raise exception 'Your notes are full (% MB at most). Delete some notes first.', v_cap / 1048576;
    end if;
  end if;
  return null;
end $$;
revoke all on function hive_private.hive_note_brake() from public, anon, authenticated;

do $$
begin
  if pg_catalog.to_regclass('public.hive_notes') is null then
    raise notice 'Notes to self (setup-notes.sql) is not installed: part (j) skipped.';
    return;
  end if;
  execute 'drop trigger if exists hive_note_brake on public.hive_notes';
  execute 'create trigger hive_note_brake after insert or update or delete on public.hive_notes
             for each row execute function hive_private.hive_note_brake()';
  -- every account's total, counted again from what is stored now
  execute 'delete from hive_private.hive_note_bytes';
  execute 'insert into hive_private.hive_note_bytes (user_id, bytes)
             select user_id, sum(pg_catalog.octet_length(body::text)) from public.hive_notes group by user_id';
end $$;

-- setup-trusted.sql from before 12 Dec 2026 put the "hive-big" upload rule in "public", where the public key could
-- call it through the API. Its new version moves it to hive_private; this only reminds you to run it again.
do $$
begin
  if pg_catalog.to_regprocedure('public.hive__big_ok(text)') is not null then
    raise warning 'public.hive__big_ok is from an old setup-trusted.sql: run setup-trusted.sql again, then this file.';
  end if;
end $$;


-- helpers: callable by the roles the API uses, because triggers and policies run as them, but not
-- through the API itself (hive_private isn't served). They only ever count the caller's own address.
revoke all on function hive_private.hive__ip(), hive_private.hive__rl(text, int, int, bigint, bigint),
                       hive_private.hive__rl_peek(text, int), hive_private.hive__rl_refuse(text),
                       hive_private.hive_ip_brake()
  from public, anon, authenticated;
grant execute on function hive_private.hive__ip(), hive_private.hive__rl(text, int, int, bigint, bigint),
                          hive_private.hive__rl_peek(text, int), hive_private.hive__rl_refuse(text),
                          hive_private.hive_ip_brake()
  to anon, authenticated, service_role;

notify pgrst, 'reload schema';

-- check: should list hive_pre_request (part b is on)
select rolconfig from pg_catalog.pg_roles where rolname = 'authenticator';
