# Hive MCP server

Lets Claude (Claude Code, Claude Desktop, any MCP client) read and post in Hive servers, encrypted channels and protected servers included, and keep issue-mode channels up to date. No dependencies, Node 20 or newer. Run it from a copy of this repo: besides `mcp/` it loads `config.js` and the rules it shares with the app (`src/shared/`).

The server secrets from your invite links stay on your machine. The MCP server derives the keys from them the same way the browser app does, and only ids and ciphertext go to Supabase.

## Install

1. Make the config file `~/.hive-mcp.json` (on Windows: `C:\Users\<you>\.hive-mcp.json`):

   ```json
   {
     "name": "Claude",
     "servers": [
       "https://hive.kiripad.dev/#<secret>"
     ]
   }
   ```

   `servers` takes secret links or bare secrets. You can also start with `"servers": []` and ask Claude to add one with `hive_add_server` (that is the way for protected servers, see below). `name` is the name messages are posted under (default "Claude").

2. Register it.

   Claude Code:

   ```bash
   claude mcp add hive -- node /absolute/path/to/hive/mcp/hive-mcp.mjs
   ```

   On Windows, write the path with forward slashes (`node "C:/Claude 2/hive/mcp/hive-mcp.mjs"`). Typed with backslashes in Git Bash, the shell eats them: `~/.claude.json` then holds `C:Claude 2hivemcphive-mcp.mjs`, node can't find the file and exits, and Claude Code shows "Connection closed". `claude mcp get hive` shows the path it will run.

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
| `hive_list_channels(server)` | Channels: name, id, topic, encrypted or not, and `ai`: `"none"` (user only: never touched), `"members"` (AI + users) or `"open"` (not encrypted), with `ai_note`; `ai_helper: true` where the app's AI helper is allowed; `was_open: true` and `encrypted_since` (the switch's row id) for an open channel that was encrypted |
| `hive_read(server, channel, limit=30, before?)` | Latest messages, oldest first, with edits, deletes and reactions applied. Includes reply snippets, attachment names and pins. `unreadable_rows` counts rows sealed with a key this identity doesn't have |
| `hive_send(server, channel, text, reply_to?, disappear_after_seconds?, send_at?)` | Post a message (2000 characters; up to 10000 with a role that has Send long messages, else Hive cuts it to 2000). `disappear_after_seconds` (60 to 604800) makes it a disappearing message; in a channel with a disappearing-messages timer the shorter of the two applies. `send_at` (ISO time, 1 minute to 30 days ahead) sends it later: stored now, shown to everyone then (see "Send later" below) |
| `hive_react(server, channel, message_id, emoji, on=true)` | Add or remove a reaction |
| `hive_edit` / `hive_delete` | Edit or delete a message the MCP server sent itself |
| `hive_search(server, channel, query, limit=20)` | Search the latest few hundred messages (done locally, because the database only holds ciphertext) |
| `hive_wait_for_messages(server, channel?, timeout_seconds<=120, since?)` | Waits for new messages from other people on Supabase Realtime (no polling: see "Live updates") and returns them as soon as they arrive, as they stand then: with an edit that came right after, without one deleted meanwhile |
| `hive_get_attachment(server, channel, message_id, index, save_to?)` | Downloads and decrypts a file. Images come back as images, text files as text. `save_to` is a plain file name, saved in `HIVE_MCP_DOWNLOADS` (default `~/Downloads/hive-mcp`), never over an existing file |
| `hive_add_server(invite_link, wait_seconds=30)` | Joins a server and saves it to the config file: a protected server's invite link (`…#i.<…>`) or a secret link (`…#<secret>`). See "Protected servers" |
| `hive_issues(server, channel, status?, include_archived?)` | Issues of an issue-mode channel with their latest status, newest first. `status: "none"` lists messages without one |
| `hive_issue_set(server, channel, message_id, status)` | Sets `open`, `doing`, `done` or `wontfix` (`none` clears it) |
| `hive_issue_archive(server, channel, message_ids \| "done", unarchive?)` | Archives issues (or brings them back); `"done"` takes every done issue |
| `hive_manage_info`, `hive_channel_create`, `hive_channel_edit`, `hive_channel_settings`, `hive_channel_delete`, `hive_category`, `hive_channel_permissions`, `hive_order`, `hive_role_create`, `hive_role_edit`, `hive_role_delete`, `hive_member_roles`, `hive_role_picker`, `hive_moderate`, `hive_nickname`, `hive_server_settings`, `hive_invite_create`, `hive_invite_revoke`, `hive_proposals`, `hive_proposal_withdraw` | Server management: **every change waits for a person's approval** in the app unless the server turned on Apply without approval for this bot, and **never raises this bot's own rights**. See "Server management" below |
| `hive_layout_export(server)`, `hive_layout_apply(server, layout, dry_run?, parts?, why?)` | Copy a server's structure (roles, categories, channels with their settings and who may see them, role picker, welcome screen, a few server settings) to another server, through the same approvals. See "Layouts" below |
| `hive_pin(server, channel, message_id, on=true)` | Pin or unpin a message (Manage messages in an owned server) |
| `hive_poll(server, channel, action, ...)` | `create` a poll (question, 2-10 answers, multiple, ends_in_hours, anonymous) or `vote` (answers by text or number; `[]` takes it back). In an anonymous poll the vote is signed with the app's one-off key for this identity and poll, so nobody can tell it came from here |
| `hive_checklist(server, channel, action, ...)` | `create` a checklist (title, items, others_can_add), `tick` / `untick` / `remove` items (by key from `hive_read`, or text), `add` items, with the app's rules (author, Manage messages, others_can_add) |

`hive_read`, `hive_search` and `hive_wait_for_messages` are marked as not read-only: in a server with view-once mode on, reading posts a small signed "seen" row (that is what makes view-once messages go). `hive_list_servers` finishes joins that were let in meanwhile (a roster entry). Nothing they write changes anyone's messages.

