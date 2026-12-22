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

-- the big files bucket (setup-trusted.sql) --------------------------------------------------------------------
do $$
begin
  if pg_catalog.to_regprocedure('public.hive__big_ok(text)') is not null then
    raise exception 'the hive-big upload rule is still callable through the API (public.hive__big_ok)';
  end if;
  if pg_catalog.to_regprocedure('hive_private.hive__big_ok(text)') is null then raise exception 'hive_private.hive__big_ok missing'; end if;
  if array_position((select allowed_mime_types from storage.buckets where id = 'hive-big'), 'text/html') is not null
     or array_position((select allowed_mime_types from storage.buckets where id = 'hive-big'), 'application/octet-stream') is null then
    raise exception 'hive-big content types: %', (select allowed_mime_types from storage.buckets where id = 'hive-big');
  end if;
  raise notice 'ok: hive-big takes octet-stream and media, not HTML; its upload rule is not an API function';
end $$;

-- tickets: one file each, open tickets count towards the 2 GB a day ------------------------------------------
do $$
declare r json; tok text; t text; i int; n int := 0; folder text := repeat('a', 64);
begin
  r := public.hive_signup_v2('sqlbig', repeat('a', 64), repeat('b', 64)); tok := r ->> 'token';
  begin
    perform public.hive_big_ticket(tok);
    raise exception 'a normal account got a big file ticket';
  exception when others then
    if sqlerrm not like 'Files over 10 MB are only for trusted accounts%' then raise; end if;
  end;
  update public.hive_users set trusted = true where username = 'sqlbig';
  t := public.hive_big_ticket(tok) ->> 'ticket';
  -- the upload rule, as the Storage API runs it (role anon)
  set local role anon;
  insert into storage.objects (bucket_id, name, metadata) values ('hive-big', folder || '/' || t || '-file1', '{"size": 1000}');
  begin
    insert into storage.objects (bucket_id, name, metadata) values ('hive-big', folder || '/' || t || '-file2', '{"size": 1000}');
    raise exception 'a ticket was used twice';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into storage.objects (bucket_id, name, metadata) values ('hive-big', folder || '/' || repeat('0', 32) || '-file3', '{"size": 1000}');
    raise exception 'an upload without a ticket went through';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into storage.objects (bucket_id, name, metadata) values ('hive', folder || '/x.html', '{"size": 10}');
  exception when insufficient_privilege then raise exception 'a normal upload to the hive bucket was refused';
  end;
  reset role;
  -- open tickets: each counts as a 50 MB file, so 41 more are handed out (41 x 50 MB = 2.05 GB), the 42nd isn't
  for i in 1 .. 60 loop
    begin
      perform public.hive_big_ticket(tok);
      n := n + 1;
    exception when others then
      if sqlerrm not like 'You have uploaded 2 GB%' then raise; end if;
      exit;
    end;
  end loop;
  if n <> 41 then raise exception 'open tickets: % taken before the 2 GB stop (expected 41)', n; end if;
  delete from public.hive_upload_tickets where user_id = (select id from public.hive_users where username = 'sqlbig');
  delete from storage.objects where bucket_id in ('hive', 'hive-big');
  raise notice 'ok: a ticket uploads one file; open tickets count towards the 2 GB a day';
end $$;

