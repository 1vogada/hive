---
date: 2026-11-09
branch: srvplugins
base: c7715fd
commit: 5d98393
merged: 2026-11-09 into main (f910333)
task: "Server plugins, isolated per server"
status: done
pc: work PC
---

# Server plugins

Backfilled on 9 Nov 2026 from the agent's final chat report and git; the agent did not write this file itself.

## In short

Server admins can turn on plugins that ship with Hive for their whole server; members don't install anything.
Each server's plugin runs as its own instance, only while that server is open, and only sees that server.
Members are told once, can see what the plugin may do, and can switch it off for themselves.

## What changed

- Server settings → Plugins (admins): on switch, permission ticks, Save, who turned it on, a "Changes" list for
  people with View audit log; read-only for others.
- New permission "Manage plugins"; owners and Administrators have it.
- Members get a one-time notice per change and Server menu → "Plugins in this server…" with details and their own switch.
- Settings → Plugins is split into "Your plugins" and "Server plugins" (grouped per server).
- "Careful" permissions (read everything, send as the member) stay off until the member ticks them; a server
  plugin always asks before each message it sends.

## Design decisions

- Only plugins shipped in the repo can be turned on, by id (`PLUGIN_BUILTIN_REG`: Dice user + server, PiP
  companion user only). An event with a `code` field is refused; admin-uploaded code is written up in PLUGINS.md
  as a next step, not built.
- Plugins can't run "on the server": that would need the server key and break end-to-end encryption; an
  always-on bot member is the way for that (PLUGINS.md).
- Code is fetched from Hive's own site only when needed (browser cache, revalidated); the service worker caches nothing.
- Separate instances: user plugin keyed by id, server plugin by `s:<serverId>:<id>`; nothing (frames, ports,
  storage, salts, menus, rate limits, stopped state) is shared. `splSync` starts the open server's plugins and
  stops all others on every switch; `plPermsOf`/`plRpc` also refuse calls live, before the instance stops.

## Code map

- `app.js`: `P.MANAGE_PLUGINS`, `P_ALL`, `PLUGIN_BUILTIN_REG`, `splSync`, `plPermsOf`, `plRpc`, `plCurrent(r)`,
  `pluginsServerLeft` (from `leaveServer`), `RESET_WIPE`, role editor, Server settings → Plugins.
- `mcp/hive-mcp.mjs`: replays the event with the same checks; `hive_list_servers` shows `plugins`.
- `plugins/tests/probe.js`, `runServer` in the attack suite. PLUGINS.md, README, HANDOFF.

## Formats

- Settings event in the meta room: `{k:"server-plugin", id, on: true|false, perms:[...]}`, signed; each event
  replaces that plugin's entry; replayed in row order into `g.plugins`. Owned servers only, never DMs.
- `P.MANAGE_PLUGINS = 1 << 19`, `P_ALL = (1 << 20) - 1` (app and MCP).
- localStorage: `hive-plugin-sdata-<sid>:<id>` (plugin storage), `hive-plugin-srv` (member choices); wiped on
  leave, kick, server delete and Hive reset.
- MCP `hive_list_servers`: `plugins: [{id, permissions}]` (read-only, never runs them).

## Tests

- Plugin attack suite: 231/231 (98 new server-plugin checks: cross-server, storage, ports, forged events, refused
  code, unapproved, revoke; `evil.js` reran as a server plugin; no requests to attack hosts).
  `node mcp/test.mjs --offline`: 213/213 (no new MCP tests). `check-sandbox.mjs` green.
- Demo-tested (three demo people): Dice on for one server only, visible there and not in another; a member
  switching it off and on, and refused when trying to change it for the server; PiP companion kept as a user
  plugin across servers and after reload; a late joiner got the notice; phone width; both icon looks; the role editor.
- **Not tested:** a DM in the isolation test, a real Document PiP from a server plugin, real Supabase, member
  choices across two devices (they are per device, not synced), Firefox and Safari, an older Hive next to this one
  (by reading: it would accept the event under Manage server and ignore it).

## Known limits and risks

- Member choices are per device.
- Only built-in plugins; custom server code isn't possible yet.

## Follow-ups

- Admin-uploaded plugin code (encrypted attachment pinned by sha256, approved once per hash), as written in PLUGINS.md.

## Ivo must do

- nothing (no SQL).

## Commits

- `5d98393` Server plugins: admins turn plugins hosted with Hive on per server, each instance isolated to its server
- Worktree: `wt-srvplugins` in the session scratchpad (work PC), pushed: yes (with main), uncommitted files: none.
