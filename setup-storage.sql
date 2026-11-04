-- Run this once in the Supabase SQL editor, after setup.sql.
-- Adds a storage bucket for pasted screenshots and other files.
--
-- Files in encrypted channels are encrypted in the browser before upload, so the bucket
-- only holds unreadable blobs under random names. Files posted in a "Claude channel"
-- (not encrypted) are stored as-is, so anyone with the link to the file can open them.

insert into storage.buckets (id, name, public, file_size_limit)
values ('hive', 'hive', true, 10485760)  -- 10 MB per file
on conflict (id) do update set public = true, file_size_limit = 10485760;

-- The public key may only add files, inside a folder named after a server id.
-- No listing, overwriting or deleting.
drop policy if exists "hive upload" on storage.objects;
create policy "hive upload" on storage.objects
  for insert to anon
  with check (
    bucket_id = 'hive'
    and (storage.foldername(name))[1] ~ '^[0-9a-f]{64}$'
  );