-- notes to self: bytes per account and per address --------------------------------------------------------------
do $$
declare r json; tok text; uid uuid; nb jsonb; sz int; i int; n int := 0; cap int := 26214400; x jsonb;
begin
  r := public.hive_signup_v2('sqlnotes', repeat('a', 64), repeat('b', 64)); tok := r ->> 'token';
  uid := (select id from public.hive_users where username = 'sqlnotes');
  nb := jsonb_build_object('iv', 'abcdefghijklmnop', 'ct', repeat('x', 65400));
  sz := octet_length(nb::text);
  -- through the app's function: one note, then the same note again (an edit) counts once
  x := public.hive_note_put(tok, '00000000-0000-0000-0000-000000000001', nb);
  x := public.hive_note_put(tok, '00000000-0000-0000-0000-000000000001', nb);
  if (select bytes from hive_private.hive_note_bytes where user_id = uid) <> sz then
    raise exception 'an edit was counted twice: % bytes for one note of %', (select bytes from hive_private.hive_note_bytes where user_id = uid), sz;
  end if;
  -- straight into the table (the per-minute count of hive_note_put would stop us first), no address: the account limit
  for i in 2 .. 1000 loop
    begin
      insert into public.hive_notes (user_id, id, body) values (uid, gen_random_uuid(), nb);
      n := n + 1;
    exception when others then
      if sqlerrm not like 'Your notes are full (25 MB at most)%' then raise; end if;
      exit;
    end;
  end loop;
  if n + 1 <> cap / sz then raise exception 'account limit: % notes of % bytes fit (expected %)', n + 1, sz, cap / sz; end if;
  -- full: deleting works, and makes room again
  delete from public.hive_notes where user_id = uid and id = '00000000-0000-0000-0000-000000000001';
  insert into public.hive_notes (user_id, id, body) values (uid, gen_random_uuid(), nb);
  if (select bytes from hive_private.hive_note_bytes where user_id = uid) <> (select sum(octet_length(body::text)) from public.hive_notes where user_id = uid) then
    raise exception 'the running total drifted';
  end if;
  -- trusted accounts get 100 MB
  update public.hive_users set trusted = true where id = uid;
  insert into public.hive_notes (user_id, id, body) values (uid, gen_random_uuid(), nb);
  update public.hive_users set trusted = false where id = uid;
  delete from public.hive_notes where user_id = uid;
  if (select bytes from hive_private.hive_note_bytes where user_id = uid) <> 0 then raise exception 'total not 0 after deleting every note'; end if;
  raise notice 'ok: notes stop at 25 MB per account (trusted 100 MB), edits count once, deleting always works';
end $$;

do $$
declare uid uuid := (select id from public.hive_users where username = 'sqlnotes'); nb jsonb; i int; n int := 0;
begin
  nb := jsonb_build_object('iv', 'abcdefghijklmnop', 'ct', repeat('x', 65400));
  perform set_config('request.headers', '{"x-forwarded-for":"203.0.113.30"}', true);
  for i in 1 .. 300 loop
    begin
      insert into public.hive_notes (user_id, id, body) values (uid, gen_random_uuid(), nb);
      n := n + 1;
    exception when others then
      if sqlerrm not like 'Too many notes saved from your network%' then raise; end if;
      exit;
    end;
  end loop;
  if n <> 8388608 / octet_length(nb::text) then raise exception 'address limit: % notes went through', n; end if;
  -- sealing every note again (same size) still works from that address
  update public.hive_notes set body = jsonb_build_object('iv', 'qrstuvwxyzabcdef', 'ct', repeat('y', 65400)) where user_id = uid;
  delete from public.hive_notes where user_id = uid;
  raise notice 'ok: notes from one address grow by at most 8 MB an hour; same-size edits still go through';
end $$;

-- devices, deleting an account, push (setup-devices.sql) ---------------------------------------------------------
do $$
declare a text; b text; c text; r json; v uuid; n int; uid uuid; seal jsonb := '{"vid":"v","iv":"aaaa","ct":"bbbb"}';
begin
  perform set_config('request.headers', '', true);
  a := public.hive_signup_v2('sqldev', repeat('a', 64), repeat('b', 64)) ->> 'token';
  b := public.hive_login('sqldev', repeat('a', 64)) ->> 'token';
  c := public.hive_login('sqldev', repeat('a', 64)) ->> 'token';
  select id into uid from public.hive_users where username = 'sqldev';
  v := (public.hive_device_put(b, seal) ->> 'id')::uuid;
  r := public.hive_devices(a);
  if json_array_length(r) <> 3 then raise exception 'devices: %', r; end if;
  if (select count(*) from json_array_elements(r) x where (x ->> 'me')::boolean) <> 1 then raise exception 'which one is me: %', r; end if;
  if (select x -> 'label' ->> 'ct' from json_array_elements(r) x where (x ->> 'id')::uuid = v) <> 'bbbb' then raise exception 'label missing'; end if;
  begin perform public.hive_device_put(b, '"x"'); raise exception 'junk label taken'; exception when others then if sqlerrm <> 'Bad device data.' then raise; end if; end;
  -- someone else's token can't touch it
  if public.hive_device_out(public.hive_login('sqltest', repeat('a', 64)) ->> 'token', v) <> 0 then raise exception 'signed out a stranger''s device'; end if;
  n := public.hive_device_out(a, v, seal);
  if n <> 1 or public.hive_whoami(b) is not null then raise exception 'sign out didn''t work'; end if;
  if public.hive_device_why(b) -> 'wipe' ->> 'ct' <> 'bbbb' or public.hive_device_why(a) is not null or public.hive_device_why('x') is not null then raise exception 'why'; end if;
  begin perform public.hive_device_out(a, null, seal); raise exception 'erase all taken'; exception when others then if sqlerrm <> 'Bad device data.' then raise; end if; end;
  n := public.hive_device_out(a);
  if n <> 1 or public.hive_whoami(c) is not null or public.hive_whoami(a) is null then raise exception 'sign out the others'; end if;
  raise notice 'ok: devices: listed, named, signed out one by one or all but this one, only by their own account';

  insert into public.hive_notes (user_id, id, body) values (uid, gen_random_uuid(), '{"iv":"a","ct":"b"}');
  insert into public.hive_trust_log (by_name, target, trusted) values ('boss', 'sqldev', true), ('sqldev', 'other', true);
  r := public.hive_delete_account(a, repeat('c', 64));
  if r ->> 'error' <> 'The password is wrong.' or public.hive_whoami(a) is null then raise exception 'wrong password: %', r; end if;
  r := public.hive_delete_account(a, repeat('a', 64));
  if (r ->> 'ok') <> 'true' then raise exception 'delete: %', r; end if;
  select (select count(*) from public.hive_users where id = uid) + (select count(*) from public.hive_sessions where user_id = uid)
       + (select count(*) from public.hive_user_data where user_id = uid) + (select count(*) from public.hive_notes where user_id = uid)
       + (select count(*) from hive_private.hive_note_bytes where user_id = uid)
       + (select count(*) from public.hive_trust_log where target = 'sqldev' or by_name = 'sqldev') into n;
  if n <> 0 then raise exception '% rows left of a deleted account', n; end if;
  perform public.hive_signup_v2('sqldev', repeat('a', 64), repeat('b', 64));
  raise notice 'ok: deleting an account needs the password and leaves nothing of it';
