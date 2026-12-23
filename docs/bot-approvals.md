# Bot approvals: bots change the server only with a person's OK

Hive's MCP server can manage a server (channels and all their settings, categories, roles, member roles, the order, the
role picker, nicknames, server settings, timeouts, kicks, bans, invites, and whole layouts copied from another server),
but it never changes anything by itself: it **asks**, and a person approves. And it never gets more rights out of it.

**Where to find it**: click the server's name at the top of the channel list → **Server settings** → **Bot approvals**
(at the end of the list, under "Bots & plugins"). When requests wait that you may approve, the server's name shows a red
count, and its menu has **Bot approvals** with that number, which opens the page. The page is there for owned
servers (not DMs or groups) when you have View audit log, or Manage server, Manage channels, Manage roles, Manage
nicknames, Kick, Ban or Timeout members, or when requests are waiting; otherwise it is left out of the settings list.

- **Waiting for approval**: a card per request, the ones you can decide first. It shows the bot, when it asked, when the
  request expires (after 7 days), its reason in quotes, and the steps in plain words ("Create channel #jira-updates in
  category Dev · AI + users (bots can read it)", "In #jira-updates, @everyone: deny View channel", "Kick Bob (reason: spam)
  · the server key changes"). A channel, category or role that is there already is called by its own name, whatever the
  request calls it, and the rules or a server description it would set stand there in full. Under a step that replaces
  something stands what is there now ("Now: slowmode off"), and under a channel's new name that there is one with that name
  already, or one that looks the same. "Careful" marks the dangerous ones: delete, kick, ban, a role
  with admin rights (making one, or giving it to someone), changing who can read a channel.
  - **Approve** does it as you: your app posts each step itself, signed by you, so the normal permission checks apply to
    you, and protected-server work (a new server key after a kick or ban, a new channel key after an AI mode change)
    happens in your app. With a careful step in it, it shows the steps and asks once more. If something is left to do
    after it (the server key didn't change, say), a note says so until you press **Got it**. For a moment after the list
    has changed Approve does nothing, so a click can't land on another request than the one you read. If someone else
    decides before you press it, nothing is done and you read who did ("Alice turned it down a moment ago"); if they do
    while your app is at it, it stops before the next step, and a note says which steps were done by then. If your
    connection goes before the decision is saved, the request stays: pressing Approve again goes on from there, and no
    step is done twice (as long as Hive stays open).
  - **Reject…** asks for a note, which the bot sees. You can leave it empty.
  - Without the permission every step needs (Manage channels, Manage roles, Kick / Ban / Timeout members, Manage
    nicknames, Manage server, Create invite) the card says which one is missing instead of the buttons. When a step would
    be refused for you right now (say, a member above you), it says "Approving would fail now" and why. A request that
    would give the bot itself more rights (checked again at that moment) can't be approved at all: "This can't be
    approved … A bot never gets more rights through an approval." Nor can one with something in it that Hive can't show.
    All of them can still be rejected.
- **History** (needs View audit log), a heading per day, newest first: approved (by whom), rejected (with the note),
  withdrawn by the bot, expired, and "Applied directly" for what a bot did without approval. A click on a request opens
  all its steps, in the words of when it was asked, and what became of it. The audit log has the same in words ("Claude asked for approval: …", "Ivo approved
  Claude's request: …", "created channel #x · applied directly by the bot").
- **What a bot may ask for**: **Server settings → Bots** → the bot → **Management (risky)**: Manage channels, Manage
  roles, Moderate members (also others' nicknames), Manage server settings, Create invites. All off by default. Manage
  server changes them, for a bot below your top role. With an ability off the MCP refuses the tool with the reason, and
  every app ignores such a request.
- **Apply without approval** (on the same page, under "When it wants to change something"; choosing it asks first with a
  warning): the bot makes the changes it may ask for itself, at once, with its own roles' permissions. Every app checks, as
  of each change, that the bot was active, the ability was on, the bypass was on and its roles allowed it; turning it off
  stops the next change, what was done stays. Even with it on these always wait for a person: kicks and bans in a protected
  server (the server key has to change, which only a person's app does), changing a channel's AI mode, open (not encrypted)
  channels, edit history, and the bot's own roles or permissions. The list of bots marks such a bot with "Applies without
  approval", and Bot approvals has a note at the top while one is on.
- **A bot never raises its own rights**, not directly and not through a person's approval: every app ignores a bot's
  request or direct change that would give it a role, more permissions for @everyone or a role it has, a channel override
  that lets it do more, a lower minimum role or an opened announcement channel that lets it in, a higher rank among the
  roles, its own timeout or ban lifted, or roles / member overrides that give another bot more; a bot doesn't take
  self-assignable roles either. Approve checks again on the state at that moment. Turning AI on in a user-only channel is
  only ever done by a person (Channel settings → AI).
- **User-only channels**: a bot with Manage channels may set who sees them, slowmode, the timer, issue mode and
  notifications (it is judged as if the channel weren't user only); it still never gets their key or reads them.
- **Without the bypass every app of this version ignores a bot's own settings events** (anything but its roster entry,
  name, own nickname, keys and its requests), even when its roles would allow them. Before this, a bot with Manage
  channels could change channels directly.

**MCP tools** (see [mcp/README.md](../mcp/README.md) "Server management" and "Layouts"): `hive_manage_info` (roles, categories, members, invites), `hive_channel_create`, `hive_channel_edit` (rename, topic, slowmode, move), `hive_channel_settings` (issue mode, AI mode, notifications, timer, slowmode, type, AI helper, minimum role, private to roles), `hive_channel_delete`, `hive_category`, `hive_channel_permissions` (a role's override), `hive_order` (channels, categories, roles), `hive_role_create`, `hive_role_edit`, `hive_role_delete`, `hive_member_roles`, `hive_role_picker`, `hive_moderate` (timeout, kick, ban, unban), `hive_nickname`, `hive_server_settings`, `hive_invite_create`, `hive_invite_revoke`, `hive_layout_export` / `hive_layout_apply` (copy a server's structure, with a dry run), and `hive_proposals` / `hive_proposal_withdraw` to follow up. With Apply without approval, what the bot may do goes in at once and the rest waits as one proposal. Each returns `pending` with a proposal id (or `applied` with Apply without approval); `hive_wait_for_messages` also wakes up when a person decides.

**The events** (signed settings events, replayed in row order like every setting):

- `{k:"bot-proposal", acts: [1–30 events], why?}` from a bot. `acts` are the very events the app posts (`channel`,
  `rename-channel`, `topic`, `delete-channel`, `order`, `channel-category`, `channel-mode`, `channel-settings`,
  `channel-perms`, `category`, `rename-category`, `delete-category`, `category-order`, `role`, `role-delete`, `role-order`,
  `member-roles`, `role-pick`, `timeout`, `kick`, `ban`, `unban`, `nick`, `invite`, `invite-revoke`, `rename-server`,
  `server-profile` (description), `server-setting` (view-once, receipts, edit history), `welcome`) with only their known fields, except a
  timeout carries `dur` (ms, counted from the approval) and an invite `{exp: seconds, max: uses, ch?}` (the approver's
  app makes the secret; the bot reads the link from the server's invite list afterwards). At most 25 open per bot.
- `{k:"bot-proposal-done", ref: the request's row id, ok, note?, rows?, w?}`: ok true / false from a person with every
  permission the steps need (never a bot), after their app posted the steps (`rows`: their row ids); `w: 1` = withdrawn
  by the bot that asked. Refused once decided or after 7 days.
- `bot-config` gains the abilities `channels`, `roles`, `moderate`, `invites`, `server` and `direct: true` (Apply without approval).
  An older app saving bot settings leaves them out, which turns them off.
- The rules are one copy, `src/shared/bots.js`, that the app and the MCP server both run;
  `node mcp/test.mjs` runs them against the MCP server's replay of a scripted log.

Limits: an older Hive app doesn't know any of this. It shows no Bot approvals page, and it still accepts a bot's own
channel or role events (only a modified bot sends those without the bypass: Hive's MCP server doesn't). Keep everyone on
the current version.
