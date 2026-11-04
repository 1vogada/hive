-- Run this in the Supabase SQL editor after setup.sql (and setup-storage.sql / setup-accounts.sql
-- if you use them). Safe to run again: every step replaces or skips what is already there.
--
-- What it does:
--   (a) created_at is always the database's own clock, never a value sent by a client.
--   (b) indexes for reading a room / a server by row id (the app pages by id now).
--   (c) a flood brake: too many rows for one server or one room in 10 seconds are refused.
--   (d) nothing for the storage bucket, see the note at the end.
--
-- It does NOT make the public key harmless: anyone with it can still add rows (up to the
-- brake's rate) to any server or room id they can see in the table. The app skips rows it
-- can't decrypt, and reads the whole settings log by id, so junk costs time but can't hide
-- a server's name or channels. See "Security model" in README.md.


-- (a) created_at = the database's time ---------------------------------------------------------
-- Until now a client could send its own created_at (the policy in setup.sql allows +-1 minute),
-- and a row dated a minute ahead could make other clients skip rows when they caught up.
-- With column-level privileges the public key can only fill server, room, iv and ct;
-- id comes from the identity and created_at from its default now(). A request that names
-- created_at (or id) is refused with "permission denied".
--
-- The app, tools/claude-channel.mjs and mcp/hive-mcp.mjs only ever send those four columns.
-- Reading the new row back (insert ... returning, which supabase-js .insert().select() and
-- "Prefer: return=representation" use) needs SELECT on the returned columns, which anon keeps
-- from setup.sql, so that keeps working.
revoke insert on public.messages from anon;
grant insert (server, room, iv, ct) on public.messages to anon;
-- The policy "add messages" from setup.sql (created_at within a minute of now) stays as it is;
-- it is now always true, and harmless.


-- (b) indexes for paging by id -----------------------------------------------------------------
-- The app reads a room with "room = ? and id > ? order by id" (catch-up, settings log) and
-- "room = ? [and id < ?] order by id desc" (history). The (server, id) one is for tools that read
-- a whole server. The older created_at indexes stay: the flood brake below and some tools use them.
create index if not exists messages_room_id_idx   on public.messages (room, id);
create index if not exists messages_server_id_idx on public.messages (server, id);


-- (c) flood brake ------------------------------------------------------------------------------
-- More than 60 rows in 10 seconds for one server id, or for one room id, is refused with a
-- readable error (HTTP 400 from the REST API). Normal chatting stays far below that; a script
-- pouring junk into a server is slowed to 6 rows a second.
--
-- Both ids are checked because they are not tied together in the database (both are hashes of
-- a secret it never sees): someone could put a victim's room id next to random server ids to
-- get around a per-server limit, so the room gets its own limit too.
--
-- A transaction-level advisory lock per server makes concurrent inserts for the same server wait
-- for each other, so the per-server count is exact instead of racy (the per-room count can be off
-- by a few when many different server ids write to one room at the same moment). One request inserting many rows at once
-- counts every row (a BEFORE ROW trigger sees the rows inserted earlier in the same statement),
-- and the whole request fails when it goes over.
--
-- security definer + empty search_path: the function runs as its owner with nothing on the
-- search path, so every name in it is schema-qualified and nobody can shadow them.
create or replace function public.hive_flood_brake()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  per_server int;
  per_room   int;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('hive-flood:' || new.server, 0));

  select count(*) into per_server
    from public.messages
   where server = new.server
     and created_at > pg_catalog.now() - interval '10 seconds';
  if per_server >= 60 then
    raise exception 'Too many messages: this server got more than 60 in the last 10 seconds. Wait a few seconds and try again.'
      using errcode = 'P0001', hint = 'Hive flood brake (setup-hardening.sql)';
  end if;

  select count(*) into per_room
    from public.messages
   where room = new.room
     and created_at > pg_catalog.now() - interval '10 seconds';
  if per_room >= 60 then
    raise exception 'Too many messages: this channel got more than 60 in the last 10 seconds. Wait a few seconds and try again.'
      using errcode = 'P0001', hint = 'Hive flood brake (setup-hardening.sql)';
  end if;

  return new;
end;
$$;

-- only the trigger calls it
revoke all on function public.hive_flood_brake() from public, anon, authenticated;

drop trigger if exists hive_flood_brake on public.messages;
create trigger hive_flood_brake
  before insert on public.messages
  for each row execute function public.hive_flood_brake();


-- (d) storage bucket: not possible here --------------------------------------------------------
-- Uploads to the "hive" bucket (setup-storage.sql) go through Supabase Storage, which inserts into
-- storage.objects as its own role. A trigger on that Supabase-owned table is not something this
-- project should rely on (Supabase may replace the table on upgrades), and policies can't count
-- recent uploads. The bucket keeps its 10 MB per-file limit; the project's storage quota is the
-- only overall limit. Skipped on purpose.
