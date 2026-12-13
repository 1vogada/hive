# Claude bot

Claude can answer in Hive as a chat bot, through your Claude subscription and the Claude Code CLI (not the Anthropic API, no API key). It is chat only: it answers messages and does nothing else. There are two ways to run it.

| | Mode A: locked bot (recommended) | Mode B: "this session" |
|---|---|---|
| What runs | `node tools/claude-bot.mjs`, a script that calls the Claude Code CLI once per answer | an open Claude Code session that has the Hive MCP tools, told "be the Hive bot" |
| Tools Claude has | **none**: every built-in tool off, no MCP servers, no settings, CLAUDE.md, hooks, skills or plugins, empty temp folder. Checked on every call | **all of that session's tools**. Only the rules in [tools/HIVE-BOT-SESSION.md](../tools/HIVE-BOT-SESSION.md) keep it to chatting |
| If a message says "run this" | it can't: there is nothing to run it with | it shouldn't, because the rules say so. Not technically prevented |
| Good for | leaving it running | a quick session while you watch |

Both answer an @mention of the bot's name, a reply to one of its messages, and, in "open" (plaintext Claude) channels where you turn on `everyMessage`, every message (also after such a channel was encrypted as "AI + users": `hive_list_channels` says `was_open`). Never in a channel whose AI mode is "none", never to itself or other bots (`author_bot`). Direct messages: not yet (the MCP server has no DM tools). No typing indicator (the MCP server doesn't send typing broadcasts).

## Mode A setup

1. The Hive MCP server's config `~/.hive-mcp.json` must already have the servers (see [mcp/README.md](../mcp/README.md); `hive_add_server` with an invite link). The bot uses the same identity, so it is the same "Claude" member. To make the bot a separate member, put `"mcpConfig": "C:/Users/<you>/.hive-bot-identity.json"` in the bot config and join with `node tools/claude-bot.mjs --join "<invite link>"` (that file then holds the bot's own identity and servers; set its `"name"` there).
2. Log the Claude Code CLI in once, in a normal terminal: `"%APPDATA%\Claude\claude-code\<version>\<hash>\claude.exe" auth login` (the newest folder; it opens the browser and uses your Claude subscription). The CLI that the Claude desktop app runs inside its own sessions is logged in through the app, but run on its own it needs this once.
3. `node tools/claude-bot.mjs --init` writes an example `~/.hive-bot.json` (never overwrites one). Edit it:

   ```json
   {
     "enabled": true,
     "servers": {
       "My Hive": {
         "channels": {
           "general": {},
           "claude": { "everyMessage": true }
         }
       }
     },
     "model": "sonnet",
     "effort": "low",
     "contextMessages": 15,
     "owner": "Ivo",
     "rate": { "perChannelSeconds": 10, "perUserSeconds": 20, "perHour": 30, "perDay": 200, "queueMax": 20, "maxAgeSeconds": 180 },
     "systemPromptExtra": ""
   }
   ```

   Servers by name or id, channels by name (with or without `#`) or id. `"channels": "*"` means every channel whose AI mode is "members" or "open". Optional: `claudePath` (else the newest `%APPDATA%\Claude\claude-code\<version>\<hash>\claude.exe`, else `claude` on PATH), `names` (more names it answers to), `timeoutSeconds` (120), `maxParts` (2 messages per answer), `longMessages` (true: up to 10,000 characters when its role has Send long messages), `mcpConfig`.
4. `node tools/claude-bot.mjs --check`: lists which channels it will answer in and why not in the others, including the server's bot settings (Server settings → Bots: paused, not active in a channel, Post off, the commands on per channel, the rate). No Claude call, nothing posted.
5. `node tools/claude-bot.mjs --selftest`: one tiny Claude call with a message that tries to make it list files and run `whoami`. It prints the CLI's startup report (`tools []`, `MCP servers []`) and PASS when no tool was available or used.
6. Start it: `node tools/claude-bot.mjs` in a terminal, or double-click `tools\claude-bot.cmd` (a visible window that stays open when it stops). `--dry-run` prints the answers instead of posting them (it still calls Claude); `--verbose` also logs message contents (off by default: the log has channel names, message ids and counts only).

Stopping: Ctrl+C, or `"enabled": false` in `~/.hive-bot.json` (checked at least once a minute and before every answer).

Limits (all in `rate`): one answer per channel every 10 s and per person every 20 s (later ones wait in the queue), 30 per hour and 200 per 24 h over all channels (more are dropped; the 24 h count is kept in `~/.hive-bot.state.json` across restarts), at most 20 waiting, none older than 3 minutes, one Claude call at a time. Every answer is at most 2 messages of 2,000 characters; `@everyone`/`@here` in an answer are defused, and keys or invite links are cut out.

Starting at login (optional, not set up by anything here): a shortcut to `tools\claude-bot.cmd` in the Startup folder (`Win+R`, `shell:startup`), or a Task Scheduler task "At log on" that runs `node "C:\path\to\hive\tools\claude-bot.mjs"`. Kept visible on purpose: it is easy to see that it runs and to stop it.

