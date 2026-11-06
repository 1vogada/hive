-- Hive disappearing messages: rows that delete themselves from the database.
-- Run this in the Supabase SQL editor AFTER setup.sql and setup-hardening.sql (and setup-servers.sql if
-- you use protected servers). Safe to run more than once: every step adds what is missing or replaces
-- its own functions. Nothing that is already stored is changed.
--
-- Without this file the app still hides disappearing messages on every screen once they expire (the
-- expiry travels inside the signed, encrypted message), but their ciphertext stays in the table, so
-- anyone who has (or later gets) the server key could still read them. With it:
--
--   messages.expires_at   a plain, nullable time next to each row. The app fills it for messages that
--                         disappear (and for their edits, reactions and pins). NULL: kept forever, as before.
--   hive_sweep()          deletes rows whose expires_at has passed, at most 1000 per call. Every open
--                         Hive calls it now and then (on start and about every 10 minutes, once for all
--                         its tabs). The optional pg_cron job at the end does the same without anyone online.
--   hive_post2(...)       hive_post (setup-servers.sql, protected servers) plus an optional expiry.
--
-- What the database (and anyone with the public key) learns from this: WHICH rows disappear and WHEN.
-- It still can't read them. See "Disappearing messages" in README.md.
--
-- Files: attachments of a disappearing message stay in the storage bucket (SQL can't delete Storage
-- objects). They are encrypted with the server key and only found through the message that points to
-- them, so once the message row is gone nobody can find them again. Clean the bucket by hand if needed.


-- (a) the column --------------------------------------------------------------------------------
alter table public.messages add column if not exists expires_at timestamptz;

-- setup-hardening.sql lets the public key fill only (server, room, iv, ct). Add expires_at to that list;
-- id and created_at stay the database's own. (Column grants add up: the four columns stay granted.)
grant insert (expires_at) on public.messages to anon;


-- (b) only sensible expiry times ----------------------------------------------------------------
-- In the future, and at most 30 days ahead (the app offers 5 minutes to 7 days). A trigger rather than
-- a CHECK constraint: a CHECK that calls now() would fail when an old backup with expired-but-not-yet-
-- swept rows is restored. Rows without an expiry (every older row, every older app) pass untouched.
create or replace function public.hive_expiry_check()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.expires_at is not null
     and (new.expires_at <= pg_catalog.now() or new.expires_at > pg_catalog.now() + interval '30 days 5 minutes') then
    raise exception 'A disappearing message must expire in the future and at most 30 days from now.'
      using errcode = 'P0001', hint = 'hive-expiry';
  end if;
  return new;
end;
$$;
revoke all on function public.hive_expiry_check() from public, anon, authenticated;

drop trigger if exists hive_expiry_check on public.messages;
create trigger hive_expiry_check
  before insert or update of expires_at on public.messages
  for each row execute function public.hive_expiry_check();


-- (c) an index for the sweep (only the rows that expire at all) ---------------------------------
create index if not exists messages_expires_at_idx on public.messages (expires_at) where expires_at is not null;


-- (d) the sweep -----------------------------------------------------------------------------------
-- Deletes up to 1000 expired rows, oldest expiry first, and returns {deleted, more} (more: there may be
-- more to delete, call again). Bounded work per call, and rows another sweep is deleting right now are
-- skipped instead of waited for, so many clients calling it at once is harmless. Anyone may call it: it
-- only ever removes rows whose own expires_at has passed.
create or replace function public.hive_sweep()
returns json
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  n int;
begin
  delete from public.messages
   where id in (select x.id from public.messages x
                 where x.expires_at < pg_catalog.now()
                 order by x.expires_at
                 limit 1000
                 for update skip locked);
  get diagnostics n = row_count;
  return json_build_object('deleted', n, 'more', n >= 1000);
end;
$$;


-- (e) protected servers: posting with an expiry -----------------------------------------------------
-- hive_post (setup-servers.sql) stays exactly as it is, so older apps keep working and running
-- setup-servers.sql again later can't create a second, clashing version of it. hive_post2 posts through
-- hive_post (same tokens, same checks, same flood brake) and then sets the row's expiry.
-- Returns {id, created_at} like hive_post. Needs setup-servers.sql (it calls hive_post).
create or replace function public.hive_post2(p_server text, p_room text, p_iv text, p_ct text, p_token text,
                                             p_expires_at timestamptz default null)
returns json
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r json;
begin
  if p_expires_at is not null
     and (p_expires_at <= pg_catalog.now() or p_expires_at > pg_catalog.now() + interval '30 days 5 minutes') then
    raise exception 'A disappearing message must expire in the future and at most 30 days from now.'
      using errcode = 'P0001', hint = 'hive-expiry';
  end if;
  r := public.hive_post(p_server, p_room, p_iv, p_ct, p_token);
  if p_expires_at is not null then
    update public.messages set expires_at = p_expires_at where id = (r ->> 'id')::bigint;
  end if;
  return r;
end;
$$;


-- (f) who may call what -----------------------------------------------------------------------------
revoke all on function public.hive_sweep(), public.hive_post2(text, text, text, text, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.hive_sweep(), public.hive_post2(text, text, text, text, text, timestamptz) to anon;

-- PostgREST (the REST API) picks up the new column and functions
notify pgrst, 'reload schema';


-- (g) optional: sweep from the database itself, every 5 minutes -----------------------------------
-- Needs the pg_cron extension (Dashboard > Database > Extensions > pg_cron). Without it, expired rows
-- are deleted the next time someone opens Hive.
-- select cron.schedule('hive-sweep', '*/5 * * * *', $$
--   do $do$ begin
--     for i in 1..20 loop exit when not (public.hive_sweep() ->> 'more')::boolean; end loop;
--   end $do$;
-- $$);
-- To stop it again: select cron.unschedule('hive-sweep');
