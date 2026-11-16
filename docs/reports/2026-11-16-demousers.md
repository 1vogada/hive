---
date: 2026-11-16
branch: demousers
base: 1c1f827
commit: 902fdb9
merged: no   # the main session sets "<yyyy-mm-dd> into main" when it merges
task: "Demo users for test servers"
status: done
pc: work PC
---

# Demo users for test servers

## In short

A command-line tool now puts five made-up colleagues into a test server and has them post a short, friendly
conversation about a beekeeping webshop's day in every channel, with replies and a few emoji reactions. They are
ordinary members (so they can post in user-only channels), but clearly labelled: every name ends in "(demo)" and every
profile says "Demo account for testing. Not a real person." It was tested offline only; nothing was posted anywhere real.

## What changed

- `tools/demo-users.mjs join`: Sanne (demo), Jeroen (demo), Fleur (demo), Daan (demo) and Noor (demo) each ask to join a
  protected server with one invite and wait (with progress) until a member's open Hive lets them in and shares the
  user-only channels' keys.
- `tools/demo-users.mjs post`: posts the conversation from `tools/demo-users.json` channel by channel, a few seconds
  apart, with replies and reactions. `--dry-run` shows the plan. A second run posts nothing twice.
- `tools/demo-users.mjs status`: who exists, which servers they are in, whether they were let in, which channel keys
  they have, how much was posted.
- `tools/demo-users.mjs leave`: they leave the server (and `--forget` deletes their identity files); it prints their
  names and says to kick them for a clean cut.
- The conversation: 17 channels (#welcome to #management) with 4 to 7 messages each, plus one optional welcome post in
  #announcements. Fake order numbers (DEMO-24790, 24793, 24799, 24816, 24821) and tickets (DEMO-97, 101, 103) only, the
  same ones already in #shop-alerts.
- README: a "Demo people for a test server" section.

## Where to find it

Nothing changes in the app. It is a command in the repo, run from a terminal in the repo folder:

1. In Hive: Server settings → Invites → make an invite for "Imkershop Test" with **at least 5 uses** (one per demo
   person) and a short expiry.
2. `node tools/demo-users.mjs join --invite "<invite link>"` (or set env `HIVE_DEMO_INVITE` and run
   `node tools/demo-users.mjs join`). **Keep Hive open** on one of your devices while it runs: your Hive lets them in on
   its own and then shares the user-only channels' keys with them, within seconds. It waits up to 5 minutes (`--wait`).
   If the server approves joins by hand, approve the five requests. If it times out, run `join` again without the
   invite: the requests are kept.
3. `node tools/demo-users.mjs status`: each person should say `"Imkershop Test": in, all N channel keys`.
4. `node tools/demo-users.mjs post --server "Imkershop Test" --dry-run`: the plan, with `[skip: …]` next to anything
   that can't be posted (a channel that doesn't exist under that name, no permission, a missing key). Posts nothing.
5. `node tools/demo-users.mjs post --server "Imkershop Test"`: about 85 messages and 30 reactions, 2 to 6 seconds apart
   (about 7 minutes; `--gap 1-3` is faster). Ctrl+C is safe: run it again to go on.
6. They show in the member list as normal members (no BOT tag) named "… (demo)"; clicking one shows the demo bio.
7. Afterwards: right-click each demo name → Kick (that changes the server key), then
   `node tools/demo-users.mjs leave --server "Imkershop Test" --forget` to delete their local identities.

Hidden or missing when: the demo people have not been let in yet (nobody had Hive open), the invite had fewer uses
than people, or a channel in the script has a different name in the server (the dry run shows "no channel #…").
#announcements stays empty unless the demo people may post there (normally only moderators may).

## Design decisions

- **People, not bots.** The MCP server's own join (`hive_add_server`) always posts a roster entry with `bot: true`, and
  in Hive a member that ever said so stays an AI member for good. So this tool does the join itself (the same protocol:
  open the invite, signed join request in the lobby, wait for the grant) and posts a person's roster entry
  `{k: "member", name, about, ek}` without a bot flag.
- **Reuse the MCP module for everything security-relevant, without editing it.** Deriving the server and replaying and
  checking the settings log (which keys count, permissions, kicks, bans, AI marks) come from `configuredServer` and
  other exports of `mcp/hive-mcp.mjs`. This tool only builds, seals and posts rows. `mcp/hive-mcp.mjs` is unchanged.
- **One module instance per person** (`import(".../hive-mcp.mjs?person=<id>")`), because the module caches server state
  per secret, not per identity. The module reads its config path from `HIVE_MCP_CONFIG` on each call, so the tool sets
  it per person and runs one person at a time.
- **User-only channel keys.** The module drops a user-only channel's key on every replay (it is an AI member). For the
  demo people the tool unwraps the key from the authorized `chan-keys` events itself and only uses it when it matches
  the version's commitment (kid) that the module's replay authorized. In a user-only channel it never falls back to the
  server key (AI members have that one); it waits or skips instead.
- **A person marked as an AI member** (bot-mark) is skipped with the reason, never posted as.
- **Write-only.** The tool never reads or prints anyone's messages; replies and reactions point at ids from its own
  state file.
- **State per server** in `<dir>/posted-<server id>.json`, saved after every post, so Ctrl+C or an error loses nothing
  and the next run goes on. Errors from the database stop the run with where and why; things known up front (missing
  channel, no permission, no key) are skipped and listed at the end.
