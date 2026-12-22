# Setup

1. Create a Supabase project (free tier is fine).
2. Open SQL Editor and run the SQL files in this order (each file's header says whether it is safe to run again; `reset-everything.sql` is not a setup step, see [Reset](reset.md)):
   1. `setup.sql`: the messages table, policies and realtime. Without it nothing works (demo mode only).
   2. `setup-storage.sql` (optional): the file bucket for pasted screenshots, attachments, voice messages, pictures and custom emoji. Without it uploads fail.
   3. `setup-accounts.sql` (optional): accounts (GIF favorites, settings). Without it there are no accounts.
   4. `setup-accounts-v2.sql` (with accounts): passwords and recovery codes never reach the database, identity and server list on every device. Without it new accounts can't be made with this app.
   5. `setup-hardening.sql`: database time for every row, indexes for reading by id, and the flood brake. Without it clients set row times themselves and nothing limits floods.
   6. `setup-servers.sql`: protected servers (the write gate, server keys with versions, invites). Run it BEFORE deploying an app version with protected servers; without it the app keeps working and shows "Server setup needed" where protected servers would be.
   7. `setup-reset.sql`: the reset count every Hive checks at start (see [Reset](reset.md)). Safe to run again. Without it a reset isn't noticed by devices (and `reset-everything.sql` refuses to run).
   8. `setup-disappearing.sql`: disappearing messages are deleted from the database too (`expires_at`, `hive_sweep()`, `hive_post2` for protected servers). Safe to run again. Without it they are only hidden.
   9. `setup-viewonce.sql`: view-once mode deletes seen messages right away (`hive_expire_early`, `hive_expire_early_p`). Needs steps 6 and 8. Safe to run again. Without it seen messages are hidden and deleted at their fallback time.
   10. `setup-friends.sql` (with accounts): the username directory for adding friends by username (`hive_directory`, `hive_dir_publish`, `hive_dir_lookup`). Safe to run again. Without it adding by username says "Server setup needed"; adding from a server and direct messages work.
   11. `setup-block.sql` (after step 6): blocking locks the 1-on-1 DM in one step, knock room and invites included (`hive_server_set_tokens`). Safe to run again. Without it blocking still locks the DM through two older functions; without step 6 blocking only hides.
   12. `setup-clear.sql` (after step 6): clearing a channel in a protected server deletes its rows from the database (`hive_channel_clear`, manage or owner token). Safe to run again. Without it cleared channels are only hidden.
   13. `setup-flood-fix.sql` (after step 5): the flood brake counts a room together with its server id (60 rows in 10 seconds per server and room). Safe to run again. Without it someone with the public key can freeze any channel or inbox by adding junk rows with its room id under other server ids.
   14. `setup-notes.sql` (with accounts): Notes to self (`hive_notes`, `hive_notes_list`, `hive_note_put`, `hive_note_del`, `hive_notes_count`). Safe to run again. Without it Notes to self says "Server setup needed".
   15. `setup-trusted.sql` (with accounts, after the others above): trusted accounts and Hive managers (see [Trusted accounts](trusted-accounts.md)). Safe to run again; run it again after re-running `setup-accounts-v2.sql`, `setup-notes.sql` or `setup-friends.sql`. Without it everyone has the normal limits and the Trusted accounts menu item doesn't show.
   Last, after every other file (and again whenever you re-run any of them): `setup-hardening-2.sql`, per-IP limits (sign-in, sign-up, registering servers, invites, lookups, rows and bytes added, notes written, uploads), wrong passwords slow down the address instead of locking the account, `hive_expire_early` can't touch inbox rows, both file buckets only take harmless content types, notes are capped per account (25 MB, trusted 100 MB), and new tables and functions aren't reachable with the public key by default. Safe to run again. Afterwards check once that it sees your own address: `select k from hive_private.hive_rl order by win desc limit 20;` (see docs/reports/2026-11-23-secaudit.md). Without it one client can fill the database, keep any account locked, or wipe every pending friend request.
3. Copy the project URL and the anon / publishable key from Project Settings > API into `config.js`, and put the project's address in `index.html` too: the two `….supabase.co` entries of `connect-src` in the Content-Security-Policy line. Only that project may be reached, so code that ever got into the page can't send anything to a Supabase project of its own. (`node tools/check.mjs` fails when the two files don't name the same project.)
   The anon key is meant to be public; row level security only allows reading and adding rows.
4. Push the folder to a GitHub repo and turn on Pages (Settings > Pages > Deploy from branch > `main` / root).

Without step 3 the page runs in demo mode, which only talks between tabs of the same browser. `?demo` in the address forces demo mode on a configured page. `?demo=alice` and `?demo=bob` (any short name) give each tab its own identity (name, sender ids, saved servers, settings) over the same demo servers, so two tabs act as two people. Two demo tabs that sign in to the same (demo) account, say `?demo=alice` and `?demo=alice2`, act as two devices of one person. Demo mode also has a stand-in for `setup-servers.sql`, so protected servers and invites work between demo tabs (open an invite link with `?demo=bob` in front of the `#`), and one for `setup-disappearing.sql` (`localStorage["hive-demo-nodis"] = "1"` acts as if it wasn't run), `setup-viewonce.sql` (`localStorage["hive-demo-novo"] = "1"`) and `setup-clear.sql` (`localStorage["hive-demo-noclear"] = "1"`). Demo mode also offers a 10-second disappearing timer and a 1-minute view-once fallback for trying them out.

## Database: every setup file and its state

Run in the Supabase SQL editor, in this order. State checked on 9 Nov with read-only probes (publishable key,
junk arguments that make each function raise; `PGRST202` would mean missing). No write functions were called.

| # | File | Adds | Live DB |
|---|---|---|---|
| 1 | `setup.sql` | `messages` table, RLS, realtime | applied (select on `messages` works) |
| 2 | `setup-storage.sql` | bucket `hive` (10 MB/file, insert-only for anon) | applied (bucket exists) |
| 3 | `setup-accounts.sql` | `hive_users/sessions/user_data`, `hive_signup/login/get/set/whoami…` | applied (`hive_whoami("x")` → null) |
| 4 | `setup-accounts-v2.sql` | browser-side KDF: `hive_kdf`, `hive_signup_v2`, `hive_change_auth`, `hive_recover_v2`… | applied (`hive_kdf` → 2) |
| 5 | `setup-hardening.sql` | DB-set `created_at`, id indexes, flood brake trigger (60 rows/10 s per server and per room) | applied per the 4 Nov notes; no RPC to probe |
| 6 | `setup-servers.sql` | protected servers: `hive_servers`, `hive_invites`, `hive_post`, `hive_server_*`, `hive_invite_*`, `hive_messages_delete` | applied (`hive_server_info` answers) |
| 7 | `setup-reset.sql` | `hive_meta`, `hive_reset_info()` | applied: epoch 1, 2026-11-06 10:59:59 UTC, note "Hive was reset to start fresh." |
| – | `reset-everything.sql` | destructive: deletes all rows/accounts/servers, epoch + 1 | run once (epoch 1 above). **Emptying Storage → hive afterwards: unconfirmed** (anon can't list the bucket) |
| 8 | `setup-disappearing.sql` | `messages.expires_at`, expiry check trigger, `hive_sweep()`, `hive_post2` | applied (`expires_at` selectable) |
| 9 | `setup-viewonce.sql` | `hive_expire_early`, `hive_expire_early_p` | applied |
| 10 | `setup-friends.sql` | `hive_directory`, `hive_dir_publish/unpublish/lookup` | applied (`hive_dir_lookup` → "signed out") |
| 11 | `setup-block.sql` | `hive_server_set_tokens` | applied |
| 12 | `setup-clear.sql` | `hive_channel_clear` | applied |
| 13 | `setup-flood-fix.sql` (8 Nov) | replaces the `hive_flood_brake` trigger body: per-room count per (server, room) | applied (Ivo ran it on 9 Nov). To re-check: `select prosrc like '%and room = new.room%' from pg_proc where proname = 'hive_flood_brake';` → `true` |
| 14 | `setup-notes.sql` (1 Dec) | Notes to self: `hive_notes` (RLS on, no policies, no grants), `hive_notes_list`, `hive_note_put`, `hive_note_del`, `hive_notes_count` | applied (checked 22 Dec: `hive_notes_count("x")` → "signed out") |
| 15 | `setup-trusted.sql` (1 Dec, upload rule moved 12 Dec) | Trusted accounts + Hive managers: `hive_users.manager/trusted`, `hive_trust_log`, `hive_upload_tickets`, bucket `hive-big` (50 MB, one-time tickets, harmless types only), `hive_my_flags`, `hive_mgr_users`, `hive_mgr_set_trusted`, `hive_big_ticket` (open tickets count towards 2 GB/day); upload rule `hive_private.hive__big_ok` (was `public.hive__big_ok`, callable through the API); trusted-aware `hive_set`, `hive__put`, `hive_note_put`, `hive_dir_lookup`. Run after 1–14 (and again after re-running v2/notes/friends). Make a manager: `update public.hive_users set manager = true where username = '…';` | **not run yet** (22 Dec: `PGRST202`). Probe: `hive_my_flags("x")` → null, not `PGRST202` |
| last | `setup-hardening-2.sql` (23 Nov, updated 12 Dec) | schema `hive_private` (rate limiter `hive_rl`, `hive__ip`), PostgREST pre-request hook (per-IP limits on `/rpc/*`), trigger `hive_ip_brake` (rows/bytes per IP), new `hive__fail` (address slowed, account locked only after 60 fails/hour), `hive_expire_early` skips rows living > 8 days (inboxes), new `hive_signup_v2` (taken name before bcrypt), revokes `hive_signup` / `hive_change_password`, `allowed_mime_types` on both buckets + upload limit, default privileges, trigger `hive_note_brake` (notes: 25 MB per account, trusted 100 MB; growth of 8 MB/h and 32 MB/day per IP). Run after every other file, again after re-running any of them | **not run yet** (22 Dec: `hive_signup` still answers). Then check `select k from hive_private.hive_rl order by win desc limit 20;` shows real client IPs. Report: [docs/reports/2026-11-23-secaudit.md](reports/2026-11-23-secaudit.md) |

Each file's header says whether it is safe to run again. What breaks without each one: [Setup](#setup) above.
