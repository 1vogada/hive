---
date: 2026-11-06
branch: disappear
base: 5e7715c
commit: d50d9b1
merged: 2026-11-06 into main (128acdf)
task: "Disappearing messages: channel timer, per-message timer, database sweep"
status: done
pc: work PC
---

# Disappearing messages

Backfilled on 9 Nov 2026 from the agent's final chat report and git; the agent did not write this file itself.

## In short

Messages can disappear on their own: a channel can have a timer (5 minutes to 7 days), and any single message can
be sent with its own timer through the ⏱ button or `/disappear`. Expired messages vanish live for everyone, and
the database deletes the rows on a regular sweep.

## What changed

- Channel settings: a disappearing timer (off, 5 min, 1 h, 8 h, 1 day, 7 days); ⏱ shows in the header, sidebar and
  message box placeholder, and a line in the channel says who turned it on, changed or off.
- Per message: the ⏱ button in the message box or `/disappear 1m …`.
- Edits, reactions, pins, threads, saved entries, inbox, search results and reply lines go with the message.
  A reply to a gone message says "⏱ message disappeared".
- MCP: `hive_read` respects the expiry; `hive_send` takes `disappear_after_seconds`.

## Design decisions

- The expiry `exp` goes in the signed, sealed payload; edits and reactions take the expiry of the message they
  refer to, so an edit can't extend it. A new message gets the earliest of its own timer, the channel timer and its
  thread's expiry.
- Receivers also apply `created_at + channel ttl`, so messages from older apps are hidden too.
- The database expiry check is a trigger, not a CHECK constraint: a CHECK using now() would break restoring a backup
  with expired, unswept rows.
- A new `hive_post2` instead of changing `hive_post`: re-running setup-servers.sql would otherwise leave two versions
  that PostgREST can't choose between.

## Code map

- `setup-disappearing.sql`: `messages.expires_at`, trigger `hive_expiry_check` (future, at most 30 days 5 minutes
  ahead), partial index, `hive_sweep()` (up to 1000 rows per call), `hive_post2(..., p_expires_at)`, commented
  pg_cron job.
- `app.js`, new section "disappearing messages": `DIS`, `withExpiry`, `hiveSweep` (4 s after load, then every
  10 minutes, once per browser via `hive-sweep-at`), `outExp`, `rowExp`, `expTrack`, `expPurge`, `expTag`,
  `wireDisappear`, `disappearCmd`, demo handle `window.hiveDis`. Hooks in sending, governance (`checkChan`,
  `applyGov`), `handleRowInner`, threads, drafts and saved messages.
- `mcp/hive-mcp.mjs`, `mcp/test.mjs`, README "Disappearing messages".

## Formats

- Channel timer: `{k:"channel-settings", id, ttl}` with ttl in seconds (0, 300, 3600, 28800, 86400, 604800).
  Needs Manage channels in owned servers; in servers nobody owns, any signed event carrying only `ttl`.
- Message payload: `exp` (epoch ms); replies carry `rex` (the replied-to message's expiry).
- Saved entries: plaintext `x` (expiry) so they can be removed without the message loaded.
- Demo flag `hive-demo-nodis` plays a database without the SQL.

## Tests

- `node mcp/test.mjs --offline`: 115 passed, 0 failed (104 before; the agent first fixed the harness, which was
  already failing on main).
- Demo-tested (alice/bob): a 10 s channel timer live and after reload; edit, reaction and pin expiring with the
  message; the sweep; per-message timers by `/disappear` and ⏱; saved, inbox, search and reply cleanup; threads;
  a forged timer change refused; a server nobody owns; a protected server through `hive_post2`; the SQL missing;
  phone width.
- **Not tested:** `setup-disappearing.sql` on the real database at the time (only the demo stand-in).

## Known limits and risks

- `expires_at` and the saved entries' `x` are plaintext metadata (which rows disappear and when); documented in README.
- Unread counts don't go down when an unread message disappears; OS notifications already shown stay.
- `tools/claude-channel.mjs` didn't know about `exp` yet.
- The MCP honours any signed ttl without checking Manage channels (only used for its own messages and hiding).
- The protected-server send path detects "SQL missing" by error text, which could in theory match an unrelated error.
- During testing the agent once ran `claude-channel.mjs` with no arguments by mistake: a read-only fetch of the
  public #claude channel; nothing was written.

## Follow-ups

- Teach claude-channel about `exp`.

## Ivo must do

- Run `setup-disappearing.sql` in the Supabase SQL editor (done since; HANDOFF section 2 lists it as applied).

## Commits

- `9d7d179` MCP tests: stubs for the app.js parts the sliced code now needs
- `f2d4c9d` setup-disappearing.sql: expires_at column, expiry check, hive_sweep, hive_post2
- `427f6ef` Disappearing messages: channel timer, per-message timer, live expiry, database sweep
- `21b61ba` MCP: disappearing messages (read respects exp, hive_send disappear_after_seconds)
- `d50d9b1` README and handoff notes for disappearing messages
- Worktree: `wt-disappear` in the session scratchpad (work PC), pushed: yes (with main), uncommitted files: none.
