-- Run this once in the Supabase SQL editor (Dashboard > SQL Editor > New query).
--
-- The table only ever holds ciphertext. Every server has a secret that lives in the
-- #fragment of its invite link, which browsers never send to any server. From that
-- secret the browser derives the encryption key and the opaque ids below.
--   server: hash identifying the server (used to stream all of its events)
--   room:   hash identifying one channel, or the server's settings log
-- Server names, channel names, user names and message text are all inside ct.

create table if not exists public.messages (
  id         bigint generated always as identity primary key,
  server     text        not null check (server ~ '^[0-9a-f]{64}$'),
  room       text        not null check (room ~ '^[0-9a-f]{64}$'),
  iv         text        not null check (char_length(iv) between 8 and 32),
  ct         text        not null check (char_length(ct) between 1 and 12000),
  created_at timestamptz not null default now()
);

create index if not exists messages_room_created_idx   on public.messages (room, created_at desc);
create index if not exists messages_server_created_idx on public.messages (server, created_at desc);

alter table public.messages enable row level security;

-- Only read + add for the public (anon) key, nothing else, whatever the project defaults are.
revoke all on public.messages from anon, authenticated;
grant select, insert on public.messages to anon;

-- Anyone with the public anon key may read and add rows, never change or delete them.
-- Rows are useless without the secret from an invite link.
drop policy if exists "read messages" on public.messages;
create policy "read messages" on public.messages
  for select to anon using (true);

drop policy if exists "add messages" on public.messages;
create policy "add messages" on public.messages
  for insert to anon
  with check (created_at between now() - interval '1 minute' and now() + interval '1 minute');

-- Live updates.
do $$
begin
  alter publication supabase_realtime add table public.messages;
exception when duplicate_object then null;
end $$;

-- Optional: delete chat messages older than 90 days every night.
-- Careful: this also deletes server/channel setup rows, so a server older than that
-- would lose its channel list. Leave it off unless you want that.
-- Needs the pg_cron extension (Dashboard > Database > Extensions > pg_cron).
-- select cron.schedule('chat-cleanup', '0 3 * * *',
--   $$delete from public.messages where created_at < now() - interval '90 days'$$);
