# Jira and Confluence bot

`tools/jira-bot.mjs` posts what changes on an Atlassian Cloud site into Hive channels, like a Discord bot that reports
Jira updates. It is its own bot member (for example "Jira", with a BOT tag), shows online in the member list while it
runs, and follows Server settings → Bots like any bot (paused, the channels it is active in, Post messages, the rate).

**What it posts**, one short message per event, with the issue key, its title, what changed, who, and a link:

```
**SHOP-142** · Packing screen shows no box advice
Status: In progress → Done · by <name>
https://your-site.atlassian.net/browse/SHOP-142
```

- Jira and Jira Service Management (a JSM queue is a Jira project): new issue (`created`), status change (`status`),
  new comment (`comment`, with a 200-character snippet; JSM internal notes say "Internal comment"), assignee change
  (`assigned`). Each route picks the ones it wants.
- Confluence: new page or blog post (`created`) and page updates (`updated`, with the version and the edit message).
  Minor edits ("don't notify watchers") are skipped unless `"minorEdits": true`.
- A burst (more than `burst`, 5, events for one channel in one poll, say a bulk edit) becomes one grouped message
  ("**12 Jira updates**" and one line per change), at most 3 messages, the rest as "…and N more".
- Text from Atlassian can't ping anyone in Hive (`@everyone`, `@here` and `@names` are defused) and keys or invite links
  in it are cut out.
- `/jira SHOP-142` (optional, `"lookup": true`): in a channel the bot posts Jira updates into, it answers with that
  issue's summary, status, assignee and link, but only for issues that channel's routes cover. Read only: it can't
  create or change issues. It uses the "ask" and "help" commands of the Bots page (`/jira help`, `@Jira SHOP-142`).

**How it works:** Hive has no public address for webhooks, so the bot polls Atlassian (not the Hive database), every
`interval` seconds (60). Its Hive side follows Supabase Realtime events and asks the Hive database nothing while nothing
changes there. Jira: the
search API `POST /rest/api/3/search/jql` with `(<your JQL>) AND updated >= "-<n>m"`, the issues' changelogs (status,
assignee) and comments; JSM the same. Confluence: the CQL search `GET /wiki/rest/api/search` with
`space = "<KEY>" AND lastmodified >= now("-<n>m")`. Everything it calls is read-only, so a read-only account is enough
(it needs Browse projects on the projects and View on the spaces). Relative times are used because absolute JQL times
are read in the Atlassian user's own time zone.