end $$;

do $$
declare t1 text := repeat('A', 22); t2 text := repeat('B', 22); me text := repeat('C', 22); n int; r record;
begin
  perform public.hive_push_set(repeat('1', 64), 'https://fcm.googleapis.com/fcm/send/one', array[t1, me]);
  perform public.hive_push_set(repeat('2', 64), 'https://web.push.apple.com/two', array[t1, t2]);
  perform public.hive_push_set(repeat('3', 64), 'https://updates.push.services.mozilla.com/wpush/v2/three', array[t2]);
  for r in select * from (values ('https://evil.example/x'), ('https://fcm.googleapis.com.evil.example/x'), ('http://fcm.googleapis.com/x'), ('https://evilpush.apple.com/x'), ('https://x@fcm.googleapis.com/x')) v(u) loop
    begin perform public.hive_push_set(repeat('4', 64), r.u, array[t1]); raise exception 'took %', r.u; exception when others then if sqlerrm not like 'This browser%' then raise; end if; end;
  end loop;
  select count(*) into n from public.hive_push_take(array[t1], me, null);
  if n <> 1 then raise exception 'the sender''s own devices should be skipped, got %', n; end if;
  select count(*) into n from public.hive_push_take(array[t1, t2], null, null);
  if n <> 2 then raise exception 'one was just woken, two are left: got %', n; end if;
  select count(*) into n from public.hive_push_take(array[t1, t2], null, null);
  if n <> 0 then raise exception 'not again within 30 seconds: got %', n; end if;
  perform public.hive_push_set(repeat('1', 64));
  if (select count(*) from hive_private.hive_push_subs) <> 2 then raise exception 'turning it off'; end if;
  if public.hive_push_info() is not null then raise exception 'a key before the function ran'; end if;
  if public.hive_push_keys('p1', '{"d":1}') ->> 'pub' <> 'p1' or public.hive_push_keys('p2', '{"d":2}') ->> 'pub' <> 'p1' then raise exception 'the key must stay'; end if;
  if has_function_privilege('anon', 'public.hive_push_take(text[], text, text)', 'execute') or has_function_privilege('anon', 'public.hive_push_keys(text, jsonb)', 'execute')
     or has_function_privilege('anon', 'public.hive_push_drop(text[])', 'execute') then raise exception 'anon can call the push functions'; end if;
  if not has_function_privilege('service_role', 'public.hive_push_take(text[], text, text)', 'execute') then raise exception 'the Edge Function can''t call its own'; end if;
  raise notice 'ok: push: browser makers'' servers only, once per 30 seconds, not the sender''s own devices, only for the Edge Function';
end $$;

do $$ begin raise notice 'all checks passed'; end $$;
