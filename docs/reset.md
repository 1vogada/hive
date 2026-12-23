# Reset: starting the whole Hive over

`reset-everything.sql` deletes every account, server and message of this Hive at once, for example to start fresh after testing. It can be run again for every later reset.

1. Once: run `setup-reset.sql` (it adds `hive_meta` with a reset count, and `hive_reset_info()`, which the public key may call).
2. Edit the note at the top of `reset-everything.sql` (everyone sees it), then run the whole file in the SQL Editor. It runs in one transaction: it deletes every row of `messages`, every account (with its sessions and stored data), every protected server and invite, and adds 1 to the reset count with the time and the note. Tables, functions, policies and the bucket stay. Without `setup-reset.sql` it refuses and deletes nothing.
3. Empty the file bucket by hand: Storage > hive > select all > Delete (Supabase doesn't allow that from SQL). Files left there are only ciphertext nobody can find any more, except files posted in Claude channels.

Not reset: the Supabase project, its URL and publishable key, `config.js`, the GitHub repo and the live site. Nothing has to be redeployed.

What people see: the next time Hive starts on a device that had something (an identity, servers, a sign-in), it notices the higher reset count and wipes its own copy of the account and the servers: sign-in and vault key, identity (a new one is made), server list and secrets, per-server keys, drafts, read markers, mutes, saved messages, and the server ids in the settings. Theme (also custom themes and backgrounds), emoji style, sounds, appearance and the display name stay. A notice says when it was and why (the note), and what that means for them: the account (by name) no longer exists when there was one, their servers and messages are gone for everyone, and the look (theme, background, emoji, sounds) is kept. It offers **Create a new account** or **Continue without an account** (then the [first visit](accounts.md#the-first-visit)'s questions). Each device sees it once per reset; a guest tab handles its own guest. A brand-new device just notes the count. A tab that was open during the reset stops and shows the notice when another tab noticed, when you come back to it, within 15 minutes, or as soon as something looks gone. The MCP server drops its configured servers the same way (see [mcp/README.md](../mcp/README.md)).

An app tab of an OLDER version that stays open through a reset doesn't know about it and may post a few rows (its profile) under the old servers' ids. Nobody sees them unless they still have the old invite link, and the new version wipes those links on its next start.

In demo mode `hiveReset.demoReset("note")` in the console does the same to the demo database (`hive-demo-reset` holds the count), `hiveReset.demoMissing()` plays a database without `setup-reset.sql`.

Partial resets (only accounts, or only servers) aren't built: the reset record has a `scope` (always `"all"` now), and `resetGroups` in `src/account/resets.js` is where the app would wipe only part.
