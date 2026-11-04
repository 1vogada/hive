-- Hive protected servers: a write gate in the database, invites that expire and can be revoked.
-- Run this in the Supabase SQL editor AFTER setup.sql, setup-hardening.sql (and the other setup
-- files you use), and BEFORE the app version that knows about protected servers goes live.
-- Safe to run more than once: tables are only created when missing, functions and the policy are
-- replaced. Nothing that is already stored is changed.
--
-- What it adds (see "Security model" in README.md for the whole picture):
--
--   hive_servers   one row per PROTECTED server. Its id is sha256(proof), where proof is a value the
--                  browser derives from the server secret (HKDF "hive/server-proof/v2"), so only
--                  someone who knows the secret can register a server, and nobody can squat the id
--                  of somebody else's server. A protected server's rows use this id in the
--                  messages.server column (its older rows keep the old id).
--   hive_invites   invites: an id (sha256 of the invite's open token), the invite's encrypted blob,
--                  its own lobby room, expiry, max uses, use count, revoked.
--
--   Rows of a protected server can only be added through hive_post(), which wants a token:
--     write token   derived in the browser from the current server key; everyone who has the key
--                   has it. When the key changes (kick, ban, "Reset server key"), the old token
--                   stops working at once, so a removed member can't post anymore.
--     knock token   derived from the server secret: lets an old member who has no key yet ask for
--                   it in the server's knock room (and nothing else).
--     lobby token   one per invite, only inside the invite's encrypted blob: lets someone who
--                   opened the invite post a join request in that invite's lobby room, while the
--                   invite is valid.
--   Moderators hold a manage token (key changes, real message deletes), the owner an owner token
--   (delete the server, hand the owner token over). They are wrapped to them inside the server.
--
-- The database only ever sees hashes (sha256 of tokens, ids), ciphertext, key version numbers,
-- expiry times and use counts. It never sees a server secret, a key or a token in the clear,
-- except as a hash it compares against.
--
-- Legacy servers (not registered here) keep working exactly as before: direct inserts with the
-- public key, as allowed by setup.sql.
--
-- Errors are exceptions with a readable message (the app shows them). The tokens are 256-bit
-- random values, so there is no lockout counter like the accounts have: guessing one is hopeless.

create extension if not exists pgcrypto with schema extensions;

-- ---------- tables ----------
create table if not exists public.hive_servers (
  id          text primary key check (id ~ '^[0-9a-f]{64}$'),           -- sha256(proof)
  epoch       int  not null default 0 check (epoch >= 0),               -- the server key's version
  write_hash  text not null check (write_hash  ~ '^[0-9a-f]{64}$'),
  manage_hash text not null check (manage_hash ~ '^[0-9a-f]{64}$'),
  owner_hash  text not null check (owner_hash  ~ '^[0-9a-f]{64}$'),
  knock_room  text not null check (knock_room  ~ '^[0-9a-f]{64}$'),
  knock_hash  text not null check (knock_hash  ~ '^[0-9a-f]{64}$'),
  rotated_at  timestamptz not null default now(),
  deleted_at  timestamptz,
  created_at  timestamptz not null default now()
);

create table if not exists public.hive_invites (
  id          text primary key check (id ~ '^[0-9a-f]{64}$'),           -- sha256(open token)
  server      text not null references public.hive_servers (id) on delete cascade,
  blob_iv     text not null check (char_length(blob_iv) between 8 and 32),
  blob_ct     text not null check (char_length(blob_ct) between 1 and 4000),
  lobby_room  text not null check (lobby_room  ~ '^[0-9a-f]{64}$'),
  lobby_hash  text not null check (lobby_hash  ~ '^[0-9a-f]{64}$'),
  revoke_hash text not null check (revoke_hash ~ '^[0-9a-f]{64}$'),
  expires_at  timestamptz,                                              -- null: never
  max_uses    int check (max_uses is null or max_uses between 1 and 1000), -- null: no limit
  uses        int not null default 0,
  revoked     boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists hive_invites_server_idx on public.hive_invites (server);
create index if not exists hive_invites_lobby_idx  on public.hive_invites (lobby_room);

-- Like the account tables: the public key can't touch them at all (RLS on, no policies, no grants).
-- Only the functions below (security definer) read and write them.
alter table public.hive_servers enable row level security;
alter table public.hive_invites enable row level security;
revoke all on table public.hive_servers, public.hive_invites from public, anon, authenticated;


-- ---------- internal helpers ----------

-- sha256 of a token, as 64 hex characters (what the browser computes too: sha256 of the token's text)
create or replace function public.hive__h(p text) returns text
language sql immutable set search_path = '' as $$
  select encode(extensions.digest(coalesce(p, ''), 'sha256'), 'hex')
$$;

-- a hash, id or token from the browser: exactly 64 lowercase hex characters
create or replace function public.hive__hex64(p text, p_what text) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p is null or p !~ '^[0-9a-f]{64}$' then
    raise exception 'Bad %. This needs the newest version of Hive, please reload the page.', p_what;
  end if;
end $$;

-- the server row, locked for the rest of the transaction; refuses unknown and deleted servers
create or replace function public.hive__server(p_server text) returns public.hive_servers
language plpgsql volatile security definer set search_path = '' as $$
declare v public.hive_servers;
begin
  select * into v from public.hive_servers where id = p_server for update;
  if not found then raise exception 'This server isn''t protected (or doesn''t exist).'; end if;
  if v.deleted_at is not null then raise exception 'This server was deleted by its owner.'; end if;
  return v;
end $$;

-- may this token manage the server? (the manage token, or the owner token, which can do everything)
create or replace function public.hive__may_manage(v public.hive_servers, p_auth text) returns boolean
language sql immutable set search_path = '' as $$
  select public.hive__h(p_auth) in (v.manage_hash, v.owner_hash)
$$;

-- Used by the insert policy below: true when the server id is NOT a protected server. Security
-- definer, because the public key can't read hive_servers itself.
create or replace function public.hive__open(p_server text) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.hive_servers where id = p_server)
$$;


-- ---------- the write gate ----------
-- Same policy as setup.sql, plus: rows for a protected server can't be added directly. They come in
-- through hive_post (which runs as the table owner, so this policy doesn't apply to it; the flood
-- brake trigger from setup-hardening.sql still does, and realtime still sees the insert).
drop policy if exists "add messages" on public.messages;
create policy "add messages" on public.messages
  for insert to anon
  with check (
    created_at between now() - interval '1 minute' and now() + interval '1 minute'
    and public.hive__open(server)
  );

-- Adds one row to a protected server. p_token is one of:
--   the write token (sha256 = write_hash): any room of the server,
--   the knock token (sha256 = knock_hash): only the server's knock room,
--   an invite's lobby token: only that invite's lobby room, while the invite is valid.
-- Returns {id, created_at} of the new row.
create or replace function public.hive_post(p_server text, p_room text, p_iv text, p_ct text, p_token text) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  v   public.hive_servers;
  v_h text := public.hive__h(p_token);
  r   public.messages;
begin
  perform public.hive__hex64(p_server, 'server id');
  perform public.hive__hex64(p_room, 'room id');
  select * into v from public.hive_servers where id = p_server;
  if not found then raise exception 'This server isn''t protected (or doesn''t exist).'; end if;
  if v.deleted_at is not null then raise exception 'This server was deleted by its owner.'; end if;
  if v_h = v.write_hash then
    null;
  elsif p_room = v.knock_room and v_h = v.knock_hash then
    null;
  elsif exists (select 1 from public.hive_invites i
                 where i.server = p_server and i.lobby_room = p_room and i.lobby_hash = v_h
                   and not i.revoked and (i.expires_at is null or i.expires_at > now())) then
    null;
  else
    raise exception 'The server key changed, or you are no longer in this server.'
      using errcode = 'P0001', hint = 'hive-stale';
  end if;
  insert into public.messages (server, room, iv, ct) values (p_server, p_room, p_iv, p_ct)
    returning * into r;
  return json_build_object('id', r.id, 'created_at', r.created_at);
end $$;


-- ---------- servers ----------

-- Is this a protected server, at which key version, deleted? Anyone may ask: the id is public anyway
-- (it is in every row the server has). The app also calls it to find out whether this SQL is set up.
create or replace function public.hive_server_info(p_server text) returns json
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select json_build_object('registered', true, 'epoch', s.epoch, 'deleted', s.deleted_at is not null)
       from public.hive_servers s where s.id = p_server),
    json_build_object('registered', false))
