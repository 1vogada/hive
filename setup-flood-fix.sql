-- Run this in the Supabase SQL editor AFTER setup-hardening.sql. Safe to run more than once.
--
-- Fixes the flood brake's per-room count (security audit of 8 Nov 2026, finding H4).
--
-- The old per-room limit counted rows for a room id whatever server id they carried. Room ids
-- are readable in the table, so someone with only the public key could insert 60 junk rows
-- every 10 seconds under random server ids with a victim's room id: that channel (or a friend
-- request inbox, or a protected server's channel through hive_post) then refused every real
-- post. The brake meant to stop floods did the attacker's work.
--
-- Now a room is counted together with its server id: 60 rows in 10 seconds per (server, room).
-- A real channel's rows all carry the same server id (the server's own id, or its protected id
-- once it went through the gate), so chatting is unchanged, and junk under other server ids
-- no longer counts against it. The per-server limit stays as it was.
--
-- The existing index messages_server_created_idx (server, created_at) serves both counts.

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
   where server = new.server
     and room = new.room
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
