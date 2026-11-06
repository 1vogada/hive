-- ============================================================================================
--  RESET EVERYTHING: deletes every account, every server and every message of this Hive.
--  THERE IS NO UNDO. Nobody (not even you) can get any of it back afterwards.
-- ============================================================================================
--
-- 1. Change the note just below if you like (plain text, shown to everyone in the app).
-- 2. Paste the whole file into the Supabase SQL editor (Dashboard > SQL Editor > New query), Run.
-- 3. Empty the file bucket by hand, see "Files" below.
-- Needs setup-reset.sql (once). Run this file again for every later reset: it is made for that.

begin;

do $reset$
declare
  -- >>> the note everyone sees in the "Hive was reset" notice (keep it short, at most 500 characters)
  v_note  text := 'Hive was reset to start fresh.';
  -- >>> what was reset. Only 'all' exists (and is what this file does). See "Partial resets" below.
  v_scope text := 'all';

  v_epoch int;
  n bigint;
begin
  -- ------------------------------------------------------------------------------------------
  -- What this deletes (rows only; every table, column, index, function, policy, trigger, grant,
  -- the realtime setup and the storage bucket stay exactly as they are):
  --   public.messages        every row: all servers' settings logs, channels, messages, reactions,
  --                          profiles, key events, join requests, Claude channels.
  --   public.hive_users      every account. Their sessions (hive_sessions) and stored data
  --                          (hive_user_data: vaults, identities, server lists, settings, GIF
  --                          favorites, saved messages) go with them (on delete cascade).
  --   public.hive_servers    every protected server's registration; its invites (hive_invites)
  --                          go with them (on delete cascade). Deleted again explicitly below.
  -- Then it adds 1 to the reset count in public.hive_meta (epoch 1, 2, 3, ...), with the time and
  -- the note. That is what every Hive checks when it starts: a device that knew an older count
  -- wipes its own copy of accounts and servers (sign-in, vault key, identity, server list and
  -- secrets, per-server keys, drafts, read markers...), keeps its look and feel, and shows the note.
  -- The MCP server (mcp/hive-mcp.mjs) drops its configured servers the same way.
  --
  -- What this does NOT reset:
  --   - the Supabase project itself, its URL and the publishable (anon) key in config.js,
  --   - config.js, the GitHub repo and the live site (nothing to redeploy),
  --   - the files in the storage bucket (see "Files" below),
  --   - anything in people's browsers until they open Hive again (then their Hive wipes itself),
  --   - the message id counter: new rows keep counting up from where the old ones stopped, so an
  --     open tab never mistakes a new row for one it has already read.
  --
  -- Files: Supabase refuses deletes from storage.objects in SQL ("use the Storage API"), so this
  -- script can't empty the bucket. Do it in the dashboard: Storage > hive > select all (the
  -- checkbox at the top of the list) > Delete. Do it folder by folder if the list is long.
  -- Files you leave there are harmless: in encrypted channels they are ciphertext whose keys were
  -- only in the deleted rows and browsers, and nothing points to them any more. Files posted in
  -- Claude channels (not encrypted) stay readable to anyone who still has their exact link.
  --
  -- Partial resets (not built yet): v_scope is stored with the reset, and the app reads it. A later
  -- version could delete only the account tables ('accounts') or only messages + hive_servers
  -- ('servers') here, and the app would wipe only that part on each device (see resetGroups in
  -- app.js). Until then, apps treat every scope as 'all'.
  -- ------------------------------------------------------------------------------------------

  if to_regclass('public.hive_meta') is null then
    raise exception 'Run setup-reset.sql first: without it the apps would never hear about this reset. Nothing was deleted.';
  end if;
  if v_scope <> 'all' then
    raise exception 'Only the scope ''all'' exists so far. Nothing was deleted.';
  end if;
  v_note := nullif(left(btrim(coalesce(v_note, '')), 500), '');

  -- Nobody can add rows while this runs (they wait, then land after the reset).
  lock table public.messages, public.hive_meta in exclusive mode;

  delete from public.messages;
  get diagnostics n = row_count;
  raise notice 'messages deleted: %', n;

  -- accounts (setup-accounts.sql); skipped when this Hive never had them
  if to_regclass('public.hive_users') is not null then
    lock table public.hive_users, public.hive_sessions, public.hive_user_data in exclusive mode;
    delete from public.hive_user_data;  -- would go with the users anyway; explicit for the count
    get diagnostics n = row_count;
    raise notice 'account data rows deleted: %', n;
    delete from public.hive_sessions;
    delete from public.hive_users;
    get diagnostics n = row_count;
    raise notice 'accounts deleted: %', n;
  end if;

  -- protected servers and invites (setup-servers.sql); skipped when this Hive never had them
  if to_regclass('public.hive_servers') is not null then
    lock table public.hive_servers, public.hive_invites in exclusive mode;
    delete from public.hive_invites;
    get diagnostics n = row_count;
    raise notice 'invites deleted: %', n;
    delete from public.hive_servers;
    get diagnostics n = row_count;
    raise notice 'protected servers deleted: %', n;
  end if;

  -- the reset count: +1, now, the note
  select coalesce((value ->> 'epoch')::int, 0) + 1 into v_epoch from public.hive_meta where key = 'reset';
  v_epoch := coalesce(v_epoch, 1);
  insert into public.hive_meta (key, value, updated_at)
  values ('reset', jsonb_build_object('epoch', v_epoch, 'at', now(), 'note', v_note, 'scope', v_scope), now())
  on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at;
  raise notice 'Hive reset #% done. Now empty the storage bucket: Storage > hive > select all > Delete.', v_epoch;
end
$reset$;

commit;

-- what every Hive will see from now on
select public.hive_reset_info();