$$;

-- Turns a server into a protected server. p_proof is the browser's proof value (64 hex); the id
-- is sha256(p_proof). p_epoch: 0 for a brand new server, 1 for an existing one being protected
-- (its old key is in old invite links, so it starts on a new key). First registration wins; the
-- same owner registering again with the same hashes (a retry) is fine. Returns {id, epoch}.
create or replace function public.hive_server_register(p_proof text, p_epoch int, p_write_hash text, p_manage_hash text,
                                                       p_owner_hash text, p_knock_room text, p_knock_hash text) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id text;
  v    public.hive_servers;
begin
  perform public.hive__hex64(p_proof, 'proof');
  perform public.hive__hex64(p_write_hash, 'write hash');
  perform public.hive__hex64(p_manage_hash, 'manage hash');
  perform public.hive__hex64(p_owner_hash, 'owner hash');
  perform public.hive__hex64(p_knock_room, 'knock room');
  perform public.hive__hex64(p_knock_hash, 'knock hash');
  if p_epoch is null or p_epoch not in (0, 1) then raise exception 'Bad key version.'; end if;
  v_id := public.hive__h(p_proof);
  select * into v from public.hive_servers where id = v_id;
  if found then
    if v.deleted_at is null and v.owner_hash = p_owner_hash and v.write_hash = p_write_hash then
      return json_build_object('id', v.id, 'epoch', v.epoch); -- the same registration again
    end if;
    raise exception 'This server is already protected.';
  end if;
  if (select count(*) from public.hive_servers where created_at > now() - interval '1 hour') >= 500 then
    raise exception 'Too many new protected servers right now. Please try again later.';
  end if;
  insert into public.hive_servers (id, epoch, write_hash, manage_hash, owner_hash, knock_room, knock_hash)
    values (v_id, p_epoch, p_write_hash, p_manage_hash, p_owner_hash, p_knock_room, p_knock_hash);
  return json_build_object('id', v_id, 'epoch', p_epoch);
