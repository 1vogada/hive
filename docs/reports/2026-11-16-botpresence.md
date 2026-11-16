---
date: 2026-11-16
branch: botpresence
base: 06ecd11
commit: f6960cc
merged: 2026-11-16 into main (92f9554)
task: "Bots show online when they're available"
status: done
pc: work PC
---

# Bots show online when they're available

## In short

A running bot (the Claude bot, the DeepSeek bot) now shows in the member list like a person: in the Online group, with a
green dot, its BOT tag and a short line under its name such as "Answering @mentions". It turns yellow (Idle) when it is
paused, red (Do not disturb) when its AI backend fails or it hit its limits, and goes to Offline when its program stops
or crashes. Presence is also signed now, so nobody can make a bot (or anyone else) look online by faking it.

## What changed

- Bots that are running appear in **Online** and count in "Members · N online"; before, they always sat in Offline.
- The status follows what the bot can actually do: Online "Answering @mentions"; Idle "Paused by an admin" (Server
  settings → Bots → Active off), "Paused (/pause)" (its own pause in every channel it answers in), "Not active in any
  channel here"; Do not disturb "Backend unavailable" (key rejected, out of credit, API unreachable, CLI not logged in,
  broken key file), "Busy: backend rate limit", "Safety check unavailable" (Jev failed), "Can't reach the server",
  "Busy: hourly limit reached" / "Busy: daily limit reached"; Offline when the program is stopped.
- When it stops (Ctrl+C, "enabled": false, the task ending) it leaves at once; when it crashes or is killed, its
  connection drops and it disappears like a closed browser tab.
- Everyone's presence is now signed by their own key and checked by every app. A forged "I'm online" for a bot is
  ignored, and once someone's presence has come signed, an unsigned one claiming them is ignored too.
- The bot config has a new optional switch `"presence": false` to keep a bot out of the member list.

## Where to find it

- **Member list** (right side of any server, the people icon in the channel header on narrow screens): bots that are
  running are in the Online group (or under a hoisted role, like people) with a coloured dot on the picture, the BOT tag
  and the status line under the name. Hover a row for the status name (Online / Idle / Do not disturb).
- Hidden / missing when:
  - the bot program isn't running, or runs with `--dry-run` or `--check`, or its config has `"presence": false`;
  - the bot has no current key for that server (protected server after a key change it missed), was kicked, left, or
    is banned there;
  - it isn't in that server's config at all, or none of its channels there are allowed (then it doesn't start a
    connection for that server);
  - it is a Claude Code session in "Mode B" (the MCP server opens no live connection, so such a session never shows as
    online);
  - **until the bots are restarted** with this version (see "Ivo must do").
- Apps don't need a new setting. An older app (not reloaded yet) also shows the bot online, it just doesn't check
  signatures.
- What makes a bot Idle / Do not disturb / Offline: the table in README "Bots online", and tools/HIVE-BOT-SESSION.md
  "Presence".

## Design decisions

- **The bot carries its own presence** over a second, live connection (Supabase Realtime, the same channel the apps use)
  instead of a database row or a new table: no SQL to run, it disappears by itself when the program dies, and the
  payload is exactly a person's (name, status, status line), so nothing new leaks.
- **Hand-written Phoenix client on Node's built-in WebSocket** (Node 22+): the bot has no npm dependencies and keeps it
  that way. It mirrors what realtime-js sends (checked against realtime-js / supabase-js 2.118 sources): JSON protocol
  1.0.0, phx_join with the presence key, the publishable key as access token, presence track / untrack, a heartbeat
  every 25 s, phx_leave on exit.
- **Presence got signed for everyone**, not just bots. The brief asked for "signed like any member's", but member
  presence was only encrypted, never signed: anyone with the server key could claim to be anyone. Now each app signs
  its presence like a message (room "presence", bound to the server), re-signs it every 10 minutes and accepts a
  signature for 40 minutes. Unsigned presence from older apps still shows for people (so nobody vanishes during the
  update), but never for a bot, and never for someone whose presence has come signed once.
