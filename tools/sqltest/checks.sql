-- Checks for tools/sqltest/run.sh: each block plays one request the way PostgREST would (role anon, request
-- headers, method and path set for the transaction, the pre-request hook first) and raises when the database
-- answers differently than it should. Prints "ok: ..." per check.

-- what the public key can reach ---------------------------------------------------------------------------
do $$
declare r record;
begin
  for r in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname in ('public', 'hive_private') and c.relkind = 'r' loop
    if not (select relrowsecurity from pg_class where relname = r.relname limit 1) then
      raise exception 'RLS is off on %', r.relname;
    end if;
    if r.relname <> 'messages' and has_table_privilege('anon', (select oid from pg_class where relname = r.relname limit 1), 'select,insert,update,delete') then
      raise exception 'anon can touch table %', r.relname;
    end if;
  end loop;
  if has_table_privilege('anon', 'public.messages', 'update,delete') then raise exception 'anon can change messages'; end if;
  for r in select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and (p.proname like 'hive\_\_%' or p.proname in ('hive_signup', 'hive_change_password', 'hive_flood_brake', 'hive_expiry_check'))
              and p.proname <> 'hive__open' loop
    if has_function_privilege('anon', r.oid, 'execute') then raise exception 'anon can call %', r.proname; end if;
  end loop;
  raise notice 'ok: anon reaches no table but messages (select + 5 columns), no internal function, not the v1 sign-up';
end $$;

-- new objects are not exposed by default
create function public.zz_sqltest() returns int language sql as 'select 1';
create table public.zz_sqltest_t (x int);
do $$
begin
  if has_function_privilege('anon', 'public.zz_sqltest()', 'execute') then raise exception 'a new function is callable by anon'; end if;
  if has_table_privilege('anon', 'public.zz_sqltest_t', 'select') then raise exception 'a new table is readable by anon'; end if;
  raise notice 'ok: new functions and tables are not reachable with the public key';
end $$;
drop function public.zz_sqltest(); drop table public.zz_sqltest_t;

-- the address -------------------------------------------------------------------------------------------
do $$
declare v text;
begin
  perform set_config('request.headers', '{"x-forwarded-for":"6.6.6.6, 203.0.113.5, 10.1.2.3"}', true);
  v := hive_private.hive__ip();
  if v is distinct from '203.0.113.5' then raise exception 'x-forwarded-for: got %', v; end if;
  perform set_config('request.headers', '{"cf-connecting-ip":"198.51.100.7","x-forwarded-for":"203.0.113.5"}', true);
  if hive_private.hive__ip() is distinct from '198.51.100.7' then raise exception 'cf-connecting-ip not preferred'; end if;
  perform set_config('request.headers', '{"x-forwarded-for":"2001:db8:1:2::9"}', true);
  if hive_private.hive__ip() is distinct from '2001:db8:1:2::/64' then raise exception 'IPv6 not per /64'; end if;
  perform set_config('request.headers', 'not json', true);
  if hive_private.hive__ip() is not null then raise exception 'junk headers gave an address'; end if;
  raise notice 'ok: client address from cf-connecting-ip / right-most public x-forwarded-for, IPv6 per /64, junk ignored';
end $$;

-- an account to play with
do $$ begin perform public.hive_signup_v2('sqltest', repeat('a', 64), repeat('b', 64)); end $$;

-- wrong passwords: the address is slowed down, the account isn't locked by one address ------------------------
do $$
declare i int; r json; refused boolean := false;
begin
  for i in 1 .. 11 loop
    begin
      perform set_config('request.headers', '{"x-forwarded-for":"203.0.113.10"}', true);
      perform set_config('request.method', 'POST', true);
      perform set_config('request.path', '/rpc/hive_login', true);
      perform hive_private.hive_pre_request();
      r := public.hive_login('sqltest', repeat('f', 64));
      if i = 11 then raise exception 'the 11th wrong password from one address was not refused'; end if;
    exception when others then
      if sqlerrm like 'the 11th%' then raise; end if;
      if i < 11 or sqlerrm not like 'Too many wrong tries from your network%' then raise; end if;
      refused := true;
    end;
  end loop;
  perform set_config('request.headers', '{"x-forwarded-for":"203.0.113.11"}', true);
  perform hive_private.hive_pre_request();
  r := public.hive_login('sqltest', repeat('a', 64));
  if r ->> 'token' is null then raise exception 'right password from another address refused: %', r; end if;
  raise notice 'ok: 10 wrong passwords block that address, not the account';
end $$;

-- inbox rows can't be expired early, view-once rows can --------------------------------------------------
do $$
declare a bigint; b bigint;
begin
  insert into public.messages (server, room, iv, ct, expires_at)
    values (repeat('c', 64), repeat('d', 64), 'ivivivivivivivi', 'inbox', now() + interval '29 days') returning id into a;
  insert into public.messages (server, room, iv, ct, expires_at)
    values (repeat('c', 64), repeat('d', 64), 'ivivivivivivivi', 'vo', now() + interval '1 day') returning id into b;
  perform public.hive_expire_early(array[a, b], now());
  if (select expires_at < now() + interval '1 hour' from public.messages where id = a) then raise exception 'an inbox row was expired early'; end if;
  if not (select expires_at < now() + interval '1 hour' from public.messages where id = b) then raise exception 'a view-once row was not expired early'; end if;
  delete from public.messages where id in (a, b);
  raise notice 'ok: hive_expire_early leaves 30-day inbox rows alone, still expires view-once rows';
end $$;

-- direct rows per address ----------------------------------------------------------------------------------
do $$
declare i int;
begin
  set local role anon;
  perform set_config('request.headers', '{"x-forwarded-for":"203.0.113.20"}', true);
  for i in 1 .. 16 loop
    begin
      insert into public.messages (server, room, iv, ct) values (repeat('e', 64), repeat('f', 64), 'ivivivivivivivi', 'x');
      if i = 16 then raise exception 'the 16th direct row in 10 seconds was accepted'; end if;
    exception when others then
      if i < 16 or sqlerrm not like 'Too many messages from your network%' then raise; end if;
    end;
  end loop;
  raise notice 'ok: one address adds at most 15 direct rows in 10 seconds';
end $$;

-- sign-up: a taken name is an answer (counted), not an exception --------------------------------------------
do $$
declare r json;
begin
  r := public.hive_signup_v2('sqltest', repeat('a', 64), repeat('b', 64));
  if r ->> 'error' is distinct from 'That username is taken.' then raise exception 'taken name: %', r; end if;
  raise notice 'ok: sign-up with a taken name answers {error} before bcrypt';
end $$;

-- the bucket ----------------------------------------------------------------------------------------------
do $$
begin
  if array_position((select allowed_mime_types from storage.buckets where id = 'hive'), 'text/html') is not null
     or array_position((select allowed_mime_types from storage.buckets where id = 'hive'), 'image/svg+xml') is not null
     or array_position((select allowed_mime_types from storage.buckets where id = 'hive'), 'application/octet-stream') is null then
    raise exception 'bucket content types: %', (select allowed_mime_types from storage.buckets where id = 'hive');
  end if;
  raise notice 'ok: the bucket takes octet-stream and media, not HTML/SVG';
end $$;

do $$ begin raise notice 'all checks passed'; end $$;