end $$;

-- A new server key (kick, ban, "Reset server key"): needs the manage (or owner) token. p_epoch must
-- be the current version + 1, so two moderators changing the key at the same moment can't both win.
-- The old write token stops working right away. p_manage_hash: the new manage token's hash (each
-- new key comes with a new manage token, so a removed moderator loses theirs too). Returns {epoch}.
create or replace function public.hive_server_rotate(p_server text, p_auth text, p_epoch int, p_write_hash text, p_manage_hash text) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare v public.hive_servers := public.hive__server(p_server);
begin
  perform public.hive__hex64(p_write_hash, 'write hash');
  perform public.hive__hex64(p_manage_hash, 'manage hash');
  if not public.hive__may_manage(v, p_auth) then
    raise exception 'You don''t have the moderator key of this server.';
  end if;
  if p_epoch is null or p_epoch <> v.epoch + 1 then
    raise exception 'Someone else changed the server key just now. Please try again.' using hint = 'hive-epoch';
  end if;
  update public.hive_servers
     set epoch = p_epoch, write_hash = p_write_hash, manage_hash = p_manage_hash, rotated_at = now()
   where id = v.id;
  return json_build_object('epoch', p_epoch);
end $$;

-- A new manage token without a new server key (manage or owner token). Returns {ok}.
create or replace function public.hive_server_set_manage(p_server text, p_auth text, p_manage_hash text) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare v public.hive_servers := public.hive__server(p_server);
begin
  perform public.hive__hex64(p_manage_hash, 'manage hash');
  if not public.hive__may_manage(v, p_auth) then
    raise exception 'You don''t have the moderator key of this server.';
  end if;
  update public.hive_servers set manage_hash = p_manage_hash where id = v.id;
  return json_build_object('ok', true);
end $$;

-- A new owner token (ownership transfer: the old owner hands the new token to the new owner).
-- Needs the current owner token. Returns {ok}.
create or replace function public.hive_server_set_owner(p_server text, p_owner text, p_owner_hash text) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare v public.hive_servers := public.hive__server(p_server);
begin
  perform public.hive__hex64(p_owner_hash, 'owner hash');
  if public.hive__h(p_owner) <> v.owner_hash then
    raise exception 'Only the owner can do that.';
  end if;
  update public.hive_servers set owner_hash = p_owner_hash where id = v.id;
  return json_build_object('ok', true);
end $$;