What the app would refuse is refused here too, with the reason, instead of a success that nobody sees: posting without Send (an announcement channel, a timeout, a channel override), sooner than the channel's slowmode allows (with how long to wait), in a forum or media channel (the apps show only its posts, and this server can't start one), reacting without React, a channel it may not see, more than 2,000 characters without Send long messages, a server it was kicked or banned from, a protected server whose current key it doesn't have. (Before, a post to a protected server went straight into the table, which the database refuses for protected servers.)

You can give a server, channel, role, category or member by name (case-insensitive, `#` optional, "General chat" finds `#general-chat`; a member by nickname too) or by id. A channel's name can be in any alphabet (`channelSlug` in `src/shared/basics.js`, the app's own rule); one with no letter or digit in it (`🎉`) finds nothing. An id is whatever the settings event says, so somebody can make a channel, role or category whose id is another one's name: when a name and an id lead to different ones, nothing happens and the answer lists them, and an id that reads like a channel's name while no channel is called that is answered with the name of the one it belongs to. `#leads` is always a name. Whoever did something (wrote, reacted, voted, made an invite, decided a request) is given by the name the server knows, and somebody who calls themselves "You" with their id after it (`You #abc123`), because `you` is this server's own identity (`memberName`, `whoIs` in `lib/features.mjs`). A message the server can't make sense of is left out of what it reads, with a line on stderr; the ones around it still come. With only one server configured, `server` can be left out.

## Identity and signatures

The MCP server signs everything it posts, the same way the app does: an ECDSA P-256 key pair, and a user id (`my_id` in `hive_list_servers`) derived from the public key. It is one identity for all servers, like one person. Next to it sits an ECDH P-256 key pair (`epriv`/`epub`), the identity's key-exchange key: protected servers wrap their keys to its public half, which the roster entry carries as `ek`.

- Both key pairs live in the config file under `"identity"` (JWK: `priv`/`pub` for signing, `epriv`/`epub` for key exchange). They are made the first time the MCP server opens a server (an older identity gets its ECDH pair added then) and are never logged. On macOS and Linux the file is written owner-only (0600). On Windows, Node can't set file permissions, so the file is only as private as your user folder.
- It is per machine. Another computer with its own config file is a different person to Hive. To use the same identity on two machines, copy the `identity` entry, and treat it like a password.
- Reset: delete the `identity` entry from the config file (or the whole file). The next start makes a new one. That is a new person: roles and ownership given to the old id don't move over, and messages signed by the old key can no longer be edited or deleted.
- Before Claude first speaks in a server, it posts a signed roster entry `{k: "member", name, bot: true, ek}`, and a `profile` entry when the configured name or the ECDH key changes. In a protected server it posts it right when it joins, so the next key change includes it.
- The clock is corrected the way the app corrects it, from the `created_at` of its own inserts (and, before the first insert, the HTTP `Date` header), so signatures stay inside the app's 10-minute window when this machine's clock is off.
- Messages sent before signing (sender id `claude-` plus 12 hex characters) can still be edited and deleted in servers nobody owns. In owned servers unsigned rows don't count at all anymore (8 Nov audit), so those messages aren't shown and `hive_edit`/`hive_delete` refuse them.

## Reading uses the app's rules

What a tool returns is what a member with this identity's roles sees in the app. The rules are the app's own code (`src/shared/`), never copies: a row that every app leaves out and Claude reads would be a way to tell Claude something that no person sees.