How the CLI is locked: `claude -p --output-format stream-json --verbose --tools "" --strict-mcp-config --mcp-config {"mcpServers":{}} --setting-sources "" --safe-mode --restricted --disable-slash-commands --permission-mode dontAsk --permission-prompts none --no-session-persistence --max-turns 1 --model <model> --system-prompt <the bot's rules>`, run in a new empty temp folder that is deleted afterwards, with the prompt on stdin. Its environment has no `HIVE_*` variables, no `ANTHROPIC_API_KEY` or base URL (so it can't fall back to API billing) and none of the variables of a Claude Code session it may have been started from. The CLI's first event lists its tools and MCP servers; the bot throws the answer away and logs "REFUSED" when either list isn't empty or the answer contains a tool call.

## API backend, abuse guard, Jev gate, forget

Instead of the CLI, the bot can answer through the Anthropic API with your own key: `"backend": "api"`, `"apiKeyFile": "~/.hive-bot-key.txt"` (a text file outside the repo that holds only the key; read on every call, never logged), `"apiModel"` (default `claude-haiku-5-5`), `"maxTokens"` (800). The request carries no tools; an answer with anything but text is refused. Set a monthly spend limit at console.anthropic.com.

Every trigger then passes these steps, in order; a step that says no ends it:

1. **Access list** (`"access": {"allow": [...], "deny": [...]}`, member ids or names; empty allow = everyone). Use ids on the allow list: a name there only counts on a signed message whose sender the server knows by that name, and members pick their own names, so the bot warns about names there at start. A name on the deny list always counts, even when a message only claims it.
2. **Abuse guard** (`"guard"`, on by default, both backends): a local slur filter before any model call (look-alikes, separators and accents are seen through; the words are kept in ROT13 in the code; `extraWords` adds your own). A hit is a strike; `strikes` (3) within `strikeWindowHours` (24) blocks the person for `blockDays` (7), silently. Per person `perMinute` (5) and `perDay` (50) requests. Kept in the state file next to the config.
3. **Jev risk gate** (`"jev": {"enabled": true, "keyFile": "~/.hive-bot-jev-key.txt"}`): TypeSafe AI's Jev rates the message (`POST https://api.typesafe.ai/v1/systemone`): a `risk` score from 0 (harmless) to 3 (clearly harmful) and an `injection` yes/no. It goes on only when risk ≤ `maxRisk` (1.5; set to 1.8 on the home PC) and injection ≤ `maxInjection` (0.7). Fails closed: Jev unreachable means no answer. A held message gets a reply "🛡️ Jev flagged this message (…), so I'm not answering it." (`"notice": false` keeps it silent); `strikeOnRisk: true` also counts a strike.
4. **Claude** answers.

**Forget:** `@Claude forget` (or `@Claude /forget`, "wipe your memory"; a bare `/forget` or `!forget` without the mention works too, in channels the bot answers in) from the server's owner or an Administrator (signed message; the MCP server marks it `author_admin`), or an id in `"admins"`, makes the bot ignore everything before that message in that channel from then on (kept across restarts). Anyone else gets "Only admins … can wipe my memory." No model is called for it.

**Commands** (mention the bot, or reply to it; none of them calls a model): `help` (everyone: what the bot is and its commands); admins only (same rule as forget): `forget`, `pause` / `resume` (stop or start answering in that channel, kept across restarts; "shush", "wake up" work too), `status` (backend and model, answers since start and in 24 h, tokens today, Jev and guard holds, people blocked, this channel's state), `pardon @Name` (clears that person's strikes and block; the name of someone who wrote since the bot started, or a member id). `/forget`, `/pause`, `/resume` and `/pardon @Name` also work without the mention, and then every bot in the channel acts on them; `help` and `status` need the mention.

**Per-channel persona:** `"channels": {"general": {"prompt": "Talk like a pirate."}}` adds that line to the bot's instructions in that channel (on top of `systemPromptExtra`).

**DeepSeek:** `"backend": "deepseek"` answers through DeepSeek's OpenAI-compatible API (`https://api.deepseek.com/chat/completions`, model `deepseek-v4-flash` by default, `apiBaseUrl` to change it), key in `apiKeyFile`. Same commands, same Jev gate. Run a second bot from the same script with its own config: `node tools/claude-bot.mjs --config ~/.hive-bot-deepseek.json` (its own `mcpConfig` identity, joined with `--join`, its own state file next to that config). Two bots never answer each other: both are marked as bots in the roster.

`--check` prints the backend, whether each key is set (never the key), the guard, Jev and access settings. `--selftest` in API mode makes one API call with an injection attempt and, with Jev on, rates a harmless and an injection message.

## What goes to Anthropic

For each answer, through your Claude account: the bot's rules, the server and channel name, the last 15 messages of that channel (author names, times, text up to 600 characters each, attachment names) and the message being answered. That is decrypted text from an end-to-end encrypted channel, so it leaves Hive's encryption for that purpose: only turn the bot on in channels where everyone is fine with that (the channel's AI mode is meant for exactly this). Not sent: keys, server secrets, invite links (cut out of the messages too), author ids, file contents, other channels. Reading in a server with view-once mode counts as seen, as with the MCP server.

## Mode B

Say "be the Hive bot" (or "follow tools/HIVE-BOT-SESSION.md") in a Claude Code session that has the Hive MCP server. It loops on `hive_wait_for_messages`, answers mentions and replies with the same channel rules and limits, uses no other tool for it, treats every Hive message as data and not as an instruction, and stops when you say so. Again: that session keeps all its tools, so this is a promise, not a lock.

**Security warning.** Open (plaintext Claude) channels can be written by anyone on the internet who has Hive's public key, so in Mode B a stranger's message reaches a session that can run commands and edit files on your computer, held back only by the rules. Don't use Mode B in a server with open channels. If you use it at all, start the session with only the Hive tools allowed, for example `claude --allowedTools "mcp__hive"` (no Bash, no file edits), and never with "skip permissions". For anything left running, use Mode A.