**It remembers** (in `~/.hive-jira-bot.state.json`, next to the config) when it last looked and what it already posted,
so a restart never posts anything twice and never skips what happened while it was off. After a long stop it catches
up at most `catchUpHours` (3) and says so in one line ("⏳ The Jira bot was offline for 10 h; only changes from the last
3 h are posted here."). The first run starts from now: nothing older is posted (`--since 2h` looks back on purpose).

## Jira bot setup

1. **An API token.** Sign in to Atlassian as the account the bot should read with (ideally its own account that can only
   browse), open id.atlassian.com → Security → API tokens → Create API token (the classic kind, not "with scopes"),
   copy it.
2. **Its own Hive member.** `node tools/jira-bot.mjs --init` writes an example `~/.hive-jira-bot.json` (never overwrites
   one; placeholders only). Then join each server with the bot's own identity:
   `node tools/jira-bot.mjs --join "<invite link>"`. This makes `~/.hive-jira-identity.json` (the bot's own key, name
   "Jira") and asks to join; let it in from your Hive. Give it a role that may post in its channels.
3. **The config** (`~/.hive-jira-bot.json`, outside the repo; never commit it):

   ```json
   {
     "enabled": true,
     "site": "your-site.atlassian.net",
     "email": "you@example.com",
     "token": "PASTE-YOUR-ATLASSIAN-API-TOKEN-HERE",
     "interval": 60,
     "catchUpHours": 3,
     "mcpConfig": "~/.hive-jira-identity.json",
     "name": "Jira",
     "routes": [
       { "jql": "project = SHOP", "server": "My Hive", "channel": "shop-dev", "events": ["created", "status", "comment", "assigned"] },
       { "jql": "project = HELP AND issuetype = \"Service Request\"", "server": "My Hive", "channel": "support", "events": ["created", "comment"] },
       { "confluence": { "space": "WMS" }, "server": "My Hive", "channel": "announcements" }
     ]
   }
   ```

   Each route: `jql` (any JQL; its ORDER BY is ignored) or `confluence` (`{"space": "KEY"}` and/or `{"cql": "..."}`), a
   `server` (name or id) and a `channel` (name or id), and optionally `events` (default: all) and `label` (a name for
   the log). Several routes may post into one channel; an issue two of them match is posted once. Optional:
   `"tokenFile": "~/.hive-jira-token.txt"` instead of `token` (a file that holds only the token), `burst` (5),
   `maxParts` (3), `maxIssues` (100 per route and poll), `snippets` (true: comment snippets), `minorEdits` (false),
   `lookup` (false), `presence` (true), `rate` (`{"perMinute": 6, "perHour": 120}`; the server's own bot rate wins when
   it is lower). Changing a route's query, server or channel makes it a new route, which starts from now.
4. `node tools/jira-bot.mjs --check`: lists every route, whether its server and channel resolve and whether the
   server's bot settings let it post there. It calls nothing on Atlassian; `--check --atlassian` also tests the login
   and runs each route's query once (read only, nothing posted).
5. `node tools/jira-bot.mjs --dry-run --once --since 2h`: one real poll that prints what it would post (posts nothing,
   saves no state).
6. Start it: `node tools/jira-bot.mjs`, or double-click `tools\jira-bot.cmd` (a visible window that stays open when it
   stops). `--once` runs one poll and exits; `--verbose` also logs the message texts.

**Where it runs:** on a PC that is always on (the work PC, or a small always-on machine), in a visible terminal. It
only needs outgoing internet to your Atlassian site and to Hive's database. Starting at login (optional): a shortcut to
`tools\jira-bot.cmd` in the Startup folder (`Win+R`, `shell:startup`).

**Stopping:** Ctrl+C in its window, or `"enabled": false` in the config (checked at every poll). It leaves the member
list at once.

**When nothing shows up in a channel:**

| What you see | Why |
|---|---|
| nothing at all, bot offline in the member list | it isn't running, or it isn't a member of that server (`--join`) |
| member list: Idle, "Paused by an admin" | Server settings → Bots → Active is off for it; changes made while paused are not posted later |
| member list: Idle, "Not active in any channel here" | the Bots page leaves it no channel of its routes, the channel is user only (bots never get those keys), or the route's channel name is wrong (`--check` says which) |
| member list: Do not disturb, "Jira login failed" | Atlassian said 401/403, or the token is missing: wrong email or token, revoked token, or the account may not browse. It tries again after 15 min, then 30, then every hour, and picks up a fixed token from the config without a restart |
| member list: Do not disturb, "Busy: Atlassian rate limit" | Atlassian said 429; it waits as long as Atlassian asks (Retry-After), then goes on where it stopped |
| member list: Do not disturb, "Can't reach Atlassian" / "Can't reach the server" | the network, or Atlassian or Hive is down; nothing is lost (within `catchUpHours`), it posts when it can |
| member list: Do not disturb, "Busy: hourly limit reached" | more than `rate.perHour` messages in an hour; the rest of that hour's events are skipped (logged) |
| some are missing, the log says "not posted in …: Slowmode in #…" | the channel has a slowmode and the bot isn't exempt from it. It waits up to 5 minutes for its turn; a longer one lets the message go. Give it a role that is under "Roles that don't wait" there (Channel settings → Type & options), or one with Manage messages |
| first start: nothing | on purpose: it starts from now |
| one grouped message instead of many | a burst (more than `burst` events, or more than the server's bot rate a minute) |

The token is read from the config (or `tokenFile`) and sent only to the configured site; it is never logged and never
posted. `--check` says whether it is set, never what it is.