-- Deletes the server for real (owner token): every row it has under its protected id and every
-- invite. Rows from before it was protected (under its old id) and files in the storage bucket
-- stay, as ciphertext. The server row stays, marked deleted, so nobody can register the id again.
-- Returns {deleted: number of rows}.
create or replace function public.hive_server_delete(p_server text, p_owner text) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  v public.hive_servers := public.hive__server(p_server);
  n int;
begin
  if public.hive__h(p_owner) <> v.owner_hash then
    raise exception 'Only the owner can delete the server.';
  end if;
  delete from public.messages where server = v.id;
  get diagnostics n = row_count;
  delete from public.hive_invites where server = v.id;
  update public.hive_servers set deleted_at = now() where id = v.id;
  return json_build_object('deleted', n);
end $$;

-- Real deletes of messages (manage or owner token): rows of this server with these ids. At most 500
-- per call; ids of other servers are ignored. Returns {deleted}.
create or replace function public.hive_messages_delete(p_server text, p_auth text, p_ids bigint[]) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  v public.hive_servers := public.hive__server(p_server);
  n int;
begin
  if not public.hive__may_manage(v, p_auth) then
    raise exception 'You don''t have the moderator key of this server.';
  end if;
  if p_ids is null or cardinality(p_ids) = 0 then return json_build_object('deleted', 0); end if;
  if cardinality(p_ids) > 500 then raise exception 'Too many messages at once (500 at most).'; end if;
  delete from public.messages where server = v.id and id = any (p_ids);
  get diagnostics n = row_count;
  return json_build_object('deleted', n);
end $$;


-- ---------- invites ----------

-- A new invite (write token: only members can make one; who may is up to the server's roles, which
-- the database can't see). p_id = sha256(open token). p_iv/p_ct: the invite blob, encrypted in the
-- browser with a key from the invite link (the server id, the lobby secret, the server's name).
-- p_expires_in: seconds (1 minute to 30 days) or null for never. p_max_uses: 1..1000 or null.
-- Returns {id, expires_at}.
create or replace function public.hive_invite_create(p_server text, p_token text, p_id text, p_iv text, p_ct text,
                                                     p_lobby_room text, p_lobby_hash text, p_revoke_hash text,
                                                     p_expires_in int, p_max_uses int) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  v   public.hive_servers := public.hive__server(p_server);
  v_x timestamptz;
begin
  if public.hive__h(p_token) <> v.write_hash then
    raise exception 'The server key changed, or you are no longer in this server.' using hint = 'hive-stale';
  end if;
  perform public.hive__hex64(p_id, 'invite id');
  perform public.hive__hex64(p_lobby_room, 'lobby room');
  perform public.hive__hex64(p_lobby_hash, 'lobby hash');
  perform public.hive__hex64(p_revoke_hash, 'revoke hash');
  if p_iv is null or char_length(p_iv) not between 8 and 32 or p_ct is null or char_length(p_ct) not between 1 and 4000 then
    raise exception 'Bad invite.';
  end if;
  if p_expires_in is not null and p_expires_in not between 60 and 30 * 86400 then
    raise exception 'Invites expire after 1 minute to 30 days, or never.';
  end if;
  if p_max_uses is not null and p_max_uses not between 1 and 1000 then
    raise exception 'Invites can be used 1 to 1000 times, or without a limit.';
  end if;
  if (select count(*) from public.hive_invites
       where server = v.id and not revoked and (expires_at is null or expires_at > now())) >= 500 then
    raise exception 'This server has too many open invites. Revoke some first.';
  end if;
  v_x := case when p_expires_in is null then null else now() + make_interval(secs => p_expires_in) end;
  begin
    insert into public.hive_invites (id, server, blob_iv, blob_ct, lobby_room, lobby_hash, revoke_hash, expires_at, max_uses)
      values (p_id, v.id, p_iv, p_ct, p_lobby_room, p_lobby_hash, p_revoke_hash, v_x, p_max_uses);
  exception when unique_violation then
    raise exception 'That invite exists already.';
  end;
  return json_build_object('id', p_id, 'expires_at', v_x);
end $$;

-- Opens an invite (the token from the invite link): counts one use and returns {server, iv, ct},
-- the encrypted blob. Refused when it is unknown, revoked, expired or used up.
create or replace function public.hive_invite_open(p_token text) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  i public.hive_invites;
  v public.hive_servers;
begin
  select * into i from public.hive_invites where id = public.hive__h(p_token) for update;
  if not found then raise exception 'This invite link doesn''t work. It may be mistyped, or it was deleted with its server.'; end if;
  select * into v from public.hive_servers where id = i.server;
  if v.deleted_at is not null then raise exception 'This server was deleted by its owner.'; end if;
  if i.revoked then raise exception 'This invite was revoked.'; end if;
  if i.expires_at is not null and i.expires_at <= now() then raise exception 'This invite has expired.'; end if;
  if i.max_uses is not null and i.uses >= i.max_uses then raise exception 'This invite has been used up.'; end if;
  update public.hive_invites set uses = uses + 1 where id = i.id;
  return json_build_object('server', i.server, 'iv', i.blob_iv, 'ct', i.blob_ct);
end $$;

-- Revokes an invite: p_auth is its revoke token (derived from the invite link) or the server's
-- manage or owner token. Returns {ok}.
create or replace function public.hive_invite_revoke(p_id text, p_auth text) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare
  i public.hive_invites;
  v public.hive_servers;
begin
  select * into i from public.hive_invites where id = p_id for update;
  if not found then raise exception 'Unknown invite.'; end if;
  select * into v from public.hive_servers where id = i.server;
  if public.hive__h(p_auth) <> i.revoke_hash and not public.hive__may_manage(v, p_auth) then
    raise exception 'You can''t revoke this invite.';
  end if;
  update public.hive_invites set revoked = true where id = i.id;
  return json_build_object('ok', true);
end $$;

-- The server's invites as the database knows them (write token): [{id, uses, max_uses, expires_at,
-- revoked, created_at}], newest first, at most 500. Who made them and their links are inside the
-- server's encrypted settings, not here.
create or replace function public.hive_invite_list(p_server text, p_token text) returns json
language plpgsql stable security definer set search_path = '' as $$
declare v public.hive_servers;
begin
  select * into v from public.hive_servers where id = p_server;
  if not found or v.deleted_at is not null then raise exception 'This server isn''t protected (or doesn''t exist).'; end if;
  if public.hive__h(p_token) <> v.write_hash then
    raise exception 'The server key changed, or you are no longer in this server.' using hint = 'hive-stale';
  end if;
  return coalesce((select json_agg(x) from (
    select id, uses, max_uses, expires_at, revoked, created_at from public.hive_invites
     where server = v.id order by created_at desc limit 500) x), '[]'::json);