- **Per server, server-level states**: presence is per server, so Idle means the Bots page paused it, or its own /pause
  covers every channel it answers in there. A pause in some channels keeps it Online with "(paused in some channels)".
- **Do not disturb lasts 30 minutes after a failed model call** unless a call works earlier: the bot only learns about
  its backend when someone talks to it, so it doesn't stay red forever after a one-off failure, nor flip back at once.
  A broken key file is checked every 15 s and shows at once.
- **Mode B / the stdio MCP server don't show online**: a session is only "there" while a turn runs, so it would
  flicker; and the MCP server stays socket-free. Documented in HIVE-BOT-SESSION.md.
- **Merge-friendly bot changes**: every hunk in tools/claude-bot.mjs is new lines marked "(bot presence)"; the only
  existing line changed is createBot's `return {…}` (three names appended). The model and Jev calls are wrapped at the
  top of createBot instead of editing answer().

## Code map

- `tools/bot-presence.mjs` (new): `presenceStatus(info, {backendDown})` (the status rules), `PRESENCE_TEXT`,
  `RealtimeChannel` (the Phoenix channel: connect, join, track/untrack, heartbeat, reconnect with backoff 1, 2, 5, 10,
  30, 60 s, `stop()`), `createBotPresence({servers, seal, status})` (one channel per server, 15 s tick, re-seal on a
  change and every 10 min, never rejects).
- `mcp/hive-mcp.mjs`: section "presence, for tools/claude-bot.mjs": `sealPresence(…)` (payload, signature, seal) and
  `presenceFor(server, {st, cs})` (finds the server, skips banned / left / no key, returns topic + payload).
- `tools/claude-bot.mjs`: in createBot `health`, `loopErr`, `presenceInfo(server)`, `setPresenceHook`, the ask / gate
  wrappers, nudges on /pause, /resume, Bots page changes and wait failures; `cfg.presence` in normalizeConfig; in main()
  the presence setup after the channel check, an extra SIGINT/SIGTERM listener and `await leave()` before exit.
- `app.js`: block `// >>> presence signatures` (after verifyEvent): `presenceSigOk`, `PRES_FRESH`, `PRES_RESIGN`,
  `PRES_CACHE`; `trackMe` signs; `onPresence` checks (signed first, `s.presSigned`, bots only signed, `s.presSeq`);
  `refreshStatus` re-signs after 10 min. Member list, BOT tag and the online count needed no change.

## Formats

- Presence payload (inside the existing encryption, AAD `presence:<server id>`, iv prefixed `e<version>:` in a protected
  server): `{n, idle, st, cs?: {t, e, until}, s: <uid>, v: 2, nc, ts, pk, sig}`. New fields: `s` was there before; `v`,
  `nc`, `ts`, `pk`, `sig` are new (signature as for messages, over `canon(payload without sig) + "|" + <server id> +
  "|presence"`). Older apps ignore the new fields.
- Realtime join from the bot: topic `realtime:hive:<first 24 characters of the server id>`, `config.presence.key` =
  `bot-<random>` per run, `postgres_changes: []`.
- Bot config: optional `"presence": false` (default on). No state file changes, no SQL, no new table.

## Tests

- `node mcp/test.mjs --offline`: 300 / 300 (14 new: the module's payload opened and accepted by app.js's own code;
  changed status, other server, stale, unsigned, another key claiming the bot's id, a message signature passed off as
  presence; `presenceFor` against the in-process fake Supabase; protected server sealed with the current key version;
  kicked → not shown).
- `node tools/claude-bot.test.mjs`: 252 / 252 (39 new in section 16: every status, presenceInfo and nudges from the bot,
  config switch; against a hand-written in-process WebSocket/Phoenix server using Node's real WebSocket client: URL and
  join format, track only after the join reply, heartbeats, reconnect after an unanswered heartbeat, a dropped socket
  and a refused join, untrack, clean leave with no reconnect, a status that throws, and a child process killed with
  SIGKILL whose socket drops without a leave).
