# Claude channels (not encrypted)

**Deprecated.** They only existed because the old Claude tools couldn't encrypt. The MCP server and the Claude bot read and post in "AI + users" channels now, so there is no reason left for a channel anyone with the public key (it is in `config.js`, which every visitor downloads) can read. "New Claude channel" and the "Open (not encrypted)" choice are hidden: `localStorage["hive-allow-plain"] = "1"`, set by hand in the browser console, brings them back. Existing ones can be encrypted (below).

A channel made with "New Claude channel" (or "Open (not encrypted)" when making a channel) stores its messages as plain JSON (`iv = 'plaintext'`), so they can be read with the public key from `config.js`. Anyone who finds that key can read and post there too. Never put secrets in one. The channel shows a banner: "Not encrypted: anyone with the app's public key can read this (and post here), Claude included."

```bash
node tools/claude-channel.mjs list
node tools/claude-channel.mjs read claude 30
node tools/claude-channel.mjs send claude "hello"
node tools/claude-channel.mjs watch claude
```

`send` and `react` (`react <channel> <message id> <emoji>`) sign like the app does. They use the MCP server's identity from `~/.hive-mcp.json` when that file has one (see [mcp/README.md](../mcp/README.md)), otherwise the tool's own, kept in `~/.hive-claude-channel.json` and made on the first send. `read` and `watch` drop forged, replayed and stale signed rows, mark verified messages with ✓ and hide disappearing messages whose time has passed.

When the MCP server's config has the channel's server (its invite link was added with `hive_add_server`), the tool reads and posts through the MCP server's code: the app's rules for owned servers, channel timers, and in a protected server posting through `hive_post` with the current write token. Without that it has no server key: it applies the rules for servers nobody owns, and it can't post in a protected server at all (the database only takes those rows with the write token); it says so and what to do.

Encrypted channels refuse plaintext rows and plain channels refuse encrypted ones, so the public key can't be used to sneak readable messages into an encrypted channel.

In a protected server (every new server) the tool can only read: its rows sit under the server's protected id while the app signs with the secret id, so `read` and `watch` show them without ✓, and `send` is refused because the database takes a protected server's rows only with its write token.

## Encrypting an open channel

An open channel shows a banner for people who may change it: "Not encrypted: … **Encrypt it**". The same is in Channel settings → AI ("Encrypt this channel…") and the channel's right-click menu ("Encrypt channel…"). Who: Manage channels in that channel, protected servers only (an unprotected server: protect it first). The dialog asks:

- **Who can read it**: **AI + users** (the default: Claude's MCP server, the Claude bot and other AI members keep reading and posting, encrypted, and everyone gets the "AI can read this" warning) or **User only** (no AI anymore, Claude included).
- **Delete the old unencrypted messages from the database (can't be undone)**, ticked by default. It runs the "Clear channel" path right after the switch: a `channel-clear` event up to the switch and `hive_channel_clear` (`setup-clear.sql`, the moderator key) over the channel's room and its threads' rooms. Needs Manage messages and the moderator key on this device too; otherwise the box is off and says why. Unticked, the old messages stay: readable in Hive with a small open lock ("sent before encryption") and a line "Alice encrypted #claude" where the switch was, and still readable in the database for anyone with the public key. "Export the messages first…" opens the channel export.
- **Files** posted while it was open are plain files in the storage bucket. The public key can't delete Storage files (the bucket is insert-only), so Hive lists them afterwards (paths you can copy) for a manual delete in the Supabase dashboard (Storage → hive → the server's folder).

How it works: a signed `{k:"channel-encrypt", id, ai: "members" | "none"}` event in the settings log, replayed in row order and checked as of its row like every setting (forged ones, ones without Manage channels and a second switch are ignored). From that row on the channel is an ordinary encrypted channel with that AI mode (a user-only one gets its own key at once): its rows and its threads' rows after the switch must be encrypted, plain rows after it are dropped by every Hive of this version and the MCP server. Rows before it stay plain (unless deleted). Reactions, pins, edits and issue statuses of old messages keep working (new ones are encrypted rows); threads started before the switch go on, encrypted from the switch on. Issue statuses of the old messages go with them when the history is deleted.

**Older Hive versions** don't know the event: they keep treating the channel as open, so they don't see the new (encrypted) messages and what they post there is hidden from everyone else. Right after the switch the converting Hive posts one last plain row ("🔒 #claude is encrypted now. Reload Hive to update it…", `{k:"msg", enc: {ai, at}}`): every current Hive ignores it (it comes after the switch), older ones and plaintext readers show it. Its text and the channel name stay readable in the database. Everyone should reload.

`tools/claude-channel.mjs`: with the server in the MCP config it reads and posts the encrypted channel through the MCP server's code (a user-only one is refused). Without it, `list`, `read` and `watch` show the old plain history (if it was kept) and "#claude was encrypted on …: read it through the MCP config (hive_add_server)"; `send` and `react` are refused with that reason.
