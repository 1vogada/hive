---
date: 2026-11-16
branch: mcpmanage
base: 1931766
commit: f776576
merged: 2026-11-16 into main (f92bfad)
task: "MCP server management with approvals"
status: done
pc: work PC
---

# MCP server management with approvals

## In short

Claude's MCP server can now manage a server: create and change channels and categories, roles and who has them, time
out, kick, ban and unban people, and make or revoke invites. It never does that by itself: every change is a request
that waits on a new **Bot approvals** page until someone with the right permission approves it (their own Hive then
makes the change, as them) or rejects it. For AI workflows a per-bot **Apply without approval** switch lets the bot do
those changes itself; it is off by default, asks before turning on, and kicks and bans in a protected server still wait
for a person.

## What changed

- **Server settings → Bot approvals** (new page): "Waiting for approval" with each request's bot, reason, time, expiry
  (7 days) and its steps in plain words, Approve / Reject; dangerous steps in red with a second question. Buttons are
  greyed with the reason ("You need Kick members to approve or reject this", "Bots can't approve or reject") when you
  lack the permission. "History" (View audit log): approved, rejected (with the note), withdrawn, expired, and
  "Applied directly" for bypass changes.
- **A red count** on the server name and on the Bot approvals entry, and **Bot approvals (N waiting)** in the server menu,
  for people who can approve something.
- **Server settings → Bots**: a new group **Management (risky)** per bot: Manage channels, Manage roles, Moderate members,
  Create invites (all off by default, Manage server to change), and **Apply without approval** (off by default, risky,
  confirm dialog with a warning, details on what always waits for a person). The summary line says "applies management
  changes WITHOUT approval" while it is on.
- **Audit log** in words: "Claude asked for approval: create channel #… (“reason”)", "Ivo approved Claude's request: …",
  "rejected …'s request: … (note)", "withdrew its request: …", "created channel #x · applied directly by the bot (Apply
  without approval)".
- **Stricter rule for bots**: every app of this version now ignores a bot's own settings events (channel, role,
  moderation, server settings, emoji, plugins, clearing channels…) unless Apply without approval allows them. Before, a bot
  with Manage channels could change channels directly. A bot's own roster entry, name, own nickname, key events and its
  requests still count.
- **15 new MCP tools** (29 in all): `hive_manage_info`, `hive_channel_create`, `hive_channel_edit`, `hive_channel_delete`,
  `hive_category`, `hive_channel_permissions`, `hive_role_create`, `hive_role_edit`, `hive_role_delete`,
  `hive_member_roles`, `hive_moderate`, `hive_invite_create`, `hive_invite_revoke`, `hive_proposals`,
  `hive_proposal_withdraw`. Their descriptions say plainly that the change waits for a person unless the bypass is on.
  `hive_wait_for_messages` returns early with `proposals_decided` when a person decides one of its requests. An approved
  invite's link is given to the bot that asked (in `hive_proposals`).

## Where to find it

From a fresh page load, in an owned (or protected) server, not a DM or group:

- **Bot approvals page**: click the server name at the top of the channel list → **Server settings** → **Bot approvals**
  (in the left list, between Bots and Welcome). Hidden when: the server has no owner, it's a DM or group, or you have none
  of View audit log, Manage server, Manage channels, Manage roles, Kick, Ban, Timeout members and no request is waiting.
  The History part needs View audit log (without it the page says so).
- **The count**: red number next to the server name (top of the channel list), on the Bot approvals entry in Server
  settings, and the server menu item **Bot approvals (N waiting)** (opens the page). Shown only while a request waits that
  you have the permission for; you never see a count for requests you can't approve (bots never see one).
- **Bot abilities and the bypass**: server name → Server settings → **Bots** → the bot's card → **Management (risky)**
  (below "Issues (moderation)"): four switches, then **Apply without approval**; press **Save** at the bottom. Everyone sees
  them; only Manage server (for a bot below your top role) can change them. The Bots tab itself only exists in owned
  servers (as before).
- Checked after a reload (demo): the count on the server name, the menu item, pending and history, the channel created by
  an approval and by the bypass, and the bypass being off again.

## Design decisions

- **Proposal = the app's own events.** A request carries `acts`: the exact settings events the app posts (same kinds,
  only their known fields). Two exceptions, because they can't be decided in advance: a timeout carries a duration
  (`dur`) counted from the approval, and an invite carries only `exp` / `max` / `ch` (the secret is made in the approver's
  app; the bot reads the link from the invite event afterwards, as every member can). Several steps per request (up to 6)
  so "create a channel visible to Development" is one request: channel + topic + @everyone can't see + Development can.
- **The decision is its own event** (`bot-proposal-done`), posted after the approver's app posted the steps (with their
  row ids). Approve / reject both need every permission the steps need; the real permission checks happen on the steps
  themselves, as the approver. The Approve button is also pre-checked with the app's own `authorize` on the current
  state, so it's greyed when a step would be refused (for example a member above you).
