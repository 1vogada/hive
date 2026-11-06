-- Hive status: tells every Hive (browser, MCP server, tools) when the database was reset.
-- Run this once in the Supabase SQL editor (Dashboard > SQL Editor > New query), after setup.sql.
-- Safe to run again: the table is only created when missing, the function is replaced, and an
-- existing reset count is never changed.
--
-- What it adds:
--   hive_meta          a tiny key/value table for facts about this Hive as a whole. One key for now:
--                      'reset' = {"epoch": 0, "at": null, "note": null, "scope": "all"}.
--                      epoch counts the resets: 0 = never reset, then 1, 2, 3, ...
--   hive_reset_info()  returns that 'reset' record. The app calls it with the public key at every
--                      start (and again when something looks gone). A device that remembers a lower
--                      epoch than the database's wipes its account and server data, keeps its look
--                      and feel, and tells the person "Hive was reset".
--
-- The reset itself is reset-everything.sql: it empties the tables and adds 1 to the epoch.
--
-- Like the account and server tables, the public key can't touch hive_meta at all (RLS on, no
-- policies, no grants). It can only call hive_reset_info(), which reads one key and nothing else.

-- ---------- table ----------
create table if not exists public.hive_meta (
  key        text        primary key check (key ~ '^[a-z0-9_-]{1,40}$'),
  value      jsonb       not null,
  updated_at timestamptz not null default now()
);

alter table public.hive_meta enable row level security;
-- no policies on purpose: only the function below (running as its owner) reads it
revoke all on table public.hive_meta from public, anon, authenticated;

-- the reset record, "never reset" on a database that doesn't have one yet
insert into public.hive_meta (key, value)
values ('reset', '{"epoch": 0, "at": null, "note": null, "scope": "all"}'::jsonb)
on conflict (key) do nothing;


-- ---------- the function the app calls ----------
-- {epoch int, at timestamptz | null, note text | null, scope text}
--   epoch  how many times this Hive was reset (0 = never)
--   at     when the last reset happened (database time)
--   note   what the person running it wanted to say (shown in the app, plain text)
--   scope  what was reset: "all" for now. A later partial reset could say "accounts" or "servers";
--          apps that don't know a scope treat it as "all".
-- security definer + empty search_path: runs as its owner with nothing on the search path, so every
-- name in it is schema-qualified and nobody can shadow them.
create or replace function public.hive_reset_info() returns json
language sql stable security definer set search_path = '' as $$
  select pg_catalog.json_build_object(
    'epoch', coalesce((m.value ->> 'epoch')::int, 0),
    'at',    (m.value ->> 'at')::timestamptz,
    'note',  m.value ->> 'note',
    'scope', coalesce(m.value ->> 'scope', 'all')
  )
  from (select 1) as one
  left join public.hive_meta m on m.key = 'reset'
$$;

-- ---------- who may call it ----------
revoke all on function public.hive_reset_info() from public, anon, authenticated;
grant execute on function public.hive_reset_info() to anon;

-- check: should show {"epoch" : 0, "at" : null, "note" : null, "scope" : "all"} on a Hive that was never reset
select public.hive_reset_info();
