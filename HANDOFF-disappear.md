# Branch `disappear`: disappearing messages

Built on `main` = `5e7715c`. Not merged, not deployed, nothing pushed.

## Before merging / deploying

1. Run `setup-disappearing.sql` in the Supabase SQL editor (safe to run again). Without it the
   app still works: disappearing messages are hidden on time but stay in the table, and admins get a
   one-time note. The SQL only adds things (a column, a trigger, an index, two functions).
2. Deploy as usual (`node tools/deploy.mjs`).
3. Restart the Hive MCP server on the work PC so it picks up the new `mcp/hive-mcp.mjs`.

## What it is

- Channel timer: `{k:"channel-settings", id, ttl}` (seconds: 0, 300, 3600, 28800, 86400, 604800;
  demo also 10). Manage channels in owned servers; in servers nobody owns any signed ttl-only event.
  Its changes are lines in the channel log (`g.ttlLog`, rebuilt with the settings log).
- Per message: the composers' ⏱ button (`DIS.next`, one message) and `/disappear <time> <text>`.
- Payload: `exp` (epoch ms, database clock) in the signed, sealed event. Events about a message
  (edit, del, react, pin, vote, thread, thread-name, thread-state) carry the target's exp (`outExp`).
  Replies to a disappearing message carry `rex`. Receivers: `rowExp` (also created_at + the channel's
  ttl as of the row, for old clients), `expGoneOnArrival`, and one timer (`expTrack`/`expPurge`/
  `expAfter`) that removes messages, pins, threads, saved entries (`x` on the entry), inbox and
  search hits, compose state, and redraws.
- Database: `expires_at` on every row with an exp (`withExpiry` falls back to a plain insert when the
  column is missing; `hive_post2` for protected servers), `hive_sweep()` on start and every 10 min
  (once per browser, `hive-sweep-at`).
- Demo: `demoInsert` keeps `expires_at`, `demoSweep`, `hive_post2`; `localStorage["hive-demo-nodis"]="1"`
  emulates the missing SQL. Test handle: `window.hiveDis`.

## Loose ends / ideas

- Unread counts don't go down when an unread message disappears; OS notifications already shown stay.
- `tools/claude-channel.mjs read/watch` doesn't know `exp` yet (the MCP does).
- Storage files of disappearing messages stay in the bucket (documented).
- On a phone the channel name in the header was already squeezed to almost nothing; the ⏱ takes a
  little more of that space.
