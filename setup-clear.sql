-- Hive "Clear channel": delete a cleared channel's rows from the database, not only hide them.
-- Run this in the Supabase SQL editor AFTER setup-servers.sql. Safe to run more than once: it only
-- (re)creates its own function. Nothing that is stored is changed by running it.
--
-- How a channel is cleared: a moderator (Manage messages in that channel, or the owner) posts a signed
-- {k:"channel-clear", id, upto} event in the server's settings log. Every Hive replays the settings log
-- and from then on hides every row of that channel (and of its threads) up to that row id: messages,
-- edits, reactions, pins, polls, thread starts. That part needs no SQL and works in every server.
--
-- This file adds the real delete for PROTECTED servers (setup-servers.sql). Right after the event, the
-- moderator's Hive calls
--
--   hive_channel_clear(p_server, p_auth, p_rooms, p_upto)
--
-- with the server's manage token (or the owner token), the channel's room and its threads' rooms, and the
-- cut (a row id). It deletes that server's rows in those rooms with an id up to the cut, at most 5000 per
-- call (it returns {deleted, more}; the app calls again while more is true).
--
-- What it can never do:
--   - touch a server that isn't protected, or a protected one without its manage or owner token,
--   - touch another server's rows (only rows whose server column is p_server),
--   - take more than 200 rooms per call.
-- A moderator with the manage token can already delete any row of the server one by one
-- (hive_messages_delete), so this gives nobody a new power; it only does it in bulk.
--
-- Servers that are NOT protected get nothing here, on purpose: the database can't tell who is a
-- moderator there (roles live inside the encrypted, signed settings log), and their room ids are visible
-- to anyone with the public key, so a function without a token would let anyone wipe any channel.
-- There, clearing hides the messages in every Hive, and the encrypted rows stay in the table.
--
-- Not deleted either way: files in the storage bucket (SQL can't delete Storage objects; they are
-- encrypted and nothing points to them anymore), rows from before the server was protected (they are
-- under its old server id), and the clear event itself (it is the record every Hive replays).
--
-- Without this file the app still works: cleared messages are hidden on every screen, and the moderator
-- who cleared is told the rows stay in the database until this file is run.


create or replace function public.hive_channel_clear(p_server text, p_auth text, p_rooms text[], p_upto bigint)
returns json
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.hive_servers;
  n int;
begin
  perform public.hive__hex64(p_server, 'server id');
  if p_rooms is null or pg_catalog.cardinality(p_rooms) = 0 then
    raise exception 'Bad call: the channel''s rooms are needed.';
  end if;
  if pg_catalog.cardinality(p_rooms) > 200 then
    raise exception 'At most 200 rooms per call.';
  end if;
  if exists (select 1 from pg_catalog.unnest(p_rooms) r where r is null or r !~ '^[0-9a-f]{64}$') then
    raise exception 'Bad room id. This needs the newest version of Hive, please reload the page.';
  end if;
  if p_upto is null or p_upto < 1 then
    raise exception 'Bad call: up to which message is missing.';
  end if;
  select * into v from public.hive_servers where id = p_server;
  if not found then raise exception 'This server isn''t protected (or doesn''t exist).'; end if;
  if v.deleted_at is not null then raise exception 'This server was deleted by its owner.'; end if;
  if not public.hive__may_manage(v, p_auth) then
    raise exception 'You don''t have the moderator key of this server.';
  end if;
  delete from public.messages
   where id in (select m.id from public.messages m
                 where m.server = p_server and m.room = any (p_rooms) and m.id <= p_upto
                 order by m.id
                 limit 5000);
  get diagnostics n = row_count;
  return json_build_object('deleted', n, 'more', n >= 5000);
end;
$$;


-- who may call it: the public key (the token check inside is the gate)
revoke all on function public.hive_channel_clear(text, text, text[], bigint) from public, anon, authenticated;
grant execute on function public.hive_channel_clear(text, text, text[], bigint) to anon;

-- PostgREST (the REST API) picks up the new function
notify pgrst, 'reload schema';
