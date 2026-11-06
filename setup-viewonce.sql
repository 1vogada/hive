-- Hive view-once mode ("disappear after seen"): delete a seen message from the database right away.
-- Run this in the Supabase SQL editor AFTER setup-servers.sql and setup-disappearing.sql. Safe to run more
-- than once: it only (re)creates its own two functions. Nothing that is stored is changed by running it.
--
-- How view-once messages get here: while a server has view-once mode on, every message is sent as a
-- disappearing message with expires_at = its fallback time (1 or 7 days, setup-disappearing.sql). When every
-- member who has to see it has seen it, the app asks one of these functions to move that expires_at (and the
-- one of the message's edit/reaction rows, its "seen" rows and a thread under it) EARLIER, to a few seconds or
-- minutes from now; hive_sweep() then deletes the rows as usual.
--
--   hive_expire_early(p_ids, p_until)                     rows of servers that are NOT protected
--   hive_expire_early_p(p_server, p_token, p_ids, p_until) rows of one protected server, with its write
--                                                          token (the same token hive_post checks)
--
-- What they can never do:
--   - touch a row without expires_at (every normal message; older apps' rows): those are left alone,
--   - make a row live longer: only expires_at > the new time is changed,
--   - set a time in the past: p_until earlier than one second from now counts as one second from now,
--   - take more than 200 ids per call, or reach a protected server's rows without its write token.
--
-- Unprotected servers need no token, like everything else there: anyone with the public key can already add
-- rows to them and read every row. So anyone with the public key could make a disappearing row of an
-- unprotected server vanish early (not read it, not change it). That is accepted because those rows were
-- going to disappear anyway; protect the server if that matters (README, "View-once mode").
--
-- Without this file the app still works: view-once messages are hidden on every screen once seen (the rule
-- and the "seen" rows travel signed and encrypted), and their rows are deleted at their fallback time.


-- (a) unprotected servers -----------------------------------------------------------------------------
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
     and public.hive__open(m.server);          -- not a protected server (setup-servers.sql)
  get diagnostics n = row_count;
  return json_build_object('updated', n);
end;
$$;


-- (b) protected servers: the write token -----------------------------------------------------------------
create or replace function public.hive_expire_early_p(p_server text, p_token text, p_ids bigint[], p_until timestamptz)
returns json
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.hive_servers;
  n int;
  v_until timestamptz;
begin
  perform public.hive__hex64(p_server, 'server id');
  if p_ids is null or p_until is null then
    raise exception 'Bad call: message ids and a time are needed.';
  end if;
  if pg_catalog.cardinality(p_ids) > 200 then
    raise exception 'At most 200 message ids per call.';
  end if;
  select * into v from public.hive_servers where id = p_server;
  if not found then raise exception 'This server isn''t protected (or doesn''t exist).'; end if;
  if v.deleted_at is not null then raise exception 'This server was deleted by its owner.'; end if;
  if public.hive__h(p_token) <> v.write_hash then
    raise exception 'The server key changed, or you are no longer in this server.'
      using errcode = 'P0001', hint = 'hive-stale';
  end if;
  v_until := greatest(p_until, pg_catalog.now() + interval '1 second');
  update public.messages m
     set expires_at = v_until
   where m.id = any (p_ids)
     and m.server = p_server
     and m.expires_at is not null
     and m.expires_at > v_until;
  get diagnostics n = row_count;
  return json_build_object('updated', n);
end;
$$;


-- (c) who may call what ------------------------------------------------------------------------------------
revoke all on function public.hive_expire_early(bigint[], timestamptz),
                       public.hive_expire_early_p(text, text, bigint[], timestamptz)
  from public, anon, authenticated;
grant execute on function public.hive_expire_early(bigint[], timestamptz),
                          public.hive_expire_early_p(text, text, bigint[], timestamptz) to anon;

-- PostgREST (the REST API) picks up the new functions
notify pgrst, 'reload schema';
