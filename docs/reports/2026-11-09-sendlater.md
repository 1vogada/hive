---
date: 2026-11-09
branch: sendlater
base: 6745086
commit: 9323728
merged: 2026-11-09 into main (75196c7)
task: "Send later: scheduled messages"
status: done
pc: work PC
---

# Send later (scheduled messages)

Backfilled on 9 Nov 2026 from the agent's final chat report and git; the agent did not write this file itself.

## In short

Messages can be scheduled from 1 minute to 30 days ahead with a ⏰ button or `/later`. The message is posted
right away but sealed with a "show at" time, so the sender doesn't need to be online: other people's apps keep it
hidden until then and show it at its time with the usual notification and unread count. A list per channel lets
the sender edit the time, send now or cancel.

## What changed

- ⏰ button in both composers: In 1 hour, Tonight (20:00), Tomorrow morning (9:00), Monday morning, "Pick a date
  and time…" (local picker showing the time zone).
- `/later <when> <message>`; `<when>` can be 10m, 3h, 20:00, 8pm, tonight, tomorrow 9:00, mon 9:00 or a full date.
- Preview-before-send says "Schedule this message?" / "Scheduled for …".
- "⏰ N messages scheduled here · Show" above each composer opens a list with Edit time, Send now and Cancel.
- MCP `hive_send` takes an optional `send_at`; `hive_read` / `hive_search` hide others' scheduled messages until due
  and show your own with `scheduled_for`.

## Design decisions

- `at` goes inside the signed, sealed payload; the signed `ts` stays the real posting time, so the clock-skew check
  is unchanged and nobody else can move `at`.
- Receivers accept `at` only after `created_at` and at most 30 days + 10 minutes later; anything else shows at once.
- Until `at`, someone else's scheduled message is kept out of the message list: not drawn, unread, notified,
  searched, in the inbox, pinned, acked or passed to plugins. The sender's edits and deletes still apply. At `at`
  one timer releases it with the same effects as a live message, placed by its time.
- Disappearing timers count from `at`; scheduling is refused if `at` plus the timer is over 30 days (the database
  won't take a later expiry).
- Refused: view-once servers (safe option) and new forum/media posts (their thread would show first). Polls, GIFs,
  voice messages and forwards always go out at once.
- Seen heads never sit on a scheduled message after it appears (row ids are out of order there).
- Edit time and Send now post again, then delete the old one, so a failure leaves two copies rather than none.
- The "scheduled" line sits above the composer, not as a chip inside it (a chip shrank the text area to 4 px at 800 px).

## Code map

- `app.js`: payload `at`, hiding and release timer, ⏰ menu (`.icon-btn.later-btn`, so the uipolish overflow menu
  can take it), `/later` parser, scheduled list.
- `mcp/hive-mcp.mjs`: `send_at`, hiding in read/search, release in `hive_wait_for_messages`.
- `tools/claude-channel.mjs`: hides scheduled messages when it reads through the MCP config.
- README, HANDOFF.

## Formats

- Message payload `{k:"msg", ..., at}`: deliver-at time in ms on the database clock.
- MCP: `hive_send` `send_at` (ISO time) → reply includes `scheduled_for`.

## Tests

- `node mcp/test.mjs --offline`: 256/256 (10 new). `node tools/claude-bot.test.mjs`: 168/168.
- Demo-tested (two demo people, receiver's tab unfocused): hidden everywhere until its second, then shown with
  notification and unread count; placed by its time after a later message, also after reload; Cancel, Edit time,
  Send now; scheduled plus disappearing; a thread message through preview-before-send; all four refusals keep the
  text; the sender's list survives a reload.
- **Not tested:** real Supabase, DMs and group DMs (same code path), forum-post threads, an older app running
  next to this one, a phone.

## Known limits and risks

- Older apps show scheduled messages at once.
- Only the newest 200 rows load first, so a message scheduled more than 200 messages back shows once "load older"
  reaches it.
- Hidden tabs fire timers late (Chrome throttles to about once a minute); the app re-checks when the tab returns.
- MCP `hive_wait_for_messages` only returns a due message if that MCP process saw its row arrive.
- claude-channel's fallback without the MCP config doesn't know `at` and shows the message at once.

## Follow-ups

- none named by the agent.

## Ivo must do

- Restart the Hive MCP server after this lands so `send_at` is available.

## Commits

- `9323728` Send later: scheduled messages that show at their time without the sender online
- Worktree: `wt-sendlater` in the session scratchpad (work PC), pushed: yes (with main), uncommitted files: none.
