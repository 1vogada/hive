-- Hive: Notes to self (messages only you can ever read).
-- Run this in the Supabase SQL editor after setup-accounts.sql and setup-accounts-v2.sql.
-- Safe to run more than once. Afterwards run setup-trusted.sql again if it is installed (this file puts back the
-- normal hive_note_put), and then setup-hardening-2.sql (it must run last; it also limits how much notes can hold).
--
-- How it stays private:
--   * Every note is encrypted in the browser before it is sent (AES-GCM). Normal notes use the account's vault
--     key, which never leaves your browsers; hidden notes use a key made from their own password (PBKDF2, 600 000
--     rounds). The database only ever holds {iv, ct}: not even someone with the dashboard or a database dump can
--     read them, and normal and hidden notes look the same in it.
--   * The table can't be touched with the public (anon) key at all: row level security is on with no policies,
--     and every table privilege is revoked. The only way in is the four functions below, which take your
--     session token and only ever see that account's rows (user_id comes from the token, never from the caller).
--
-- Undo: drop function public.hive_notes_list(text, timestamptz, int), public.hive_note_put(text, uuid, jsonb),
--       public.hive_note_del(text, uuid[]), public.hive_notes_count(text); drop table public.hive_notes;

create table if not exists public.hive_notes (
  user_id    uuid        not null references public.hive_users (id) on delete cascade,
  id         uuid        not null,                -- made by the browser, so a retried send can't post twice
  body       jsonb       not null,                -- {iv, ct}: sealed in the browser, never readable here
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index if not exists hive_notes_user_time_idx on public.hive_notes (user_id, created_at desc);

alter table public.hive_notes enable row level security;
-- no policies on purpose: nobody reads or writes rows directly, only through the functions below
revoke all on table public.hive_notes from public, anon, authenticated;

-- only {iv, ct} with sane sizes gets stored
create or replace function public.hive__check_note(p_body jsonb) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p_body is null or jsonb_typeof(p_body) <> 'object'
     or jsonb_typeof(p_body -> 'iv') <> 'string' or jsonb_typeof(p_body -> 'ct') <> 'string'
     or (select count(*) from jsonb_object_keys(p_body)) <> 2
     or length(p_body ->> 'iv') > 32 or (p_body ->> 'iv') !~ '^[A-Za-z0-9_-]+$' or (p_body ->> 'ct') !~ '^[A-Za-z0-9_-]+$' then
    raise exception 'Bad note.';
  end if;
  if octet_length(p_body::text) > 65536 then raise exception 'That note is too long (64 KB at most).'; end if;
end $$;

-- my notes, newest first: [{id, b: {iv, ct}, at, up}] (at most 500 per call; p_before pages back)
create or replace function public.hive_notes_list(p_token text, p_before timestamptz default null, p_limit int default 200) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_id uuid := public.hive__need_user(p_token);
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', n.id, 'b', n.body, 'at', n.created_at, 'up', n.updated_at) order by n.created_at desc, n.id)
    from (select id, body, created_at, updated_at from public.hive_notes
          where user_id = v_id and (p_before is null or created_at < p_before)
          order by created_at desc, id limit least(greatest(coalesce(p_limit, 200), 1), 500)) n
  ), '[]'::jsonb);
end $$;

-- add a note, or replace one of mine (an edit). Returns {at, up}.
create or replace function public.hive_note_put(p_token text, p_id uuid, p_body jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id uuid := public.hive__need_user(p_token);
  r record;
begin
  if p_id is null then raise exception 'Bad note.'; end if;
  perform public.hive__check_note(p_body);
  if not exists (select 1 from public.hive_notes where user_id = v_id and id = p_id) then
    if (select count(*) from public.hive_notes where user_id = v_id) >= 10000 then
      raise exception 'You have too many notes (10 000 at most). Delete some first.';
    end if;
    if (select count(*) from public.hive_notes where user_id = v_id and created_at > now() - interval '1 minute') >= 60 then
      raise exception 'Slow down: at most 60 notes a minute.';
    end if;
  end if;
  insert into public.hive_notes (user_id, id, body) values (v_id, p_id, p_body)
    on conflict (user_id, id) do update set body = excluded.body, updated_at = now()
    returning created_at, updated_at into r;
  return jsonb_build_object('at', r.created_at, 'up', r.updated_at);
end $$;

-- delete some of my notes (other ids are ignored). Returns how many went.
create or replace function public.hive_note_del(p_token text, p_ids uuid[]) returns int
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id uuid := public.hive__need_user(p_token);
  n int;
begin
  if p_ids is null or cardinality(p_ids) = 0 then return 0; end if;
  if cardinality(p_ids) > 1000 then raise exception 'At most 1000 at a time.'; end if;
  delete from public.hive_notes where user_id = v_id and id = any (p_ids);
  get diagnostics n = row_count;
  return n;
end $$;

-- how many notes I have (the app pages through them)
create or replace function public.hive_notes_count(p_token text) returns int
language plpgsql stable security definer set search_path = '' as $$
declare
  v_id uuid := public.hive__need_user(p_token);
begin
  return (select count(*) from public.hive_notes where user_id = v_id);
end $$;

revoke all on function
  public.hive__check_note(jsonb), public.hive_notes_list(text, timestamptz, int), public.hive_note_put(text, uuid, jsonb),
  public.hive_note_del(text, uuid[]), public.hive_notes_count(text)
from public, anon, authenticated;
grant execute on function
  public.hive_notes_list(text, timestamptz, int), public.hive_note_put(text, uuid, jsonb),
  public.hive_note_del(text, uuid[]), public.hive_notes_count(text)
to anon;
