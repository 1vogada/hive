# Security model

Protected servers (in addition to everything below):

- **A removed member can't read anything new.** Each kick, ban or reset makes a random new server key (a new "key version"), wrapped (ECDH P-256 + AES-GCM) only to the members who stay. Every identity has an ECDH key pair next to its signing key for this, published in its signed roster entry and synced through your account like the signing key.
- **A removed member can't post anymore.** The database takes a protected server's rows only through `hive_post` with a write token derived from the current key, an invite's lobby token (join requests in that invite's lobby, while the invite is valid) or the knock token (an old member asking for the key). The old write token stops working the moment the key changes. Anything they add directly under another server id, or sealed with an old key, is ignored by every app.
- **Invites can expire, be used up or revoked.** The database only hands out an invite's encrypted details while it is valid, and counts each use. An invite doesn't contain the server key: it only lets you ask to join, and a member lets you in. A ban [ends all of them](invites.md#when-a-link-ends) in the same signed event: no app lets anyone in with one from then on, whatever the database still says about it.
- **History for new members**: each new key carries the previous one, sealed with the new one, so members (and people let in later) can read back to the start.
- The database still only sees hashes, ciphertext, key version numbers, expiry times and use counts.

What protected servers do NOT do:

- **What someone already read, they keep.** Removing someone can't take back messages or files they saw (or saved) while they were in. The same goes for anyone who had the old secret link before the server was protected: they can read what was posted before then.
- **Metadata stays visible**: the database (and anyone with the public key) still sees how many rows a server and its rooms get, when, how big they are, how many invites it has and how often they are used, and when the key changes.
- **Notifications while Hive is closed** (off by default, per device) add some: the database and the push function see that a device with some push address wants some opaque tags, which devices share a tag, and when a tag is used; the browser's maker sees that a device got an empty push. No account, name, server or text is in it ([push](push.md)).
- **Accounts**: the database sees when each device signed in and was last here. Device names (with the time a reminder was last changed there), the "erase this device" order and the list of exports are sealed with the account's vault key ([devices](devices.md), [backup](backup.md)).
- **Joining needs someone online.** Nobody in the server has to be online for your request to wait, but you only get in when a member's Hive (or a moderator, with manual approval) is open.
- **Members are trusted with the key.** Anyone in the server can forward what they read, or let someone in with a valid invite. Moderators can change the key and delete messages for real. Ownership hand-over and server deletion need the owner's token, which only the owner's devices have.
- **Leaving doesn't change the key** (people who leave on their own keep the current one until the next kick, ban or reset). Taking someone's moderator role away doesn't either: use Reset server key.
- **Files in the storage bucket aren't gated**: the public key can still upload files anywhere, and deleted messages and servers leave their (encrypted) files behind. New files are encrypted with the key of the moment, so a removed member can't read them.
- Rows a protected server had before it was protected stay under its old id: they can't be deleted for real.
- Claude channels (not encrypted) in a protected server can't be written by tools that don't have the write token (`tools/claude-channel.mjs` posts there only through the MCP server's config, which holds the server secret).

Private channels:

- **Unprotected server: hidden, not secret.** Honest apps hide the channel from people who may not see it (and Hive's MCP server doesn't read it to Claude), but anyone with the server link has the key and could read it.
- **Protected server: really private.** A channel that some member can't see gets its own key (with versions, like the server key), wrapped only to the members who can see it: not to moderators, unless they are allowed in (the owner and Administrators see every channel). When someone loses access (role taken away, override changed, minimum role, kicked, banned, left) the next app online that can see the channel makes a new version, and an app that is about to post there makes it first. People let in later get the current key, and older ones through a chain, so they can read the history.
- **Its name isn't a secret inside the server.** A channel's name, topic, description and guidelines, and who is let in, stand in the server's settings log, sealed with the server key: every member's app has them and only doesn't show the channel, and whoever may view the audit log reads the name there.
- What the database can't do for private channels: everyone in the server has the server's write token, so anyone in the server can still add rows to a private channel's room (every app drops them: they can't see the channel, so they have no permission there, and they don't have its key), and everyone in the server sees how many rows it gets, when and roughly how big. Messages posted before the channel got its first key stay sealed with the server key. What someone already read, they keep.

Voice and video calls ([more](calls.md#what-keeps-a-call-private)):

- **The call server only passes on what it can't open.** Every frame of sound and video is sealed in the browser (AES-256-GCM) with a key its sender made. The keys go to the others in the call through the server's encrypted, signed Hive messages, wrapped for each one, never to the call server. There is no unencrypted mode to fall back to.
- **Everyone gets a new key when someone joins or leaves,** and the private halves live in the tabs' memory only: nobody can open a recorded call later, not even with every key Hive keeps.
- **What the call server and its host still see:** the address of everyone in a call, a random number for the call and for each person in it, when they were there, how much data each sends, and whether it is sound, camera or screen. It writes none of it down.

What this version protects (every server):

- Message text, user names, server and channel names, presence, typing and files in encrypted channels. Supabase (and anyone holding the public key) only sees random-looking ids, ciphertext, padded sizes and times.
- How long a message is: everything in an encrypted channel or DM is filled up to 1, 2, 4 or 9 KB before it is encrypted, so "yes" and a paragraph look the same in the database ([Hidden message sizes](hidden-sizes.md)).
- The server secret stays in the browser: it is only in the invite link after `#`, which browsers don't send anywhere, and the app takes it out of the address bar as soon as the page loads, before asking whether to join (so it doesn't show up in screen shares or screenshots). The browser's history still keeps the link you opened (and may sync it to your other devices): opening an invite link is like saving it. Protected servers' invites can expire, be used up and be revoked, so prefer those; an old legacy `#<secret>` link in someone's history is membership forever.
- Encrypted channels refuse plaintext rows, so the public key can't slip readable messages into them.
- Edits and deletes only count when they come from the sender id of the original message.
- Junk rows can't hide a server's name or channels: the app reads the whole settings log by row id and skips rows that don't decrypt. With `setup-hardening.sql` the database also sets every row's time itself and refuses more than 60 rows per server (or per channel) in 10 seconds; `setup-flood-fix.sql` counts a channel together with its server id, so junk under other server ids can't use up a channel's share. `setup-hardening-2.sql` adds limits per client address on top: rows and bytes added, sign-ins, sign-ups, server registrations, invites, lookups and uploads; someone with many addresses can still add up to those limits from each.

What it does not protect:

- **In a legacy server, anyone with the invite link is a member forever.** They can read everything (older messages too) and post. Kicks and bans only work on honest apps there: to really cut someone off, protect the server (if you own it) or make a new one.
- **Anyone with the link can act as anyone.** Names are just text, and a sender id is only a random id the browser picked; someone with the link can post under another person's name or reuse their id. Edits and deletes are tied to that id, not to a verified person. BOT tags are labels, not proof: a bot that doesn't say it's one and isn't marked (Mark as bot) looks like a person, and can read user-only channels like one.
- **The public key can add rows anywhere.** Server and room ids are visible in the table, so anyone with the key from `config.js` can add junk rows to any server or channel. They can't read or fake messages in encrypted channels, but they can make loading slower (the flood brake limits the rate) and use up the free database's space.
- **Claude channels are public.** Messages, files and the channel name in a plaintext channel can be read, and posted to, by anyone with the public key. The server's name is not sent with those messages. New ones are hidden; encrypt existing ones ([Encrypting an open channel](claude-channels.md#encrypting-an-open-channel)). After that, what was posted while it was open stays readable unless it was deleted (and its files stay in the bucket either way).
- Metadata is visible: which server and channel ids are active, when, how often, roughly how big (which of the four sizes a message has), and the exact size of files. With `setup-disappearing.sql`, also which rows are disappearing ones and when they expire (`expires_at`).
- Demo mode keeps everything, secrets included, in this browser's localStorage. It is only for trying things out.
- While you are signed in to a Hive account, the vault key is kept in this browser next to the identity and server secrets it protects (all in localStorage). Anyone who can read this browser's storage gets all of them, as before. Signing out removes the vault key; the identity and the server secrets stay unless you tick "Remove everything from this device too" (Settings → My Account → Sign out).
- **You trust the code the site serves.** Whoever can change it (a stolen GitHub or Cloudflare login) can read what you type. `tools/verify-live.mjs` compares the live files with what this repo builds, and the "Check the live site" workflow does so every day.

## Security notes

- Calls: `calls/e2ee.js` holds LiveKit's worker to "everything is encrypted", whatever the call server says about a
  track. `connect-src` names the one call server in `config.js`; `tools/check.mjs` keeps the two equal. Checks:
  `tools/calls-server/test.mjs`, and `tools/bench/calls.mjs` with real calls.
- The crypto holds: without the invite secret the stored rows are opaque (HKDF-SHA-256 ids and keys, AES-GCM-256
  with random nonces, AAD = room id). See [Security model](#security-model) above.
- Anyone with the publishable key reads every row's metadata: timing, counts per room, exact ciphertext lengths,
  `expires_at`. Plain (Claude) channels are readable and writable by design.
- Unprotected (legacy) servers: the link is read access forever and anyone with the key can add rows (flood brake).
  New servers are always protected now.
- Presence is signed since `botpresence` (16 Nov): before it, any member with the server key could make anyone look
  online (presence was only sealed). A captured signed payload can still be replayed for up to 40 minutes; unsigned
  presence of people on older apps still shows.
- Open items: [the 20 Nov handoff](handoff-2026-11-20.md), section 5, points 5 and 6.
- The other person in a 1-on-1 DM knows its key. A group invite, a secret link or a stored server with that key is
  never opened as a group or server (`isDmSecret`, `src/dm/direct.js`): there they could own the conversation.
  Check: `tools/bench/dm-key.mjs`.
- 1-on-1 DMs change their keys every day they're used ([how](friends-and-dms.md), `src/dm/turns.js`): both identity keys
  and the whole database open only what was sent before the first change. Still open: whoever has a person's browser
  storage or account password reads what that person can. Someone with a stolen signing key can post a key as them. A
  database that hides the key changes can hold a DM on its newest key, not bring back an older one. The rows' `iv` shows
  which messages share a key. DM settings, names, typing and presence stay under the first key. Never go back to a
  Hive without `turns.js`: it can't open these messages. Check: `tools/bench/dm-turns.mjs`.
- What a member's app sends is JSON of any shape: turning `{"toString": null}` into text throws, and a list with a key in it
  passes a pattern for a key. A handler of settings events (`applyGov`, `applyMeta`) reads everything it needs before it
  changes anything: then an event counts whole, with its line in the audit log and its permission snapshot (`authHist`),
  or not at all, in every app and after every reload. The name in an event goes through `metaName`, a key through `keyOk`.
  Check: the `others` cases in `tools/bench/flows.mjs` play every kind of event with odd values; a new kind goes on their
  list.
- Claude reads what people read. Any member can run a changed app, so whatever the apps leave out or cut (a message from
  somebody who was kicked, one too soon for the slowmode, the end of a long edit), the MCP server (`mcp/`) has to leave out
  too, and it has to take exactly the settings and key events they take: otherwise a member could write to Claude where no
  person sees it, or give it a key and members that nobody else has. So these rules are one copy for both
  (`src/shared/`: `rows.js`, `gov-check.js`, `keys.js`; src/README.md "src/shared/"). Checks: `mcp/test.mjs` 1j and 2e.
- `script-src blob:` in the CSP is there for plugins: their sandbox frames inherit the page's policy and load the plugin
  as a blob script. `connect-src` names this Hive's own Supabase project, not `*.supabase.co`.
- 22 Dec 2026 audit: `docs/reports/2026-12-22-secaudit.md` (what was found, fixed, and is still open).
- 13 Dec 2026 end-to-end audit (PRs 22 to 28, 30, 31): `docs/reports/2026-12-13-secaudit.md` has every finding, what
  is still open, and Ivo's steps (the SQL from PR 24 isn't active until he runs it).
