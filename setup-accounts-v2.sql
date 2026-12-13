-- Hive accounts, version 2: the database never sees your password or recovery code.
-- Run this in the Supabase SQL editor AFTER setup-accounts.sql. Safe to run more than once:
-- it only adds a column and (re)creates the functions below; nothing is dropped or changed.
--
-- Why: with setup-accounts.sql the app sends the password and the recovery code to Postgres,
-- which hashes them with bcrypt. Whoever runs the database (or reads its logs) could see them on
-- the way in, so nothing encrypted with a password-derived key would be private from them.
--
-- Version 2 does the key stretching in the browser:
--   master   = PBKDF2-SHA256(password, salt "hive/v2/" + username, 600 000 iterations)
--   auth     = HKDF-SHA256(master, info "hive/auth")   -> 64 hex chars, sent here as the "password"
--   vault    = HKDF-SHA256(master, info "hive/vault")  -> AES key, never leaves the browser
-- and the same for the recovery code (salt "hive/v2-rc/" + username): rc auth and rc vault.
-- The browser also makes the recovery code itself, so the database never knows it either.
-- Postgres stores bcrypt(auth) and bcrypt(rc auth) in the same columns as before, and the vault
-- (a random key wrapped with "vault" and with "rc vault", see docs/accounts.md) as user data "vault".
--
-- hive_users.kdf says which kind an account is: 1 = old (password sent as is), 2 = new.
-- Old accounts keep working with the old functions (older app versions), and the new app moves
-- them to version 2 the next time they sign in (hive_upgrade_kdf).
--
-- Same rules as setup-accounts.sql: wrong secrets come back as {"error": "..."} (an exception
-- would roll back the failed-try counter), the 10th wrong try in a row locks the account for
-- 15 minutes, bad input raises an exception with a readable message.

-- ---------- table change ----------
alter table public.hive_users add column if not exists kdf smallint not null default 1;

-- ---------- internal helpers (not callable by the app) ----------

-- a derived secret from the browser: exactly 64 lowercase hex characters (256 bits).
-- Anything else means an old app version or a bug, never a person's real password.
create or replace function public.hive__check_auth(p_auth text) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p_auth is null or p_auth !~ '^[0-9a-f]{64}$' then
    raise exception 'This needs the newest version of Hive. Please reload the page.';
  end if;
end $$;

-- the wrapped vault key {v, pw:{iv,ct}, rc:{iv,ct}}: only checked for shape and size, it's
-- ciphertext to us. null = leave the stored vault as it is.
create or replace function public.hive__check_vault(p_vault jsonb) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p_vault is null then return; end if;
  if jsonb_typeof(p_vault) <> 'object' or octet_length(p_vault::text) > 8192 then
    raise exception 'Bad vault.';
  end if;
end $$;

-- write one user data key, with the same limits as hive_set (20 keys, 256 KB each)
create or replace function public.hive__put(p_user uuid, p_key text, p_value jsonb) returns void
language plpgsql volatile set search_path = '' as $$
begin
  if p_value is null then return; end if;
  if octet_length(p_value::text) > 262144 then raise exception 'That is too much data to save (256 KB at most).'; end if;
  if not exists (select 1 from public.hive_user_data where user_id = p_user and key = p_key)
     and (select count(*) from public.hive_user_data where user_id = p_user) >= 20 then
    raise exception 'Too many saved settings for this account.';
  end if;
  insert into public.hive_user_data (user_id, key, value, updated_at)
    values (p_user, p_key, p_value, now())
    on conflict (user_id, key) do update set value = excluded.value, updated_at = excluded.updated_at;
end $$;

-- ---------- functions the app calls ----------

-- Which sign-in an account uses, asked before signing in or recovering: the browser has to know
-- whether to send the password as is (1) or to derive "auth" from it first (2).
-- Unknown usernames say 2 (what a new account would be), so this tells nothing that signing up
-- ("That username is taken") doesn't already tell: only that an existing account is still old.
create or replace function public.hive_kdf(p_username text) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce((select kdf::int from public.hive_users where username = lower(btrim(coalesce(p_username, '')))), 2)
$$;

-- New account, version 2 from the start. p_auth and p_rc_auth are derived in the browser from the
-- password and from a recovery code the browser made (the database never sees either).
-- p_vault (optional) is stored as user data "vault" in the same transaction, so an account never
-- exists without the vault its first device made. Returns {token, username}.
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

-- Signing in needs nothing new: hive_login(p_username, p_password) from setup-accounts.sql
-- compares bcrypt hashes, and for a version 2 account the "password" the browser sends is auth.

-- Moves an old (version 1) account to version 2, right after a normal hive_login with the real
-- password (the last time the database sees it). Checks that password again, then replaces both
-- hashes at once: the password hash with bcrypt(auth), the old server-made recovery code with
-- bcrypt(rc auth) of a new code the browser made (the old code stops working). Stores p_vault.
-- Other sessions stay signed in. Returns {ok: true}.
create or replace function public.hive_upgrade_kdf(p_token text, p_old_password text, p_auth text, p_rc_auth text, p_vault jsonb default null) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id uuid := public.hive__need_user(p_token);
  u public.hive_users;