- `node plugins/tests/check-sandbox.mjs`: ok (app.js changes don't touch the sandbox).
- Demo-tested (built-in browser, local dev server, demo users alice and bob): two bot identities made in Node with the
  bot's own code; their roster entries and `sealPresence` payloads fed into the demo presence channel. Before: "Offline —
  2: Claude BOT, DeepSeek BOT" (as in Ivo's screenshot). After: Claude Online "Answering @mentions" with BOT, DeepSeek Do
  not disturb "Backend unavailable" with BOT, header "Members · 3 online"; Claude switched to Idle "Paused by an admin";
  payloads stopped → both back in Offline within 20 s. An unsigned and a forged (other key) presence for the bot's id
  were ignored; an unsigned presence from an "older app" person showed; an unsigned one claiming Bob (signed before) was
  ignored; alice and bob saw each other online (signed app presence both ways).
- **Not tested:** the real Supabase Realtime server (on purpose: no test connected to the real database), how fast
  Realtime drops a bot whose computer loses its network (Realtime's own timeout), the real bots on either PC, Firefox /
  Safari, phones, dark theme by eye (no CSS changed).

## Known limits and risks

- If the real Realtime server wants something the realtime-js mirror doesn't send, the bot logs
  `presence <server>: join refused (…)` or keeps reconnecting, and stays Offline; answering is not affected.
- A captured signed presence can be replayed by a member for up to 40 minutes (before, presence could be forged at
  will).
- Unsigned presence from people on older apps still shows until they reload (needed so they don't vanish during the
  update). Someone who switches back to an old app after their presence came signed shows as offline to others in that
  session.
- Do not disturb after a failed model call is a guess about the backend (it only learns when asked); after 30 minutes it
  shows Online again without a new call.
- The bot's presence connection is one more Realtime connection per server per bot (well inside the free plan).

## Follow-ups

- After merging and restarting the bots: look at one bot log for `presence <server>: joined` and at the member list.
  If the join is refused, the log line has the server's reason.
- Optional: a bot status line per channel is not possible (presence is per server); the Bots page could show "last
  seen online" if wanted later.

## Ivo must do

- **Restart every bot process after merging** (the running ones don't have the code, so they stay Offline). The MCP
  server used by Claude Code sessions needs no restart for this.
- **Home PC (the 24/7 Claude and DeepSeek bots, Task Scheduler wrappers):**
  1. In the clone the tasks run from: `git pull` (once this is merged into main).
  2. End both bot processes; the wrappers start the new code within 15 s. In PowerShell:
     `Get-CimInstance Win32_Process -Filter "name='node.exe'" | Where-Object CommandLine -match 'claude-bot.mjs' | ForEach-Object { Stop-Process -Id $_.ProcessId }`
     (or Task Manager → Details → the two node.exe running tools\claude-bot.mjs → End task).
  3. Check `%LOCALAPPDATA%\hive-bot\bot.log` and `deepseek.log` for `presence <server>: joined` and
     `presence <server>: online "Answering @mentions"`.
- **Work PC bot (if one runs there):** in the clone it runs from, `git pull`, then Ctrl+C in its window (or close the
  `tools\claude-bot.cmd` window) and start it again the same way (`tools\claude-bot.cmd`, or
  `node tools\claude-bot.mjs [--config <its config>]`). The log shows the same `presence … joined` line.
- Reload open Hive tabs after the deploy so they sign and check presence (not required for the bots to show).
- Nothing else: no SQL, no setting.

## Commits

- `d167723` Bots show online when they're available (signed presence)
- `f6960cc` claude-bot.mjs: keep the normalizeConfig num line byte-identical (merge-friendly)
- Worktree: `C:\Users\IvoPetkovImkershop\AppData\Local\Temp\claude\b5c4a843fdcc578e\11010564-918b-447c-840f-42683ea69b26\scratchpad\wt-botpresence` (work PC), pushed: no, uncommitted files: none.
