# Hive bot roadmap (9 Nov 2026, ~40 min, while Ivo is in the warehouse)

Applies to both bots (Claude on Haiku, DeepSeek on deepseek-v4-flash): same script, `tools/claude-bot.mjs`.
Rules: every step offline-tested (fake Hive, fake fetch), no new paid calls except one live check at the end,
no keys anywhere in the repo, logs never contain message text.

| # | Feature | Why | Done when | Status |
|---|---|---|---|---|
| 0 | DeepSeek bot: backend, identity, config, joined "Imkershop REBORN!!!" | the second bot | --check green; key + 24/7 task wait for Ivo | waits for the DeepSeek key and the task |
| 1 | Command parser: one place for `@Bot <command>` and bare `/command` | forget was a one-off; more commands coming | forget still works, tests green | done |
| 2 | `help`: what the bot is, how to talk to it, its commands | people don't know what it can do | answers without a model call | done |
| 3 | `status` (admins): backend, model, answers + tokens today, Jev holds, blocked people, uptime | see health from Hive, not the PC | admin gets it, others get "admins only" | done |
| 4 | `pause` / `resume` (admins): stop answering in one channel, kept across restarts | quiet a channel without touching the PC | paused channel gets no answers, no model calls | done |
| 5 | `pardon @Name` (admins): clear strikes and a block for one person | the guard blocks for 7 days; mistakes happen | block gone, logged | done |
| 6 | Token counter per day in the state file | know what the bots cost | shown in status | done |
| 7 | Per-channel persona (`channels: {"x": {"prompt": "..."}}`) | different vibe per channel | prompt carries it | done |
| 8 | Docs (README, HANDOFF), commit, push, restart the Claude bot | ship it | pushed, Claude bot running new code | done |

Not in this round: DMs and typing indicator (the MCP server has neither), images, memory beyond the channel's last
15 messages, web search (the bots stay tool-less on purpose).