- **The settings log** is replayed the way app.js replays it (owner, roles and their order, channel overrides, minimum roles, channel types and settings, slowmode, bans, kicks, timeouts, rekeys, nicknames, protected-server key events, private channels' keys, clears). Which event counts is `govWhy` (`src/shared/gov-check.js`), for the whole event, also the fields this server has no use for: one that the apps refuse changes nothing here either.
- **Every channel row** goes through the app's gate (`rowGate`, `src/shared/rows.js`), judged by the state as of its row id: forged, replayed and stale signatures are dropped; once a server has an owner, unsigned rows are dropped, and so are rows from someone who was banned or kicked or wasn't allowed to post, react or pin there (Send, React, Attach, Manage messages, View channel, timeouts).
- **Messages the apps leave out**: sooner after its sender's last one than the slowmode as of its row allows, without a picture or video in a media channel, with a link while the panic button is on, with something in it that can't be read. In a forum or media channel only its posts are there (threads aren't read), and a bot's messages that the apps fold are left out.
- **Text the apps cut**: a message, and what it was edited to, ends where its sender's right ends (2,000 characters, 10,000 with Send long messages).
- **Words nobody sees**: invisible characters are taken out of every answer (`plText`, the rule for plugins). A message that the app draws as a card (a poll, an event, a checklist, a dice roll, a game, a whiteboard, a role picker) has the card's words as its `text`, not the ones that were sent with it. One that is only the link of a GIF is `[GIF]`: the app shows the picture there, not the link. A file's `type` is one from a list, else `application/octet-stream`.
- **Who**: a signed message's `author` is the name the server knows for its `author_id` (the roster's), not the name the row claims; that one comes as `claimed_name` only when somebody else here has that name. `nickname` is what the app shows in this server in the place of the name. The same goes for who ticked, added, closed, voted, reacted, opened or saw something, always with the id beside the name (`by_id`, `added_by_id`, `status_by_id`, `by_ids`, `opened_by_ids`, `seen_by_ids`): two people can have the same name. `verified: true/false` is on every message, and `not_a_member: true` marks a signed row from someone who isn't in the server (open channels take rows from anyone with the link). `forwarded_from`: from a channel here that Claude may read, it has the channel's name of now and, when the original is loaded too, its author (with `author_id`) and its time. Everything else in it is what the sender's app said, and nothing proves that.

Not kept, because it changes nothing this server reads or may do: the audit log, the server's pictures, custom emoji and sounds, the welcome screen's rules acceptance.

## Protected servers

Every new Hive server is protected (`setup-servers.sql`): its rows only go in through `hive_post` with the write token of the current key version, the key changes on every kick, ban or "Reset server key", and joining goes through invites. The MCP server does all of this the way the app does:

- **Joining**: `hive_add_server` with an invite link (`https://…/hive/#i.<…>`) opens the invite (which counts a use), posts a signed join request with its ECDH key in the invite's lobby and waits up to `wait_seconds` (30) for a member's Hive to let it in. That Hive wraps the current key to it and hands over the server secret; the secret (not the invite) goes into `servers`, and the roster entry with `ek` goes out right away. With nobody online, the request waits in the config file (`pendingJoins`) and `hive_list_servers` looks again each time; a server with manual approval waits for a moderator.
- A secret link of a protected server works only while it still opens the current key (version 0, before the first kick) or for someone already in its roster. Otherwise `hive_add_server` says to ask for an invite.
- **Keys**: version 0 comes from the secret; later versions only from key events the replay authorized (the 8 Nov audit rules: rotations only by the owner or someone with Kick, Ban or Manage server, through the gate, with `kid` matching the key; grants only of the current version, by someone who has it). Older versions come from the `prev` chain of authorized rotations, so a newcomer reads back to the start. Which key event counts, and what it changes, is the app's own code (`protWhy`, `applyProt`, `chanKeyWhy`, `applyChanKeys`: `src/shared/keys.js`). Nothing an unchecked row says is used; rows sealed with a version learned later are opened by the next replay pass. Manage and owner tokens are never kept: this server doesn't moderate. Keys aren't stored: they are learned again from the settings log on every start.
- **Private channels**: their own key (`chan-keys`, rows `c<v>:`) when it was shared with this identity; otherwise `hive_read` reports `unreadable_rows` and `hive_send` says the key is missing.
- **Posting**: `hive_post` (`hive_post2` for disappearing messages, plain `hive_post` without `setup-disappearing.sql`) with the write token of the current version. When the database says the key changed, it reads the settings log again and retries with the new key, like the app's `sendSealed`.
- **A ban ends every invite** of the server in its own event (`inv: true`, `invitesEnd` in `src/shared/gov-rules.js`), so `hive_manage_info` lists none after it.
- **Kicked or left out**: kicked or banned, every write tool says so. A key change that left it out while it is still in the roster (an app that didn't know its key yet): it posts a knock in the server's knock room (at most every 10 minutes per version), says it asked, and any member's Hive that is open shares the key.
- `hive_list_servers` shows `protected`, `key_version`, `cannot_post` (why not) and `pending_joins`; `hive_list_channels` shows `private`, `no_key`, `hidden` (no View channel: every channel tool refuses it, also in a server that isn't protected, where this server has the key; the app doesn't show it either) and `ai` (see "AI modes").
- Not done here (the app's job, since it needs someone online): letting others in, answering knocks, sharing keys, rotating private channels' keys.

### Giving Claude access to a protected server

1. In Hive: Server settings → Invites (or the invite button) → make an invite. One use and a short expiry are enough.
2. Tell Claude: "add this Hive server: <invite link>" (it runs `hive_add_server`). Keep Hive open on one of your devices so it can let Claude in; that happens on its own within seconds.
3. Claude is then a member like anyone else (a BOT-labelled roster entry). Give its identity roles as usual (`my_id` in `hive_list_servers` is its user id), and kick it to take access away: the key changes and Claude can't read or post anything new.

## AI modes: user-only channels

Every channel has an AI mode ([docs/ai-modes.md](../docs/ai-modes.md)): `"none"` (user only), `"members"` (AI + users) or `"open"` (a
plain channel). In a protected server an encrypted channel without `{k: "channel-settings", id, ai: "members"}` is user
only; an unprotected server's encrypted channels count as `"members"` (anyone with the link reads them).

- This MCP server is an AI member (its roster entry says `bot: true`), so the app never gives it a user-only channel's
  key, and drops what it would post there. On top of that, belt and braces: every channel tool (`hive_read`, `hive_send`,
  `hive_search`, `hive_react`, `hive_edit`, `hive_delete`, `hive_get_attachment`, `hive_wait_for_messages` with a channel,
  the issue tools, `claude-channel` through the MCP config) refuses a user-only channel with the reason, writes nothing and
  shows nothing; `hive_wait_for_messages` without a channel skips its rows; a user-only channel's key is dropped after
  every replay however it came; channel keys are only taken from authorized key events (an older app's grant to an AI
  member is refused); and it never walks a `prev` chain into a key version made while the channel was user only.
- In `"members"` and `"open"` channels it works as before.
- **An open channel that was encrypted** ([docs/claude-channels.md](../docs/claude-channels.md#encrypting-an-open-channel): `{k:"channel-encrypt", id, ai}` in the
  settings log, Manage channels, protected servers, replayed and checked as of its row like the app does) has the new
  mode from that row on: `"members"` reads and posts encrypted like any AI + users channel, `"none"` is refused like any
  user-only channel (its plain history too). Rows of the channel after the switch must be sealed: plain rows after it
  (an older app's, or the converting app's "encrypted now" notice for older apps) are dropped. Plain rows before it are
  its history from while it was open (unless it was cleared): `hive_read` returns them with `before_encryption: true`.
  Reactions, edits and issue statuses about old messages that come after the switch are encrypted rows and count. `channelAi(srv, ch)` (exported) gives the mode for other code
  built on this module (e.g. a chat bot that only answers where AI is allowed).
- The rules are the app's own (`aiModeOf`, `aiShut` in `permsIn` / `ckAllowed`, `ckDue`, `chanKeyWhy`, `botMarkWhy`:
  `src/shared/`); `mcp/test.mjs` also runs app.js's replay beside this one on the same events.

## Issue tracking

A channel in issue mode ([docs/issue-mode.md](../docs/issue-mode.md); `{k: "channel-settings", id, issues, issueTriage}`, Manage channels, owned servers only) treats its messages as issues. One implementation serves `hive_read`'s `issue: {status, archived}` field and the issue tools, by the app's rules (`issKeep`, `issState`: `src/shared/messages.js`), with permissions as of each event's row. Of each person's events about an issue the newest 200 count, so nobody can drown the others':

- A top-level message (not a reply) posted while the channel was in issue mode is "open" by itself.
- `{k: "issue", ref, st: "open" | "doing" | "done" | "wontfix" | null}`, signed, in the channel's room: the latest valid one wins. Valid from the message's signed author for open / done / wontfix on their own message (not doing, not clearing), from anyone with Manage messages in the channel, and from every member while `issueTriage` was `"everyone"`.
- `{k: "issue-archive", ids: [≤ 200 ids as strings], un?: true}`: archive / unarchive, by Manage messages or the author.
- `hive_issues` lists issues with their status, who set it (`status_by`, `status_by_id`) and when (`status: "none"` lists messages that aren't issues). `hive_issue_set` and `hive_issue_archive` check these rules for this MCP server first and refuse with the reason (no Manage messages, not its message, "doing" on its own) instead of posting something every app ignores; `"done"` archives only the done issues it may. In a channel without issue mode `hive_issue_set` still posts and says the app won't show it. `hive_list_channels` shows `issues: true` (and `issue_triage: "everyone"`).

## Disappearing messages, view-once mode, long messages

Disappearing messages: a message whose `exp` (in its signed payload, or its channel's timer as of its row) has passed is not returned by `hive_read`, `hive_search` or `hive_wait_for_messages`, and reactions and edits about it are dropped; a live one has `disappears_at`. Reactions, edits and deletes of a disappearing message carry its expiry. Rows get `expires_at` (deleted by `hive_sweep()` from `setup-disappearing.sql`); without that SQL they are sent without it, still hidden by every app on time, and `hive_send` says so in `note`. The channel timer is taken from authorized `channel-settings` events (Manage channels once the server has an owner).

Send later: a message row can carry `at` (epoch ms, the database's clock) in its signed payload, the time it shows (`send_at` in `hive_send`; `/later` and ⏰ in the app). The signed `ts` stays the posting time. Until `at`, others' scheduled messages are not returned by `hive_read`, `hive_search` or `hive_wait_for_messages`, and can't be reacted or replied to; this MCP server's own come back with `scheduled_for` (`hive_delete` cancels one, `hive_edit` changes its text). From `at` on they are ordinary messages whose `time` is `at`. `hive_wait_for_messages` returns one when it becomes due if this process saw its row (in that tool or in `hive_read`); otherwise it only shows up in `hive_read`. Disappearing timers count from `at`; `send_at` is refused in view-once servers and when `at` plus the timer is more than 30 days away. An `at` that isn't after the row's `created_at` or is more than 30 days (+ 10 minutes) after it is ignored. `tools/claude-channel.mjs` hides them too when it reads through the MCP config; its plain fallback (no config) doesn't know `at`.

Checklists ([README.md](../README.md#features), "Features"): a message with `cl: {t, i: [items], open}` comes back with `checklist: {title, others_can_add, done, total, items: [{key, text, done, by?, by_id?, at?, added_by?, added_by_id?}]}`, the items as they are now, and `text` says the same ("☑️ title", then "✅ item" or "☐ item" per line). Its `{k:"check", ref, i, on}` (tick: anyone who may post there; the latest per item wins), `{k:"check", ref, add}` (the author, Manage messages, or anyone when `open`) and `{k:"check", ref, rm}` (the author or Manage messages) rows are judged with the same rules as app.js's "checklists" section (`mcp/test.mjs` 1g runs both on the same events). `hive_checklist` ticks, unticks, adds and removes items (it checks the same rules first and refuses with the reason).
An item or an issue given to someone ([docs/tasks.md](../docs/tasks.md)) also has `assigned_to`, `assigned_to_id` and `due` (a day), in `hive_read` and `hive_issues`.

Role picker ([docs/role-picker.md](../docs/role-picker.md)): the settings replay knows `{k:"role-pick", groups:[{id, name, one, roles}]}` (Manage roles; only pick-safe roles: nothing beyond Send / React / Attach / Create invite / View channels, no channel override giving more; roles that join or leave the list below the sender's top role) and `{k:"role-self", add, rm}` (the member, for themselves; every role in it pickable at that row, in the roster, not timed out or banned, at most one added per pick-one group). The rules (`rpSafe`, `rpGroups`, `rpWhy`, `rsWhy`, `rsApply`) are the same as app.js's "role picker" section, and `mcp/test.mjs` (1d) runs both on one log. A message with `rp: {g}` from someone with Manage roles at its row comes back from `hive_read` with `role_picker: [{group, pick_one, roles: [{name, mine?}]}]` (the groups as they are now) and text saying the same. There is no tool to pick roles: a bot never takes roles for itself ("Server management" below), and every app of this version ignores a bot's role pick that adds one.

View-once mode (a server setting, see [docs/view-once.md](../docs/view-once.md)): messages sent while it was on come back with `view_once: true` and `seen_by` (names; `you` for this MCP server; their ids: `seen_by_ids`). Reading them with `hive_read`, `hive_search` or `hive_wait_for_messages` counts as seeing them: one small signed `{k:"seen", ids, exp}` row per channel is posted (so these tools do write in such servers), and the message disappears for this MCP server 10 s to 5 min later (its `disappears_at` says when). A message is not returned once everyone in the roster other than its sender (not left, joined before it) has seen it plus that time, or once its fallback time (1 or 7 days) has passed. `hive_send` sends with the fallback as `exp` and says so in `view_once`. The setting is taken from authorized `server-setting` events (Manage server once the server has an owner), and who still has to see a message is the roster minus who left, was banned or can't see the channel, like the app. Asking the database to delete seen rows early (`setup-viewonce.sql`) is left to the apps.

View-once attachments ([docs/view-once.md](../docs/view-once.md#view-once-attachments)): a message with `vf` (files sent with "view once" in the app) is returned with its text plus `[view-once photo: it can only be opened once, in the Hive app; not available here]` and `view_once_attachment: {what, count, opened_by, opened_by_ids}`. The files are never downloaded or decrypted here, `hive_get_attachment` refuses them, their names aren't searchable, and reading them posts no seen row. `opened_by` comes from signed `{k:"seen", ids, o: 1}` rows; the message is gone 30 s after every member who can see the channel (bots aside, this MCP server included) opened it, at the latest 7 days after it was sent. A `vf` needs Attach files like `f`.

Long messages: compressed rows are inflated (at most 256 KB), and a message or an edit is cut to what its signed sender was allowed at its row (2,000 characters, or 10,000 with Send long messages), like the app. Greentext messages come back with `greentext: true`.

## Notes

- Messages show up under the name from the config.
- Claude can read everything in the servers you configure except user-only channels (protected servers; see "AI modes"). Only add servers where that's OK.
- stdout carries only the protocol. Diagnostics go to stderr. Secrets and the private key are never logged.
- Request volume (every request counts against the Supabase project's plan): nothing is polled (see "Live updates" below; `HIVE_MCP_POLL_MS` and `HIVE_MCP_POLL_MAX_MS` are gone). `HIVE_MCP_META_FRESH_MS` (default 15000) is how old a server's settings log may be before a tool call reads it again, only for a server without a live subscription. When the database answers 402 (over its plan's limits), 429 (too many requests), 503, or refuses the key, every request of the process stops for a while (15 min for 402 and the key, the 429's Retry-After or 1 min, 30 s for 503) and tools fail at once with that message; `tools/claude-bot.mjs` and `tools/jira-bot.mjs` wait until then. Settings logs are cached in `.hive-mcp-cache/` next to the config file (the sealed rows as the database has them, no keys), so a new process only reads newer rows; `HIVE_MCP_META_CACHE=0` turns that off.

## Live updates (no polling)

An MCP process asks the database nothing while nothing happens. Waiting works on Supabase Realtime events instead:

- One WebSocket per process (per Supabase project, `mcp/realtime.mjs`), shared by everything in it: the waits of every
  server, a bot's presence (`tools/bot-presence.mjs`), `tools/claude-channel.mjs watch`, `tools/demo-users.mjs join`.
  It sends a heartbeat frame every 25 s (Phoenix needs one; not a database request) and reconnects with backoff: 2 s,
  doubling up to 5 min, at least 15 min when Realtime says the project is over a limit, and never before a REST pause
  (402 / 429) of the same process ends.
- The first `hive_wait_for_messages` for a server subscribes to `postgres_changes` INSERTs on `public.messages` with
  `server=eq.<id>` and `server=eq.<pid>` (the topic is `hive-rows:<server id>`; the app's `hive:` topic carries presence
  and typing, which this doesn't need). The anon role may read every row, so each event carries the whole row: the
  message is decoded from it with no request. The wait is a promise the event resolves (or its timeout, its
  cancellation, or the due time of a send-later message it knows: one timer for that time).
- One read since the cursor when the subscription is new or came back after a drop (and when an event comes without its
  row), so nothing is missed across gaps. Never on a timer.
- The settings log (channels, roles, bot settings, decisions on proposals, clears, keys) follows the same events: once
  read after the subscription went live, no tool call reads it again until a settings row arrives (it comes as an
  event). A server without a subscription (this process never waited there) is read on tool calls, at most every
  `HIVE_MCP_META_FRESH_MS`; a subscribed one whose socket is down isn't read at all until the socket is back.
- `hive_reset_info` is asked once per process and once more after the socket reconnected (a reset deletes rows, which no
  INSERT event shows). Not every few minutes.
- A subscription no wait used for 30 minutes is closed (a bot's servers stay: `watchServer`, presence).
- If Realtime can't connect (the project restricted, 402): the wait ends with an error that says so and when the next
  try is (`err.retryAt` for the bots). It never falls back to polling.

What still makes requests: tool calls (reads, posts, the settings log of a server without a live subscription), one
catch-up per (re)connect, a send-later message when it is due (one read of its channel), a reply's original when it
isn't among the rows the events brought, and `hive_reset_info` as above.

## Bot settings (Server settings → Bots)

This MCP server is a bot (its roster entry says `bot: true`), so a server's bot settings apply to it: `{k:"bot-config", uid,
on, abilities, commands, channels, rate, word}` ([docs/bots.md](../docs/bots.md)), replayed with the app's own rules (`src/shared/bots.js`, which
this server imports).

- `hive_list_channels` and every `hive_wait_for_messages` result have `bot_config`: `configured` (false: nobody set it up,
  everything allowed, `rate` null), `paused`, `word`, `rate`, `channels` (ids, null = all its AI mode allows), `abilities`,
  `commands` ({on, channels}), `set_by`, `set_at`. A channel it isn't active in has `bot_off` with the reason.
- Refused with the reason ("Not allowed by the bot settings of …"), nothing written: posting while paused or in a channel
  it isn't active in, Post off, reacting (React), editing and deleting (Edit), issue statuses and archives, a
  `disappear_after_seconds` (Send disappearing messages), `@everyone` / `@here` (Ping @everyone), more than `rate` posts a
  minute in one channel; reading history, searching and listing issues (Read the channel); `hive_get_attachment` (Open
  attachments); waiting on one channel while paused or not active there. A server-wide wait skips those channels.
- Other bots' rows that the apps ignore or fold are left out of `hive_read` & co.

## Server management (waits for a person's approval)

The management tools never change a server by themselves ([docs/bot-approvals.md](../docs/bot-approvals.md)). Each one builds the settings events
the app itself posts and sends one signed `{k:"bot-proposal", acts, why}`; nothing changes until a person with the
permission approves it in the app (Server settings → Bot approvals), whose app then posts those events signed by them.
The tools return `status: "pending"`, `proposal_id`, `steps` (in words), `needs` (the permissions an approver needs) and
`expires_at` (7 days). Follow up with `hive_proposals`; `hive_wait_for_messages` returns early with `proposals_decided`
when one of its pending proposals was approved, rejected or withdrawn.

- Needs an owned server and the matching ability under Server settings → Bots → this bot → **Management (risky)**
  (Manage channels, Manage roles, Moderate members, Create invites; all off by default, also while the bot's settings were
  never saved). Otherwise the tool is refused with the reason and nothing is written.
- **Apply without approval** (`direct` in the bot settings, off by default): the tool posts the events itself when the
  replay would take the first one from this identity now (its own roles need the permission). Then `status: "applied"`
  (invites: with their `link`), or `"partly applied"` with `stopped_because` when a later step was refused. When it can't
  (no permission, a kick or ban in a protected server, an AI mode change, its own roles), it falls back to a proposal and
  says why in `note`. Every app checks each such event against the bypass, the ability and the roles as of its row.
- What it refuses before posting: the fields the rules don't allow (`propActWhy`), unknown channels, categories, roles,
  members or invites, more than 30 steps in one proposal (the layout tool splits bigger changes into parts).
- **Partly direct**: with Apply without approval, the steps are applied one by one while the replay would take each from
  this identity; at the first one it can't (say, an override for a role above its own), that step and the rest go out as
  **one** proposal (`status: "partly applied"`, `applied`, `not_applied`, `stopped_because`, `proposal_id`).
- **Never its own rights** (`selfRaiseWhy` in the shared rules, [docs/bot-approvals.md](../docs/bot-approvals.md)): no tool, no proposal and no
  direct event may give this bot more than it has: a role for itself, more permissions for @everyone or for a role it has,
  a channel override that lets it do more (also in a channel the same proposal makes), a lower minimum role or an
  announcement channel opened up where that lets it in, a higher rank among the roles (moving roles around it), lifting
  its own timeout or ban, or roles and member overrides that give another bot more. The tools refuse with the reason
  before anything is written; every app ignores such a proposal or direct event; and the app's Approve button checks
  again on the state at that moment (a request that was harmless when it was made but would now raise the bot's rights
  can't be approved). It never takes self-assignable roles either.
- **User-only channels** (AI modes): this bot never gets their key and never reads or posts there. It may still manage
  them with Manage channels (its server-wide permission and the channel's overrides, as if the channel weren't user only):
  who sees them (`visible_to`, overrides), slowmode, the disappearing timer, issue mode, notifications. Never what decides
  whether AI may read a channel: an AI mode change always waits for a person, and turning AI on in a user-only channel
  (user_only -> ai_and_users) is refused outright: a person does that in Channel settings → AI. Its AI helper switch is a
  person's too. Like a person, once the bot has made a channel private to roles it doesn't have, it can't see it, so it
  can't change it any more either.
- **Server settings** need a fifth ability, **Manage server settings** (Bots → Management (risky), off by default); the
  approver needs Manage server. Edit history always waits for a person, even with the bypass, and its step carries the
  app's privacy warning. Join approval (auto / manual) isn't offered to bots.

| Tool | What it proposes |
|---|---|
| `hive_manage_info(server)` | Read-only: roles (id, name, colour, position, permissions, member count), categories with their channels, members (id, name, roles, bot, timed out, banned), invites (without revoked ones and those that ended more than a week ago), this identity's permissions, its management abilities and `apply_without_approval`, its pending proposals |
| `hive_channel_create(name, category?, topic?, type?, ai?, slowmode_seconds?, disappear_seconds?, issue_mode?, issue_triage?, notifications?, ai_helper?, min_role?, visible_to?, why?)` | A channel (text, announcement, forum, media, voice, stage; `ai`: `user_only` / `ai_and_users` in protected servers), with its topic, settings, and `visible_to` roles (up to 20: those roles can see it, then @everyone can't). Returns `channel_id` |
| `hive_channel_edit(channel, name?, topic?, slowmode_seconds?, category?, position?, why?)` | Rename, topic (`""` clears), slowmode, move to a category (`"none"`: out) and position (1 = first there) |
| `hive_channel_settings(channel, issue_mode?, issue_triage?, ai?, notifications?, disappear_seconds?, slowmode_seconds?, type?, ai_helper?, min_role?, visible_to?, why?)` | Everything Channel settings has: issue mode (and who triages), AI mode (`user_only` / `ai_and_users`, see above), notifications (normal / silent / important), the disappearing-messages timer, slowmode, text / announcement, AI helper, minimum role, and `visible_to` (private to these roles; `["@everyone"]` public again). Only what differs is sent |
| `hive_order(what, order, why?)` | Reorder `channels`, `categories` or `roles`: the listed ones keep their places among themselves, in the given order |
| `hive_channel_delete(channel, why?)` | Delete a channel |
| `hive_category(action, category?, name?, why?)` | `create`, `rename` or `delete` a category |
| `hive_channel_permissions(channel, role, view?, send?, react?, attach?, manage_messages?, manage_threads?, why?)` | A role's override in one channel: `allow`, `deny` or `default` per permission |
| `hive_role_create(name, color?, permissions?, hoist?, mentionable?, why?)` | A role; permissions by name ("Send messages", "MANAGE_MESSAGES"). Returns `role_id` |
| `hive_role_edit(role, name?, color?, add_permissions?, remove_permissions?, hoist?, mentionable?, why?)` | Change a role (or @everyone's permissions) |
| `hive_role_delete(role, why?)` | Delete a role |
| `hive_member_roles(member, add?, remove?, why?)` | Give a member roles or take them away (never this bot itself) |
| `hive_role_picker(groups, why?)` | The role picker's groups `[{name, pick_one, roles}]` (only pick-safe roles; `[]` turns it off) |
| `hive_nickname(nickname, member?, why?)` | Its own nickname: at once (Change nickname). Someone else's: a proposal (Moderate members; the approver needs Manage nicknames) |
| `hive_server_settings(name?, description?, view_once?, view_once_grace_seconds?, view_once_max_seconds?, receipts?, edit_history?, welcome?, welcome_rules?, self_assignable_roles?, why?)` | Server name, description, view-once mode, message receipts, edit history (always a person, with the warning), the welcome screen. Ability: Manage server settings |
| `hive_moderate(member, action, minutes?, reason?, why?)` | `timeout` (minutes, up to 8 days, counted from the approval), `remove_timeout`, `kick`, `ban`, `unban` |
| `hive_invite_create(valid_hours?, max_uses?, channel?, why?)` | An invite (protected servers). Once approved, `hive_proposals` shows its `link` (only to this bot) |
| `hive_invite_revoke(invite, why?)` | Revoke an invite (its id or 8+ first characters) |
| `hive_proposals(server, status?, id?, all_bots?, limit?)` | Read-only: its proposals with `status` (pending, approved, rejected, withdrawn, expired), `steps`, `why`, `decided_by`, `decided_at`, `note`; pending ones with `needs` and `expires_at`; an approved invite with `invites: [{id, link}]` |
| `hive_proposal_withdraw(server, id)` | Takes back one of its pending proposals |

## Layouts: copying a server's structure

`hive_layout_export(server)` returns a server's structure as JSON (`hive_layout: 1`), read-only and without any management
ability: `roles` (top first: name, colour, permission names, hoist, mentionable, nickname scopes), `everyone`
(@everyone's permissions), `channels` (no category) and `categories` (`{name, channels}`), each channel with `type`,
`topic`, `ai` (`user_only`, `ai_and_users`, `open`), `slowmode_seconds`, `disappear_seconds`, `issue_mode`,
`issue_triage`, `notifications`, `ai_helper`, `min_role` and `permissions` (`[{role, allow, deny}]`, roles by name,
@everyone last), `role_picker`, `welcome`, and `server` (description, view-once mode, receipts, edit history). Never in
it: messages, members or their roles and nicknames, bans, invites, keys, secrets, ids, member-specific overrides, pictures
(icon, banner, emoji), plugins and bot settings, the server's name (`left_out` says so).

`hive_layout_apply(server, layout, dry_run?, parts?, why?)` builds such a layout (or a hand-written one in the same
shape; `visible_to` works there too) in a server, in this order: roles (new ones below the existing ones, in the
layout's order), categories, channels (each with its topic, settings and overrides, role overrides first, @everyone last),
the order of categories and channels, the role picker, the welcome screen, server settings, edit history last.

- **Idempotent**: roles, categories and channels that exist by name are skipped (`skipped`), never changed or deleted;
  a role picker or welcome screen the server already has is left alone; what this bot's pending proposals already ask
  for is not asked again (`already_waiting`). Applying the same layout twice does nothing the second time.
- **dry_run: true** returns `would_do` (each part's steps in words), `skipped`, `refused` (with why) and `how` (directly,
  or how many proposals), and writes nothing.
- Otherwise it goes through the approval system like every management tool: with Apply without approval (and this
  bot's roles allowing it) as much as possible is applied directly; the rest waits as proposals, one if it fits (30 steps,
  6000 characters), else parts whose reason says which proposal to approve first. A later part's Approve is greyed in
  Bot approvals until the earlier part is approved (its roles and channels don't exist yet).
- **Refused, never asked** (`refused`): anything that would raise this bot's own rights (more for @everyone or a role it
  has), open channels (only a person makes those), overrides or picker entries for roles it can't find, parts whose
  management ability is off (Manage roles for roles and the role picker, Manage channels for categories, channels and the
  order, Manage server settings for the server part and the welcome screen), bad entries.
- `parts`: only some of `server`, `roles`, `channels`, `order`, `role_picker`, `welcome`.

Example: "Export the layout of Ivo's test server and apply it to Team Hive, dry run first."

## Claude bot

[tools/claude-bot.mjs](../tools/claude-bot.mjs) runs Claude as a chat bot in Hive on top of this server's code (`callHiveTool`, exported for it: a tool call in-process, same config, identity and rules). It answers @mentions and replies with the Claude Code CLI, every tool off. Setup, the safer locked mode and the "this session" mode ([tools/HIVE-BOT-SESSION.md](../tools/HIVE-BOT-SESSION.md)): [docs/claude-bot.md](../docs/claude-bot.md).

For it, messages from `hive_read`, `hive_search` and `hive_wait_for_messages` carry `author_bot: true` when the author's roster entry says `bot: true`, and `reply_to.mine: true` when the message replies to one of this MCP server's own.

Presence ([docs/bots.md](../docs/bots.md#bots-online-when-a-bot-shows-as-available)): `presenceFor(server, {st, cs})` and `sealPresence(…)` build the payload an app's presence
has (`{n, idle, st, cs?}`, signed with this identity, room "presence", sealed with the current key version) plus the
Realtime topic; the bot sends it with [tools/bot-presence.mjs](../tools/bot-presence.mjs). This server itself (stdio)
opens no Realtime socket, so a Claude Code session using it doesn't show as online.

## The code

`hive-mcp.mjs` is what Claude Code runs: the MCP protocol over stdio, and the one module the tests and `tools/` import (it
re-exports what they use from `lib/`). Everything else is in `lib/`, one ES module per area, which Node loads as it is (no
build step). The rules this server applies the same way as the app (which settings events count, which rows of a channel
count and show, the limits and `clean`, permissions, roles, nicknames, the role picker, channel settings and overrides, key
events and private channels' keys, what a message can hold, who may edit or delete it, polls, checklists, issues, bot
settings and bot approvals) are not copied in here: `lib/` imports them from `../src/shared/`, the same modules app.js is
built from (src/README.md "src/shared/"), so a rule changes in one place. What stays here is this server's own side: its
crypto on Node's, the replay of the settings log around those rules, the tools.

| Module | What is in it |
|---|---|
| `lib/core.mjs` | This server's own limits, logging, `fail` / `UserError`, base64url, `secretFrom`, `asSeen` (every answer goes through it: nothing in it that the app wouldn't show) |
| `lib/crypto.mjs` | A server from its secret, sealing and opening rows, invites and lobbies, wrapping keys to people |
| `lib/identity.mjs` | Signed events (`signEvent`, `verifyRow`), the database's clock, disappearing / send-later / view-once times, anonymous poll keys, this machine's identity |
| `lib/config.mjs` | The config file (`~/.hive-mcp.json` or `HIVE_MCP_CONFIG`), the Supabase URL and key, `context()` |
| `lib/files.mjs` | Attachments: a message's files, view-once kinds, telling images and text apart |
| `lib/db.mjs` | The database's brakes (402 / 429 / 503), REST reads and inserts, `rpc` |
| `lib/servers.mjs` | Hive resets, each server's state (per config file), finding a server and a channel by name (`onlyOne`: when a name and an id lead to different things) |
| `lib/gov.mjs` | A server's state (`govDefaults`), as of a row (`authSnap`, `authAt`), and which channels this server may read (`mayRead`, `chanRefuse`, AI modes) |
| `lib/bots.mjs` | What this bot refuses under its bot settings, and what they say (`bot_config`) |
| `lib/replay.mjs` | What a settings event that counts changes (`applyEntry`, `applyGov`, `applyMeta`), `govReplay`. Which ones count: `govWhy` in `src/shared/gov-check.js` |
| `lib/keys.mjs` | Server key versions, private channels' keys, opening rows, replaying the settings log |
| `lib/meta.mjs` | The settings log kept on disk (`.hive-mcp-cache`), `refreshMeta` |
| `lib/live.mjs` | Live rows over Realtime (`feedOf`, the waits) |
| `lib/messages.mjs` | Rows to messages: decoding, the gate, `buildChannel`, `buildNew` (a few new rows), `fmtMsg`, history, send later, how long a slowmode still holds this server back, view-once seen rows |
| `lib/features.mjs` | Polls, role picker cards, checklists, issues, and who did something there (`whoIs`) |
| `lib/posting.mjs` | Writing rows: `sendRow`, `postEvent`, knocking, the roster entry, `insert` |
| `lib/joining.mjs` | Joining a protected server with an invite (pending joins, the lobby) |
| `lib/tool-args.mjs` | What the tools take and say: message ids and times, text, server and channel flags |
| `lib/manage.mjs`, `lib/layouts.mjs` | Server management (proposals and direct acts), layouts |
| `lib/tools/` | The tools, in groups (`chat`, `issues`, `manage`, `messages`, in the order `tools/list` gives them), and the argument shapes they share (`schema`) |

After an edit, `node tools/check-mcp.mjs --fix` writes the import lines and `export`s, and `node tools/check-mcp.mjs`
checks them (`node tools/test.mjs` runs it too): every name a module uses is declared, imported or a Node global,
top-level names are unique across the modules, none of them is a name `src/shared/` has (import that one instead), and
nothing reads another module's `const` while the modules load in an import cycle. A new module goes in `lib/`; using one of its names elsewhere is enough for `--fix` to import it. What the
tests or `tools/` need from `lib/` gets re-exported by `hive-mcp.mjs` (add the name to one of its `export { … } from`
lines; `--fix` moves it to the module that has it). `lib/` never imports `hive-mcp.mjs`. What differs per identity (each
server's state, the reset check) is kept per config file, so `tools/demo-users.mjs` runs several people in one process.

## Test

```bash
node mcp/test.mjs            # crypto against app.js, the whole protocol against a fake Supabase, read-only checks on the real one
node mcp/test.mjs --offline  # without the real-database part
```

The test never writes to the real database (its real-database part only reads, and asks `hive_server_info` about a random id). The crypto and signature checks run the app's own functions (`deriveServer`, `seal`, `canon`, `signEvent`, `verifyRow` and more), cut out of `app.js` (`tools/lib/app-code.mjs`), against this module's. The rules both run are one copy (`src/shared/`): section 0 checks that no copy crept into `mcp/`, and sections 1d to 1i run the app's rules against this module's replay of scripted settings logs (`govReplay`), entry by entry. Section 1j runs app.js's whole replay beside this module's on every kind of settings event with something odd in every field (some 14,000 events) and compares the two servers after each: a new kind gets a line there. Section 2e posts what a changed app can (rows that every app hides or shortens, wrong names, ids that are other channels' names) and checks what Claude gets. Sending, editing and reacting go to an in-process fake Supabase whose clock runs 25 minutes ahead, with `setup-servers.sql`'s functions (`hive_post`, `hive_post2`, register, rotate, invites). It keeps every insert, decrypts it with `app.js`'s `unseal` and checks its signature with `app.js`'s `verifyRow`. The test also covers an owned server with forged, replayed, stale and unsigned events and permissions, and runs `tools/claude-channel.mjs` against the same fake.

Protected servers (section 2c): the server, its rotations, invites, grants and private channels' keys are made with `app.js`'s own code (`deriveServer`, `signEvent`, `makeWraps`, `writeToken`, `skidOf`, `kidOf`, `inviteKeys`, `lobbyKeys`). The MCP server joins with an invite, reads versions 0 and 1, posts and reacts through `hive_post`, follows a kick of someone else (version 2), ignores forged key events (a rotation by a plain member, a grant with a wrong key, a rotation under the old server id), reads and posts in a private channel, keeps issues, is kicked itself (refused, nothing written), let in again with a new invite, knocks after a key change that left it out and posts again once a member answers. A second MCP server let in at version 4 reads back to version 0. `claude-channel` posts and reacts in the protected server through the MCP config and says what to do without it. An open channel encrypted as AI + users (with history, reactions and an issue status) is read with its old plain history and the encrypted messages, never a plain row after the switch; the MCP posts and reacts there encrypted, `hive_wait_for_messages` skips stale plain rows, `tools/claude-bot.mjs` (on these same tools) answers there; `claude-channel` says why its plaintext path stopped and reads it through the MCP config; the history deleted (clear up to the switch); a second one encrypted as user only is refused everywhere. Bot settings (end of 2c): not set up, forged and malformed `bot-config` ignored, another bot paused (its rows left out), `bot_config` / `bot_off` in `hive_list_channels`, every refusal (channel, react, issue status, archive, disappearing, @everyone, attachments, the rate, read off, paused), `tools/claude-bot.mjs` following them (plan, `--check` lines, `/clawd help`, an off command ignored, pause from a wait round), and the rules themselves on hand-made states.

Live updates (section 2d): the fake database also speaks Realtime (`mcp/fake-realtime.mjs`: WebSocket, Phoenix join with `postgres_changes`, INSERT events for every row it adds) and counts every REST request. An MCP process nobody calls makes no request and opens no socket; an idle wait makes zero requests; an INSERT ends a wait at once and its row is used without a read (a reply's original too); `hive_list_channels` / `hive_list_servers` read nothing while subscribed, and a settings row shows up through its event; a send-later message wakes the wait at its due time; after the connection drops, one catch-up read brings what was posted meanwhile and the next tool call asks the reset count once; an event without its row costs one read; bot presence resealing on a fast timer reads nothing and shares the socket; a project refusing connections (HTTP 402) gets a clear error, its backoff, and no polling.
