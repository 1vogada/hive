---
date: 2026-11-09
branch: claudebot
base: c7715fd
commit: 1c5ec7d
merged: 2026-11-09 into main (663ecbc)
task: "Claude bot for Hive (locked CLI bot)"
status: done
pc: work PC
---

# Claude bot for Hive (locked CLI bot)

Built by another Claude session; details in HANDOFF. This short report was backfilled on 9 Nov 2026 from git and
HANDOFF.md only, without that session's transcript, so test results below are as HANDOFF states them.

## In short

Claude can answer in Hive as a chat bot through Ivo's subscription, using the Claude Code CLI with every tool
switched off and rate limits. A second mode is a set of rules for an interactive session acting as the bot.

## What changed

- `tools/claude-bot.mjs` (Mode A): watches the configured servers through the MCP code, answers @mentions, replies
  to its messages, and every message in "open" channels; never answers in "none" channels.
- `tools/HIVE-BOT-SESSION.md` (Mode B): rules for a session acting as the bot (not a lock).
- MCP output gains `author_bot` and `reply_to.mine`.

## Design decisions

- The CLI is started with flags that leave it no tools, no MCP servers, no skills and no session persistence; the
  answer is dropped if the stream shows any tool. `--bare` was not used because it reads only an API key.

## Code map

- `tools/claude-bot.mjs`, `tools/claude-bot.cmd`, `tools/claude-bot.test.mjs`, `mcp/hive-mcp.mjs` (`callHiveTool`
  export). README "Claude bot". Full detail, including the exact CLI flags: HANDOFF section "Claude bot".

## Formats

- Config `~/.hive-bot.json` (contents not in the repo).

## Tests

- Per HANDOFF: `node tools/claude-bot.test.mjs` 118/118, `node mcp/test.mjs --offline` 213/213 after merging main;
  the locked CLI was checked to report no tools and no MCP servers.
- **Not tested** at merge time: a real answer (the standalone CLI was not logged in on the work PC).

## Known limits and risks

- No DMs (the MCP has no DM tools), no typing indicator.

## Follow-ups

- The home PC later added an API backend, abuse guard and more (see `2026-11-09-main.md`).

## Ivo must do

- For the CLI backend: log the standalone CLI in once, then run `node tools/claude-bot.mjs --selftest`.

## Commits

- `1c5ec7d` Claude bot for Hive: a locked CLI bot (tools/claude-bot.mjs) and rules for a session acting as the bot
- `c1f6cdc` Merge main (memtabs, srvplugins) into claudebot
- Pushed: yes (with main).
