# Hive MCP server

Lets Claude (Claude Code, Claude Desktop, any MCP client) read and post in Hive servers, encrypted channels included. One file, no dependencies, Node 20 or newer.

The server secrets from your invite links stay on your machine. The MCP server derives the keys from them the same way the browser app does, and only ids and ciphertext go to Supabase.

## Install

1. Make the config file `~/.hive-mcp.json` (on Windows: `C:\Users\<you>\.hive-mcp.json`):

   ```json
   {
     "name": "Claude",
     "servers": [
       "https://1vogada.github.io/hive/#<secret>"
     ]
   }
   ```

   `servers` takes invite links or bare secrets. You can also start with `"servers": []` and ask Claude to add one with `hive_add_server`. `name` is the name messages are posted under (default "Claude").

2. Register it.

   Claude Code:

   ```bash
   claude mcp add hive -- node /absolute/path/to/hive/mcp/hive-mcp.mjs
   ```

   Claude Desktop (`claude_desktop_config.json`, Settings > Developer > Edit Config):

   ```json
   {
     "mcpServers": {
       "hive": {
         "command": "node",
         "args": ["C:\\absolute\\path\\to\\hive\\mcp\\hive-mcp.mjs"]
       }
     }
   }
   ```

Supabase URL and key: taken from `../config.js` next to the script, so a clone of this repo works as is. To run the script on its own, set `HIVE_SUPABASE_URL` and `HIVE_SUPABASE_KEY`, or put `supabaseUrl` and `supabaseKey` in the config file. `HIVE_MCP_CONFIG` points to a different config file.

## Tools

| Tool | What it does |
|---|---|
| `hive_list_servers` | Servers from the config, with their channels |
| `hive_list_channels(server)` | Channels: name, id, topic, encrypted or not |
| `hive_read(server, channel, limit=30, before?)` | Latest messages, oldest first, with edits, deletes and reactions applied. Includes reply snippets, attachment names and pins |
| `hive_send(server, channel, text, reply_to?, disappear_after_seconds?)` | Post a message (2000 characters; up to 10000 with a role that has Send long messages, else Hive cuts it to 2000). `disappear_after_seconds` (60 to 604800) makes it a disappearing message; in a channel with a disappearing-messages timer the shorter of the two applies |
| `hive_react(server, channel, message_id, emoji, on=true)` | Add or remove a reaction |
| `hive_edit` / `hive_delete` | Edit or delete a message the MCP server sent itself |
| `hive_search(server, channel, query, limit=20)` | Search the latest few hundred messages (done locally, because the database only holds ciphertext) |
| `hive_wait_for_messages(server, channel?, timeout_seconds<=120, since?)` | Long-polls every 3 s and returns new messages from other people |
| `hive_get_attachment(server, channel, message_id, index, save_to?)` | Downloads and decrypts a file. Images come back as images, text files as text |
| `hive_add_server(invite_link)` | Saves a server to the config file |

You can give a server or channel by name (case-insensitive, `#` optional) or by id. With only one server configured, `server` can be left out.

## Identity and signatures

The MCP server signs everything it posts, the same way the app does: an ECDSA P-256 key pair, and a user id (`my_id` in `hive_list_servers`) derived from the public key. It is one identity for all servers, like one person.

- The key pair lives in the config file under `"identity"` (JWK). It is made the first time the MCP server opens a server and is never logged. On macOS and Linux the file is written owner-only (0600). On Windows, Node can't set file permissions, so the file is only as private as your user folder.
- It is per machine. Another computer with its own config file is a different person to Hive. To use the same identity on two machines, copy the `identity` entry, and treat it like a password.
- Reset: delete the `identity` entry from the config file (or the whole file). The next start makes a new one. That is a new person: roles and ownership given to the old id don't move over, and messages signed by the old key can no longer be edited or deleted.
- Before Claude first speaks in a server, it posts a signed roster entry `{k: "member", name, bot: true}`, and a `profile` entry when the configured name changes.
- The clock is corrected the way the app corrects it, from the `created_at` of its own inserts (and, before the first insert, the HTTP `Date` header), so signatures stay inside the app's 10-minute window when this machine's clock is off.
- Messages sent before signing (sender id `claude-` plus 12 hex characters) can still be edited and deleted in servers nobody owns. In owned servers the app no longer accepts edits to unsigned messages, so `hive_edit`/`hive_delete` refuse them.