- **Proposal id = its row id**, like issue ids, instead of a random id in the event: unique, and nothing to validate.
- **Bypass lives in the bot settings event** (`direct: true` in `bot-config`): it is already Manage-server-only, logged,
  replayed as of each row, and an older app re-saving the bot settings simply turns it off.
- **Always a person, even with the bypass**: kicks and bans in protected servers (the key rotation needs the moderator
  token, which the MCP never keeps), AI mode changes of a channel (key work, and it changes who can read it), open
  channels, and the bot's own roles or channel permissions (no self-escalation).
- **Gate for every bot settings event** (not only the management kinds), because "without bypass apps ignore bot-authored
  governance entirely" was the brief; kinds a bot needs for itself are exempt (roster, own nickname, rekey, keys, channel
  keys, self roles, its requests). `bot-config` from a bot keeps its old refusal text.
- **Page as its own settings tab** instead of a tab inside Bots or Audit log: it has its own audience (approvers, who may
  not have Manage server or View audit log) and needs a count in the nav.
- **The MCP falls back to a proposal** when the bypass is on but it can't do the first step itself (no permission, kick in
  a protected server…) and says why in `note`, rather than failing.
- The MCP's dry run uses its own `authorize` on its current replay, so what it posts directly is what every app accepts.

## Code map

- `app.js`, block `// >>> bot approvals rules` (after the bot settings rules, same text in `mcp/hive-mcp.mjs`): `BOT_MGMT`
  (kind → ability), `BOT_SELF_GOV`, `PROP_*` limits and `PROP_FIELDS`, `propNeed`, `botDirectNo`, `botGovWhy` (the gate),
  `propActWhy`, `propWhy`, `propDoneWhy`, `propApply`, `propState`.
- `app.js` `authorize`: `botGovWhy` right after the moved-key check; `bot-proposal` / `bot-proposal-done` after
  `bot-config`. `govDefaults().props`, LOCKED_KINDS, `applyGov` case, `applyEntry` (audit suffix for bypass changes).
- `app.js` bot settings rules: `BOT_ABL` + `channels, roles, moderate, invites` (false); `botCfgWhy` checks `direct`;
  `botCfgNorm` keeps it. Bots page: `BOT_ABL_INFO` Management entries, `botDirectRow`, `botDefaults` / `botClone` /
  `botEvent` / `botSummary`.
- `app.js` section `// ---------- bot approvals: …` (before the `window.hiveBots` demo hook): `baStep` / `baSteps` /
  `baLine` (words), `baDesc` (audit), `baEvent`, `baDry` / `baDryAll`, `baApprove`, `baReject`, `baItem`, `srvApprovals`,
  `baBadge`, `baCount`, `baShow`, demo hook `window.hiveApprovals` (beBot, propose, withdraw, direct, list, count, dry,
  approve). `SRV_TABS` entry `approvals` with `badge`; `renderServerSettings` draws it; `renderSide` / `govChanged` call
  `baBadge`; `serverMenuAt` item; `createInvite(…, out)` hands back the invite event's row.
- `style.css`: `.ba-*` (badge, list, items, steps, greyed buttons), `.bot-direct`.
- `mcp/hive-mcp.mjs`: the same rules block and authorize/applyGov hooks; section `// ---------- server management, with
  a person's approval …` (before the tools): `permBits` / `permNames`, `mgmtServer` (owned server, ability, may write),
  `findRole` / `findMember` / `findCat`, `dryRun`, `actText`, `propOut`, `pageBase`, `inviteCreate` (port of
  createInvite), `directEv`, `manage` (bypass or proposal). The 15 tools at the end of `TOOLS`. Replay additions:
  categories (`srv.cats`, `srv.chCat`), invites keep `row, exp, max, i`, `g.ign` (why a row was ignored), roles keep
  colour/hoist/mentionable, `botConfigOut` reports management off when not set up and `apply_without_approval`.
  `hive_wait_for_messages`: `proposals_decided`. Export `approvalRules` for the tests.
- `mcp/test.mjs`: section 1h (rules, app vs module), and a block at the end of 2c (the tools end to end).
- Docs: README "Bot approvals" (new section), the Bots ability table, Features list, the bot-config event line;
  mcp/README "Tools" row and "Server management".

## Formats

- `{k:"bot-proposal", acts: [{k:"channel", id, name, cat?, ai?, ann?, type?, mode?}, {k:"topic", id, topic}, …], why?}`
  (1–6 acts, JSON ≤ 6000 chars, why ≤ 300; act fields limited to `PROP_FIELDS`; timeout `{k:"timeout", uid, dur, reason?}`;
  invite `{k:"invite", exp: 0 | 60–2592000, max: 0–1000, ch?}`).