- **The invite link** is never printed and never saved; each person's file keeps the invite id and lobby like the MCP
  server does, then the server secret. `--dir` inside the repo is refused (the files hold private keys).

## Code map

- `tools/demo-users.mjs`: `cmdJoin` (ask, poll the lobby, let-in, roster entry, wait for channel keys), `askToJoin`,
  `lookOnce`, `ensurePerson` (the person's roster entry, posted again only when name, bio or key changed),
  `cmdPost` (plan, dry run, posting, reactions, state), `postEvent` (sign, seal, `hive_post`, retry on a key change or
  the flood brake), `sealFor` (channel key, else the server's current key version), `chanKey` (unwrap and check a
  channel key), `chanWhy` / `accessWhy` (the app's rules from the module's replay), `cmdStatus`, `cmdLeave`,
  `scriptProblems` (checks the JSON).
- `tools/demo-users.json`: the people, the bio text and the conversation.
- `tools/demo-users.test.mjs`: offline tests.
- `README.md`: "Demo people for a test server", and the Files list.

## Formats

- Person file `<dir>/<id>.json` (default dir `~/.hive-demo-users`), the MCP config format plus `demo`:
  `{ "name": "Sanne (demo)", "demo": { "id": "sanne", "about": "Demo account for testing. Not a real person. Demo role: packing.", "note": "…", "roster": { "<server pid>": "<what was posted>" } }, "servers": ["<server secret>"], "pendingJoins": [{ "pid", "g", "inv", "n", "at" }], "identity": { "priv", "pub", "epriv", "epub" } }`.
  Not meant as an MCP config: the MCP server would mark that identity as a bot.
- State `<dir>/posted-<first 16 hex of the server id>.json`: `{ "v": 1, "posts": { "<channel>#<index>": { "id", "by", "at", "exp?" } }, "reacts": { "<channel>#<index>|<person>|<emoji>": true } }`.
- Rows posted: a roster entry `{k: "member" | "profile", name, about, ek, by, n}` (no `bot`); messages
  `{k: "msg", t, re?, es: "native", n}`; reactions `{k: "react", ref, e, on: true}`; `{k: "leave"}`. All signed like
  the app signs, sealed with the channel's own key (`c<v>:`) or the server key version (`e<n>:`), through `hive_post`.
- Script `tools/demo-users.json`: `{ about, people: [{id, name, job}], channels: [{channel, optional?, messages: [{by, text, reply_to?, react?: [{by, emoji}]}]}] }`.

## Tests

- `node tools/demo-users.test.mjs`: 41 / 41 passed. Against an in-process fake database (hive_post write gate, invites,
  lobbies, clock 25 minutes ahead) and a protected server built with app.js's own code (sliced out like mcp/test.mjs
  does), with "Ivo's open Hive" played by the test: join with nobody online (waits, keeps the request), join again
  (let in, roster entries checked: signed, "(demo)" names, the bio, no bot flag), user-only channel keys shared after
  the roster entries, status, dry run (nothing posted), posting (every row checked with the app's `verifyRow`, user-only
  channels sealed with the channel key, never the server key; replies, reactions), a second run posts nothing,
  `--again`, a database error mid-run (stops, the next run goes on), the server key changing mid-run (stale token,
  catches up, posts under the new version), a person marked as AI member (skipped), an unknown server, leave, `--dir`
  inside the repo refused, the invite link in no file and no output, the MCP's own config untouched. It also checks the
  real demo-users.json: every channel of the brief, 3 to 8 messages each, "(demo)" names, only DEMO-24xxx / DEMO-1xx
  numbers, no real names, emails, phone numbers or links.
- `node mcp/test.mjs --offline`: 376 / 376 passed (the module is unchanged).
- **Not tested:** anything against the real database or the real "Imkershop Test" server (on purpose: the main session
  runs it with Ivo); a real browser's Hive letting them in and sharing channel keys (played by the test with app.js's
  functions, but not the app's own `grantJoin` / `ckTick` code paths); channel names and permissions of the real server.

## Known limits and risks

- Only protected servers (every new Hive server is one). An old unprotected server is refused with that reason.
- It relies on a few internal fields of the module's server state (`srv.g`, `srv.ks.k`, `srv.metaOpen`, `srv.chOrder`,
  `srv.key`, `srv.wt0`). If the other branch working on `mcp/hive-mcp.mjs` renames them, `tools/demo-users.test.mjs`
  fails and shows where.
- The demo identities are ordinary members: while they are in, their files (on the PC that ran `join`) hold keys that
  can read the server, user-only channels included. The tool never reads, but the files are as private as the user
  folder. Kick them afterwards; `leave` alone doesn't change the key.
- If the script's channel names differ from the server's, those messages are skipped (the dry run shows it).
- Message ids for replies come from the state file: deleting it and running without `--again` posts everything again.
- The invite opens once per person, so it needs at least 5 uses.

## Follow-ups

- Run it on "Imkershop Test" with Ivo (steps above), check the result in the app, then kick the demo people.
- Maybe: give the demo people avatars or accent colours.

## Ivo must do

- Make an invite with at least 5 uses, keep Hive open during `join`, approve the joins if the server approves by hand.
- Afterwards: right-click each "(demo)" member → Kick, then run `leave --forget`.
- No SQL, no deploy.

## Commits

- `2bc0099` Demo users: scripted demo people (labelled (demo), not bots) for test servers
- `902fdb9` README: Demo people for a test server (tools/demo-users.mjs)
- Worktree: `wt-demousers` in the session's scratchpad (work PC), pushed: no, uncommitted files: none.
