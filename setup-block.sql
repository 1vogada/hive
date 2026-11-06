-- Hive blocking: one database function that locks a 1-on-1 direct message while one person blocks
-- the other. Run this in the Supabase SQL editor AFTER setup-servers.sql. Safe to run more than once
-- (the function is replaced, nothing stored is changed).
--
-- A 1-on-1 DM is a protected server (hive_servers) registered at key version 0 with tokens both people
-- derive from their shared secret. Blocking replaces all of its tokens with random ones only the
-- blocker's devices know, so the database refuses every row in that DM (from both of them) until the
-- blocker puts the derived tokens back (unblock):
--
--   hive_server_set_tokens(p_server, p_owner, p_write_hash, p_manage_hash, p_owner_hash, p_knock_hash)
--     needs the owner token in force (p_owner). Sets the write, manage, owner and knock hashes in one
--     step, revokes the server's invites (their lobby tokens could post in lobby rooms), and adds 1 to
--     the key version (epoch), so the blocked person's app can tell later that something changed.
--     Returns {epoch}.
--
-- The blocked person can't undo it: their derived owner token no longer counts for this function,
-- hive_server_set_owner, hive_server_rotate or hive_server_delete, and hive_server_register refuses
-- the same id with other hashes ("This server is already protected.").
--
-- Without this file the app does the same with hive_server_set_owner + hive_server_rotate: the write,
-- manage and owner tokens change, but the knock token (it can only post in the DM's knock room, which
-- the app never shows) and invites stay. Without setup-servers.sql blocking only hides.
--
-- Only the app's 1-on-1 DM code calls it. On a group or server it would change the key version without
-- a new key, so apps there would get out of step: don't call it by hand.

create or replace function public.hive_server_set_tokens(p_server text, p_owner text, p_write_hash text, p_manage_hash text,
                                                        p_owner_hash text, p_knock_hash text) returns json
language plpgsql volatile security definer set search_path = '' as $$
declare v public.hive_servers := public.hive__server(p_server);   -- locked; unknown and deleted ones refused
begin
  perform public.hive__hex64(p_write_hash, 'write hash');
  perform public.hive__hex64(p_manage_hash, 'manage hash');
  perform public.hive__hex64(p_owner_hash, 'owner hash');
  perform public.hive__hex64(p_knock_hash, 'knock hash');
  if public.hive__h(p_owner) <> v.owner_hash then
    raise exception 'Only the owner can do that.';
  end if;
  update public.hive_servers
     set write_hash = p_write_hash, manage_hash = p_manage_hash, owner_hash = p_owner_hash, knock_hash = p_knock_hash,
         epoch = v.epoch + 1, rotated_at = now()
   where id = v.id;
  update public.hive_invites set revoked = true where server = v.id and not revoked;
  return json_build_object('epoch', v.epoch + 1);
end $$;

revoke all on function public.hive_server_set_tokens(text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.hive_server_set_tokens(text, text, text, text, text, text) to anon;