begin
  perform public.hive__check_auth(p_auth);
  perform public.hive__check_auth(p_rc_auth);
  perform public.hive__check_vault(p_vault);
  select * into u from public.hive_users where id = v_id for update;
  if u.kdf <> 1 then
    raise exception 'This account already uses the new sign-in.';
  end if;
  if u.locked_until > now() then
    return json_build_object('error', public.hive__locked_msg(u.locked_until));
  end if;
  if u.pass_hash <> extensions.crypt(coalesce(p_old_password, ''), u.pass_hash) then
    return json_build_object('error', public.hive__fail(u.id, 'The current password is wrong.'));
  end if;
  update public.hive_users
     set pass_hash     = extensions.crypt(p_auth, extensions.gen_salt('bf', 10)),
         recovery_hash = extensions.crypt(p_rc_auth, extensions.gen_salt('bf', 10)),
         kdf           = 2,
         failed_count  = 0,
         locked_until  = null
   where id = u.id;
  perform public.hive__put(u.id, 'vault', p_vault);
  return json_build_object('ok', true);
end $$;

-- Recovery, step 1 (version 2 accounts): the wrapped vault for someone who knows the recovery code.
-- Recovering needs the vault key BEFORE the new secrets can be set: the browser unwraps it with the
-- code's rc vault key and wraps it again under the new password and new code (step 2 below).
-- Checks rc auth like a password (failed tries count, lockout). Changes nothing else.
-- Returns {vault} (null when the account has none) or {error}.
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
  update public.hive_users set failed_count = 0, locked_until = null where id = u.id;
  return json_build_object('vault', (select value from public.hive_user_data where user_id = u.id and key = 'vault'));
end $$;

-- Recovery, step 2 / forgot the password (version 2 accounts): the browser derives rc auth from the recovery code,
-- and sends auth for the new password plus rc auth of a NEW recovery code it made (the old code
-- stops working). p_vault is the vault key wrapped again under both new secrets; it is stored in
-- the same transaction, so the vault and the hashes can't get out of step.
-- Signs out every session and returns {token, username} for a new one.
-- Version 1 accounts use hive_recover from setup-accounts.sql (the app then upgrades them).
create or replace function public.hive_recover_v2(p_username text, p_rc_auth text, p_new_auth text, p_new_rc_auth text, p_vault jsonb default null) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_name text := lower(btrim(coalesce(p_username, '')));
  u public.hive_users;
begin
  perform public.hive__check_auth(p_new_auth);
  perform public.hive__check_auth(p_new_rc_auth);
  perform public.hive__check_vault(p_vault);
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
  update public.hive_users
     set pass_hash     = extensions.crypt(p_new_auth, extensions.gen_salt('bf', 10)),
         recovery_hash = extensions.crypt(p_new_rc_auth, extensions.gen_salt('bf', 10)),
         failed_count  = 0,
         locked_until  = null
   where id = u.id;
  delete from public.hive_sessions where user_id = u.id;
  perform public.hive__put(u.id, 'vault', p_vault);
  return json_build_object('token', public.hive__new_token(u.id), 'username', u.username);
end $$;

-- Change password (version 2 accounts): old auth and new auth, both derived in the browser.
-- p_vault is the vault key wrapped under the new password (the recovery code's wrap is unchanged),
-- stored in the same transaction. Keeps this session, signs out the others. Returns {ok: true}.
create or replace function public.hive_change_auth(p_token text, p_old_auth text, p_new_auth text, p_vault jsonb default null) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id uuid := public.hive__need_user(p_token);
  u public.hive_users;
begin
  perform public.hive__check_auth(p_new_auth);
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
  update public.hive_users
     set pass_hash = extensions.crypt(p_new_auth, extensions.gen_salt('bf', 10)), failed_count = 0, locked_until = null
   where id = u.id;
  delete from public.hive_sessions
   where user_id = u.id and token_hash <> encode(extensions.digest(p_token, 'sha256'), 'hex');
  perform public.hive__put(u.id, 'vault', p_vault);
  return json_build_object('ok', true);
end $$;

-- ---------- who may call what ----------
revoke all on function
  public.hive__check_auth(text), public.hive__check_vault(jsonb), public.hive__put(uuid, text, jsonb),
  public.hive_kdf(text), public.hive_signup_v2(text, text, text, jsonb),
  public.hive_upgrade_kdf(text, text, text, text, jsonb),
  public.hive_recover_vault(text, text), public.hive_recover_v2(text, text, text, text, jsonb),
  public.hive_change_auth(text, text, text, jsonb)
from public, anon, authenticated;

grant execute on function
  public.hive_kdf(text), public.hive_signup_v2(text, text, text, jsonb),
  public.hive_upgrade_kdf(text, text, text, text, jsonb),
  public.hive_recover_vault(text, text), public.hive_recover_v2(text, text, text, text, jsonb),
  public.hive_change_auth(text, text, text, jsonb)
to anon;

-- ---------- guard: the vault only changes together with a password check ----------
-- hive_set (setup-accounts.sql) only needs a session token. Without this guard, someone who stole
-- a token could overwrite or wipe the wrapped vault key and lock the owner out of their synced
-- identity. Same function as before, plus one rule: the key "vault" is refused here; it is only
-- written by hive_signup_v2 / hive_upgrade_kdf / hive_recover_v2 / hive_change_auth above.
create or replace function public.hive_set(p_token text, p_key text, p_value jsonb) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id uuid := public.hive__need_user(p_token);
begin
  if p_key is null or p_key !~ '^[a-z0-9_-]{1,40}$' then raise exception 'Bad key.'; end if;
  if p_key = 'vault' then raise exception 'The vault can only change together with your password.'; end if;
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
revoke all on function public.hive_set(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.hive_set(text, text, jsonb) to anon;