- `{k:"bot-proposal-done", ref: <row id>, ok: true | false, note?: "…", rows?: [<row ids>], w?: 1}`.
- `bot-config` adds `abilities.channels / roles / moderate / invites` (default false) and `direct?: true`.
- MCP tool results: `{status: "pending", proposal_id, steps, needs, expires_at, note}` or `{status: "applied", steps,
  note, invites?: [{id, link}]}` or `{status: "partly applied", applied, not_applied, stopped_because}`.
- No SQL, no database change.

## Tests

- `node mcp/test.mjs --offline`: 376 passed, 0 failed (348 before; 28 new). 1h: the rules block and the bot settings
  block are the same text in both files; a scripted settings log through the module replay with 45 named verdicts
  (not set up, ability off, bad fields, invite secrets, human proposals, approvals without permission, by bots, twice,
  withdraw, reject with note, expire after 7 days, bypass off / on without role / on with role / paused / off again,
  AI mode, self-permissions, emoji, own nickname, 25-open limit), and app.js's sliced rules agree with the module on all
  68 bot and proposal entries. 2c (over stdio against the fake database): ability off refused; every tool's proposal
  decrypted and checked field by field (channel with category / AI mode / visibility, edit+move, delete, category,
  channel permissions, role create/edit, member roles, timeout as a duration, ban, invite without a secret); approvals
  from someone without permission and from another bot ignored; approval by the owner's events makes the channel;
  rejection with note ends `hive_wait_for_messages` with `proposals_decided`; withdraw; approved invite gives the link;
  a bot's own channel event without bypass ignored; bypass without the role falls back to a proposal; with the role the
  channel and topic are applied directly, a timeout too, a kick in the protected server still waits, an invite is made
  directly through `hive_invite_create`; bypass off again: proposal again, earlier change stays.
- `node tools/claude-bot.test.mjs`: 252 passed. `node tools/jira-bot.test.mjs`: 104 passed.
  `node plugins/tests/check-sandbox.mjs`: ok (sandbox runtime not touched).
- Demo-tested in the in-app browser (`node tools/serve-dev.mjs 8831`, tabs `?demo=alice` owner, `?demo=claude` marked
  itself as a bot via the demo hook, `?demo=bob`): proposal refused before the bot settings were saved; Management
  switches on + Save; three requests (channel in Dev visible to Development with a topic, a role, an invite) shown with
  their steps; count 3 on the server name and the menu item after a reload; approved the channel (it appeared in Dev,
  private, AI + users; its channel key made by Alice's app) and the invite, rejected the role with a note; audit log
  lines; Bob (Auditors: View audit log + Timeout) saw the requests greyed with "You need Manage channels / Kick members…",
  no count; with the bypass off the bot's direct channel event was ignored; bypass on (confirm dialog) → direct channel
  applied and listed as "Applied directly", direct kick / role / AI mode refused with the reasons; approved a kick of Bob
  (confirm dialog) → Bob out and the server key changed; bot withdrew a request; bypass off → direct ignored again; reload
  after each step; the page at 375 px; greyed button style checked from the bot's own tab.
- **Not tested:** the real Supabase database and a real MCP session against a real server (by design); the MCP's direct
  invite revoke (the test fake has no `hive_invite_revoke`); approving an invite revoke in the app; Firefox / Safari;
  dark theme by eye; keyboard-only use of the page; an older Hive app next to this one.

## Known limits and risks

- Older Hive apps don't know the gate: they still accept a bot's own channel / role / moderation events. Hive's MCP
  server only posts them with the bypass on, so only a modified bot can use that gap until everyone updates.
- A dishonest bot with a channel's key could still read the AI + users channels it may read (unchanged); the gate is
  about what it may change.
- Any member with Create invite (on for @everyone by default) can approve an invite request.
- Partly applied approvals (a later step refused) are recorded as approved with a note saying which step failed.
- Expiry counts by the database clock; the countdown shown uses this device's clock correction.
- The console of the demo shows "An unknown error occurred when fetching the script" (seen on page loads in the demo;
  looks like the service worker on localhost, not from this change; not investigated).

## Follow-ups

- MCP: a fake `hive_invite_revoke` in `mcp/test.mjs` and a test for the direct revoke path.
- Maybe a notification (or a line in the channel) when a bot asks, for approvers who don't open the menu.
- Maybe let the approver edit a request (e.g. the channel name) before approving.

## Ivo must do

- Restart the Hive MCP server after this is merged (new tools), and the Claude / DeepSeek / Jira bot processes if you want
  them on the new rules file (they keep working without a restart; only the MCP tools list changes).
- To try it: Server settings → Bots → Claude → Management (risky) → turn on what it may ask for → Save. Leave Apply
  without approval off unless an AI workflow needs it.
- No SQL, nothing to deploy beyond the usual merge.

## Commits

- `2c4189f` Bot approvals: MCP management tools propose, a person approves (rules, page, Bots page abilities, bypass, tests)
- `f776576` Bot approvals: greyed buttons, no stray text in the page; README and mcp/README
- Worktree: `wt-mcpmanage` in the session scratchpad (work PC), pushed: no, uncommitted files: none (before this report).