end $$;


-- ---------- who may call what ----------
revoke all on function
  public.hive__h(text), public.hive__hex64(text, text), public.hive__server(text),
  public.hive__may_manage(public.hive_servers, text), public.hive__open(text),
  public.hive_post(text, text, text, text, text), public.hive_server_info(text),
  public.hive_server_register(text, int, text, text, text, text, text),
  public.hive_server_rotate(text, text, int, text, text), public.hive_server_set_manage(text, text, text),
  public.hive_server_set_owner(text, text, text), public.hive_server_delete(text, text),
  public.hive_messages_delete(text, text, bigint[]),
  public.hive_invite_create(text, text, text, text, text, text, text, text, int, int),
  public.hive_invite_open(text), public.hive_invite_revoke(text, text), public.hive_invite_list(text, text)
from public, anon, authenticated;

-- the insert policy calls hive__open as the inserting role
grant execute on function public.hive__open(text) to anon, authenticated;

grant execute on function
  public.hive_post(text, text, text, text, text), public.hive_server_info(text),
  public.hive_server_register(text, int, text, text, text, text, text),
  public.hive_server_rotate(text, text, int, text, text), public.hive_server_set_manage(text, text, text),
  public.hive_server_set_owner(text, text, text), public.hive_server_delete(text, text),
  public.hive_messages_delete(text, text, bigint[]),
  public.hive_invite_create(text, text, text, text, text, text, text, text, int, int),
  public.hive_invite_open(text), public.hive_invite_revoke(text, text), public.hive_invite_list(text, text)
to anon;


-- ---------- the storage bucket: not gated ----------
-- Files (setup-storage.sql) go to Supabase Storage, which this SQL can't put behind a token: the
-- public key can still upload into any server's folder. Files of protected servers are encrypted
-- with the server key of the moment, so a removed member can't read new ones, and they are only
-- found through the messages that point to them. Deleting a message or a server leaves its files in
-- the bucket, as ciphertext.