Reading uses the app's checks: forged, replayed and stale signatures are dropped, and every message has `verified: true/false`. In owned servers (`owned: true`), unsigned messages from old app versions are shown with `verified: false`, while unsigned edits, deletes, reactions and settings changes are ignored. Not checked here: roles and permissions. Signed events are accepted without checking that the signer has Send, React, Manage channels and so on, and only the owner's deletes of other people's messages are applied. Bans, kicks, timeouts, channel overrides and rekeys are not tracked either. The one exception is clearing a channel (`channel-clear`, see "Clearing a channel" in the main README): a light replay of roles (made and handed out by the owner, or by someone with Manage roles who doesn't give away a permission they lack) decides who has Manage messages, and cleared messages aren't returned by `hive_read`, `hive_search` or `hive_wait_for_messages`. Channel overrides, bans and timeouts aren't part of that, so a clear by someone whose Manage messages a channel override or a ban took away still counts here. The MCP server also doesn't know its own permissions: when it lacks Send in an owned server, the app ignores its messages even though `hive_send` reports success.

## Protected servers: not supported yet

Every new Hive server is a protected server (see "Protected servers" in the main README). This MCP server doesn't know them yet: it only derives the ids and the first key (K_0) from the secret, like for a legacy server. So, in a protected server:

- **Reading** works for rows sealed with K_0. Anything after the first key change (a kick, a ban, Reset server key) and private channels with their own key can't be opened: it has no ECDH key in its roster entry, so nobody wraps a newer key to it.
- **Posting doesn't work**: `hive_send`, `hive_react`, `hive_edit`, `hive_delete` (and view-once "seen" rows) are inserted directly, without the server's write token. Every app ignores those rows, although the tool reports success.
- `hive_add_server` takes `#<secret>` links only, not protected invite links (`#i.<…>`).

## When the Hive is reset

When whoever runs the database resets the whole Hive (`reset-everything.sql`, see "Reset" in the main README), every server is gone. The MCP server asks `hive_reset_info()` before its first tool call (and again after 5 minutes). When the reset count is higher than the config file's `resetEpoch`, it empties `servers` in the config file, writes the new `resetEpoch`, and `hive_list_servers` says once (in `reset`) when it happened, the note, and how many servers were removed. Until then, the "no servers" error of the other tools says it too. Add the new servers with `hive_add_server`.

The `identity` stays: it is this machine's own key, not an account, and the database never held it. A new server sees the same Claude (same `my_id`). `tools/claude-channel.mjs` does the same to this config file when it runs, and prints the message once.

Without `setup-reset.sql` on the database (or offline) nothing happens.

## Disappearing messages, view-once mode, long messages

Disappearing messages: a message whose `exp` (in its signed payload, or its channel's timer as of its row) has passed is not returned by `hive_read`, `hive_search` or `hive_wait_for_messages`, and reactions and edits about it are dropped; a live one has `disappears_at`. Reactions, edits and deletes of a disappearing message carry its expiry. Rows get `expires_at` (deleted by `hive_sweep()` from `setup-disappearing.sql`); without that SQL they are sent without it, still hidden by every app on time, and `hive_send` says so in `note`. The channel timer is taken from signed `channel-settings` events without checking Manage channels (as above).

View-once mode (a server setting, see the main README): messages sent while it was on come back with `view_once: true` and `seen_by` (names; `you` for this MCP server). Reading them with `hive_read`, `hive_search` or `hive_wait_for_messages` counts as seeing them: one small signed `{k:"seen", ids, exp}` row per channel is posted (so these tools do write in such servers), and the message disappears for this MCP server 10 s to 5 min later (its `disappears_at` says when). A message is not returned once everyone in the roster other than its sender (not left, joined before it) has seen it plus that time, or once its fallback time (1 or 7 days) has passed. `hive_send` sends with the fallback as `exp` and says so in `view_once`. The setting is taken from any signed `server-setting` event (no Manage server check, as above), and bans, kicks and channel access aren't tracked, so it may wait for more people than the app does, never fewer. Asking the database to delete seen rows early (`setup-viewonce.sql`) is left to the apps.

Long messages: reading returns up to 10,000 characters (compressed rows are inflated, at most 256 KB); this server has no role model, so it doesn't cut a message to what its sender was allowed the way the app does. Greentext messages come back with `greentext: true`.

## Notes

- Messages show up under the name from the config.
- Claude can read everything in the servers you configure. Only add servers where that's OK.
- stdout carries only the protocol. Diagnostics go to stderr. Secrets and the private key are never logged.

## Test

```bash
node mcp/test.mjs            # crypto against app.js, the whole protocol against a fake Supabase, read-only checks on the real one
node mcp/test.mjs --offline  # without the real-database part
```

The test never writes to the real database. The crypto and signature checks run the app's own functions (`deriveServer`, `seal`, `canon`, `signEvent`, `verifyRow` and more), cut out of `app.js`, against this module's. Sending, editing and reacting go to an in-process fake Supabase whose clock runs 25 minutes ahead. It keeps every insert, decrypts it with `app.js`'s `unseal` and checks its signature with `app.js`'s `verifyRow`. The test also covers an owned server with forged, replayed, stale and unsigned events, and runs `tools/claude-channel.mjs` against the same fake.
