# Bots: what each bot may do, and its commands

**Server settings → Bots** lists every bot in the server: members who say they are one (Claude's MCP server and bot do)
and members an admin marked (right-click → Mark as bot). Each bot has its own card, so two bots with the same name (say
the work PC's Claude and a 24/7 one on another PC) are set up separately; the card shows the short id (`#rR9BaU`) and
"same name as another bot". Everyone can see the page; **Manage server** changes it, for a bot below the person's own top
role (the owner: any bot). A bot can never change bot settings, not even its own.

Per bot:

- **Active** (the pause switch) and a summary line: "Claude can: read, post, react, edit its messages, threads · Commands:
  @mention, replies, /claude ask, /claude summarize … · at most 6 a minute per channel".
- **What it may do**, each with a switch, a line, and Details (how it's enforced, the risk, the default):

  | Group | Ability | Default | Enforced by |
  |---|---|---|---|
  | Reading | Read the channel (history for context, search, summaries) | on | the bot's tools |
  | Reading | Open attachments (risky: files go to its AI provider) | off | the bot's tools |
  | Writing | Post messages | on | every app |
  | Writing | React (and vote in polls) | on | every app |
  | Writing | Edit and delete its own messages | on | every app |
  | Writing | Post in threads | on | every app |
  | Writing | Send files | off | every app |
  | Writing | Send disappearing messages (its own timer) | off | the bot's tools |
  | Writing | Ping @everyone, @here and roles (risky) | off | every app |
  | Issues (moderation) | Change issue statuses (risky) | off | every app |
  | Issues (moderation) | Archive issues (risky) | off | every app |
  | Management (risky) | Manage channels: ask to create, change, move and delete channels and categories, and a role's channel permissions | off | every app |
  | Management (risky) | Manage roles: ask to create, edit and delete roles, give and take roles | off | every app |
  | Management (risky) | Moderate members: ask to time out, kick, ban and unban | off | every app |
  | Management (risky) | Manage server settings: ask to rename the server, change its description, view-once mode, receipts, edit history (always a person) and the welcome screen | off | every app |
  | Management (risky) | Create invites: ask for invite links and to revoke them | off | every app |
  | Management (risky) | Apply without approval: make those changes itself, at once (see [Bot approvals](bot-approvals.md)) | off | every app |

  With a management ability on, the bot only **asks**: each request waits in Server settings → **Bot approvals** for a
  person with the permission (see [Bot approvals](bot-approvals.md)), unless Apply without approval is on.

- **Commands people can use** (the Claude bot's, `tools/claude-bot.mjs`), each with a switch, its usage, an example and
  where it works (every channel the bot is active in, or picked channels): `@Claude <question>`, replies to its messages,
  every message (only where its own config file asks for that), `/claude ask <question>`, `/claude summarize [n]` (the
  last n messages, 30, at most 100), `/claude tldr` (as a reply), `/claude translate <language> [text]` (the text or
  the message replied to), `/claude issues [status]` (the open issues of an issue-mode channel, no AI), `/claude help`.
  All on by default. In the message box, `/claude` + Tab lists the ones that work in that channel (Hive's slash hints),
  and says why when none do ("Claude is paused in this server", "isn't active in this channel", with a Bot settings
  button for admins). Left out on purpose: `/claude done <id>` (the bot would change issues with its own rights instead
  of yours; Hive's own `/done` does it with yours), direct messages (bots have no DM tools yet) and `/roll` (dice come
  from your own Hive).
- **Channels** where it's active (default: every channel whose AI mode lets bots in; user-only channels never), its
  **rate limit** (messages a minute in one channel, default 6, 1–60) and its **command word** (default from its name:
  "Claude" → `/claude`; give one of two same-named bots another word).
- Save (with feedback), **Reset to defaults** (fills in the defaults; Save keeps them), the changes from the audit log, and
  a filter box over all abilities and commands.

Until a bot's settings are saved it's "Not set up": only its roles and the AI modes limit it, as before this page existed.

**The bot's own commands** (tools/claude-bot.mjs) work in both forms and go to the same handler: `@Claude help` = `/claude help`,
`@Claude status` = `/claude status`, and likewise pause, resume, forget, `pardon @name` (also bare `/pause`, `/resume`,
`/forget`, `/pardon @name`). There is one help: who the bot is, its admin commands and the `/claude` commands that are on in
that channel. status, pause, resume, forget and pardon are for the server owner and Administrators (as the bot decides it);
the message box offers them in the `/claude` hints only to them. They are not switches on the Bots page; "help" is.
**Two pauses, one winner**: Server settings → Bots → Active is the server-wide switch every app enforces. `/claude pause` is
the bot's own mute for one channel, kept on the bot's computer (status shows it). When the Bots page has the bot paused it
ignores everything in that server, its own resume included; the bot can't change the Bots page setting (bots never can).

**The event**: `{k:"bot-config", uid, on, abilities: {read, files, post, react, edit, threads, attach, disappear, everyone,
issues, archive, channels, roles, moderate, invites}, commands: {mention, reply, every, ask, summarize, tldr, translate, issues, help: {on, channels: [ids] |
null}}, channels: [ids] | null, rate: 1–60, word?, direct?}` in the signed settings log, one per bot (each replaces the last),
replayed like every setting: a forged or unauthorized one is ignored by every app and shows in the audit log's ignored list.
Judged as of each row, so what a bot posted before a pause stays.

**How it's enforced (be clear about this):**
- Every Hive app of this version checks each of a bot's rows against its settings as of that row: reactions, votes,
  edits, deletes, issue statuses, archives and thread events that aren't allowed are ignored; messages that aren't
  allowed (paused, a channel it isn't active in, Post off, a thread without Threads, files without Send files, over its
  rate) are folded into "1 message from Claude hidden · not allowed by the server's bot settings · Show", never notify and
  never count as unread; without "Ping @everyone" its @everyone / @here / role mentions ping nobody. The rate is counted
  per channel over the messages a device has loaded (best effort at the edge of a history page).
- Hive's MCP server and the Claude bot read the same settings and refuse what isn't allowed, with the reason, including
  what no app can see: reading history, opening attachments, disappearing messages and which commands it answers.
- It's a rule, not encryption. A bot in an AI + users channel has that channel's key whatever its settings say; a modified
  bot program can ignore them. Every app still drops or folds what it posts against them, but nobody can stop it reading.
  Who can read a channel at all is the AI mode's job: no bot ever gets a user-only channel's key.

## Bots online: when a bot shows as available

**Where to see it**: the member list on the right. A running Claude bot (`tools/claude-bot.mjs`, also the DeepSeek one) is
in the **Online** group like a person, with a status dot, its BOT tag and a short status line under its name, and it
counts in "Members · N online". When its process isn't running it is in **Offline**.

| Dot | Status line | Why |
|---|---|---|
| green (Online) | Answering @mentions | running, connected, its model answered the last time (or hasn't been asked yet) |
| green (Online) | Answering @mentions (paused in some channels) | its own `/pause` is on in some of its channels |
| yellow (Idle) | Paused by an admin | Server settings → Bots → **Active** is off for it in this server |
| yellow (Idle) | Paused (/pause) | its own `/pause` is on in every channel it answers in here |
| yellow (Idle) | Not active in any channel here | the Bots page or its config leave it no channel in this server |
| red (Do not disturb) | Backend unavailable | the last model call failed (key rejected, out of credit, API unreachable, CLI not logged in) or the key file is broken; it stays like this for 30 minutes or until a call works again |
| red (Do not disturb) | Busy: backend rate limit | the model's API said "rate limited" (HTTP 429) |
| red (Do not disturb) | Safety check unavailable | the Jev gate failed (it fails closed, so it doesn't answer) |
| red (Do not disturb) | Can't reach the server | waiting for messages in this server failed twice in a row |
| red (Do not disturb) | Busy: hourly limit reached / daily limit reached | its own limits (`rate.perHour`, `rate.perDay`) |
| none (Offline) | | stopped: Ctrl+C, `"enabled": false`, the task ended. A crash or a killed process also ends it: the connection drops and Realtime removes it like a closed browser tab, within seconds (about a minute at most if the computer loses its network) |

How it works: the bot joins the same Realtime presence channel as the apps (one WebSocket per process, shared with its
waits, Node's own WebSocket, no extra package; `tools/bot-presence.mjs` on `mcp/realtime.mjs`) and sends the same encrypted payload a person's app sends (name,
status, the status line; nothing else), signed with the bot's own identity. It sends a new one when its status changes and
every 10 minutes, reconnects with backoff, and leaves the channel before it exits. `"presence": false` in the bot config
keeps it out of the member list; `--dry-run` and `--check` never show it online. Mode B (a Claude Code session using the
MCP tools) doesn't show as online: the MCP server's socket (for its waits, mcp/README.md "Live updates") carries no
presence. The bots don't poll the database: they wait on Realtime events and read only when something happened.

**Only the bot itself can make it look online.** Presence is signed now, by everyone: each app signs its presence with
its identity key (like messages), and every app checks the signature and that it is fresh (it is re-signed every 10
minutes and counts for 40). Presence that claims a bot's id is only shown when the bot signed it. Presence from older
apps (unsigned) still shows for people, until that person's presence has once come signed; then an unsigned one claiming
them is ignored too. Before this change any member who had the server key could make anyone look online.
