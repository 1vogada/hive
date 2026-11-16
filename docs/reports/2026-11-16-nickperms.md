---
date: 2026-11-16
branch: nickperms
base: 0a6de9f
commit: 74543ba
merged: no   # the main session sets "<yyyy-mm-dd> into main" when it merges
task: "Nickname permissions: reset, own-nickname toggle, same/higher role scopes"
status: done
pc: work PC
---

# Nickname permissions: reset, own-nickname toggle, same/higher role scopes

## In short

Admins and moderators with Manage nicknames can now change and reset (clear) the nicknames of members below them, and
each role has two new drop-downs that also let it rename members with the same top role or a higher role. A new
permission, Change nickname, decides who may set their own nickname. It is on for everyone by default, existing servers
included, and an admin can turn it off. Every Hive (and the MCP server) checks the same rules, so a forged or
out-of-reach rename is ignored everywhere.

## What changed

- **Reset nickname** / **Reset my nickname** next to Change nickname… in every member menu. It only shows while
  the member has a nickname. It clears it and shows a toast ("Erin's nickname was reset").
- **Change nickname** permission in the role editor (above Manage nicknames). It is on for @everyone, also on servers made
  before this change. Turn it off and members can no longer set or reset their own nickname. The menu item is then greyed
  out with the reason, and so is the Edit profile nickname field (with a line saying why).
- **Two drop-downs under Manage nicknames** in the role editor. They only show while the role has Manage nicknames or
  Administrator:
  - "Members with the same top role": Can't change (default) / Can change
  - "Members with a higher role": Can't change (default) / Can change
- A member you can't rename still shows "Change nickname…" greyed out (if you have Manage nicknames), with the reason
  on hover, for example "That member has the same top role as you. Your role needs …".
- The audit log says "reset X's nickname". Role updates now spell out nickname changes ("updated the role Mods: may
  change nicknames of members with the same top role").

## Where to find it

From a fresh page load, in a server you're in:

- **Change / reset someone's nickname**: right-click the member in the member list (right side) → **Change nickname…**
  or **Reset nickname**. The same two items are on their profile card (click their name → ⋯) and in Server settings →
  Members (the ⋯ at the end of a member's row). Hidden: when you don't have Manage nicknames (then the items aren't there at all).
  Greyed out: when their top role is the same as yours or higher and your role's drop-downs don't allow it, and always
  for the owner (unless you are the owner). Reset only appears while they have a nickname.
- **Your own**: right-click yourself in the member list (or your card's ⋯) → **Change my nickname…** /
  **Reset my nickname**. Or click your name bottom left → Edit profile → "Only in (server)" → Nickname. Greyed out when
  your roles don't have Change nickname.
- **The toggle**: server menu (server name, top left) → Server settings → **Roles** → pick a role (or @everyone) →
  Permissions → **Change nickname** tick box. To turn it off for everyone: @everyone → untick → Save changes. Only for
  people with Manage roles, and only on roles below their own top role (the owner: all roles).
- **The two drop-downs**: Server settings → Roles → pick a role → Permissions → tick **Manage nicknames**. The two
  drop-downs appear right under it, indented → choose → **Save changes** (sticky bar at the bottom). Hidden while
  Manage nicknames (or Administrator) is unticked on that role. "Can change" is greyed out in a drop-down when none of
  your own roles can do it (the owner can always set both).

Checked in demo tabs after a reload of the server settings, at desktop width and at 375 px.

## Design decisions

- **The owner's nickname is changed only by the owner**, even with "Members with a higher role: Can change". This is
  the safer reading, like Discord, where nobody can rename the owner.
- **Administrator does not widen the reach by itself.** An Administrator renames members below them, like Discord,
  where admins still can't touch higher roles. To reach the same or higher roles, their role needs the drop-downs.
  An Administrator role shows the drop-downs, and its scopes count.
- **Own nickname needs Change nickname, Manage nicknames alone doesn't give it** (Discord's split). The owner and
  Administrators always have it (they have every permission). A timeout or a ban takes it away like every other permission.
  Resetting your own also needs it, so a moderator's rename of you can't be undone by you while the toggle is off.
- **Old servers and older apps**: the bit is in @everyone's default. A role event without the new marker `pn: 1` (sent
  by an app from before this change) keeps the role's Change nickname bit and its two scopes as they were. This is the same
  trick as View channels' `pv: 1`, so an older app saving a role can neither turn these on nor off.
- **Scopes are dropped when a role loses Manage nicknames** (and Administrator), so they can't sit there silently and come
  back later.
- **Granting**: setting a drop-down to Can change, or giving someone a role that has it, needs one of your own roles to have
  that scope, and the role must be below your top role (the existing rules). Turning a scope off is always allowed.
- **Change nickname is self-assignable-safe**: a role carrying it can still be in the role picker (it only lets you
  rename yourself).
- **Reset only while there is a nickname**: an always-present "Reset" that does nothing would be noise.

## Code map

- `app.js`: `P.CHANGE_NICKNAME`, `P_ALL`, `P_DEFAULT`, `SELF_SAFE`, `PERM_INFO` (permissions block); `checkNick` →
  `nickWhy(g, actor, uid, at)` (the one rule), `nickScope`, `nickScopeWhy` (next to `chanOf`); `checkRoles` (role edit
  and member-roles refuse scopes you don't have); `normRole` (`pn` marker, scopes); `describeMeta` cases `nick` and `role`;
  `REFUSALS` (new reasons); `nickWhyMe`, `mayNick`, `nickFlow`, `nickReset`, `nickItems` (menu items), used by
  `memberActions`, `profileModItems`, `memberMenu`; `roleEditor` + `nickScopeEditor` (drop-downs), `saveRole` /
  `createRoleFlow` send `pn: 1`; `editProfileExtras` / `saveProfileExtras` (greyed field, no send when not allowed).
- `style.css`: `.perm-sub` (the indented drop-downs).
- `mcp/hive-mcp.mjs`: same `P`, `P_ALL`, `P_DEFAULT`, `SELF_SAFE`, `checkNick`, `nickWhy` (exported), `nickScope`,
  `nickScopeWhy`, `normRole`, `checkRoles`.
- `mcp/test.mjs`: section 1f; 1d's message mentions Change nickname.
- `README.md`: new section "Nicknames"; role picker's self-assignable list. `HANDOFF.md`: section under 3.

## Formats

- Nickname (unchanged shape, reset is new in the UI): `{k:"nick", uid: "<user id>", nick: "<text>" | "" | null}`.
  Empty or null resets it.
- Role (added fields): `{k:"role", rid: "<role id>", name, color, perms: <bits>, pv: 1, pn: 1, nickSame: true|false,
  nickHigher: true|false, hoist, mentionable}`. `perms` may now include bit 20 (Change nickname). Without `pn: 1`
  the role keeps bit 20 and both scopes from before.
- Replayed role state: `g.roles.get(rid)` has `nickSame` / `nickHigher` (false unless the role has Manage nicknames or
  Administrator).
- New refusal reasons: "missing Change nickname", "member has the same top role", "member is above them",
  "only the owner changes the owner's nickname", "can't grant nickname scopes they don't have". The old nickname reason
  "member isn't below them" is no longer produced for nicknames.

## Tests

- `node mcp/test.mjs --offline`: 325 / 325 (25 new in "1f. nicknames"). They cover own nickname with and without
  Change nickname (default on, an older app's save keeps it, turned off, given back by a role, Manage nicknames alone
  not enough, owner and Administrators), lower / same / higher with and without the scopes, the owner exempt, Administrator
  not widening, forged / unsigned / stale events, granting refused and allowed, own top role not editable, an older app's
  role save keeping the scopes, scopes dropped with Manage nicknames, timeout and ban, old events valid at their row, old
  roles' defaults, a server nobody owns. Also app.js's rules (sliced out) against the module on all 61 nick / role /
  member-roles entries (verdicts and normRole results), and nickWhy on every member pair.
- `node tools/claude-bot.test.mjs`: 252 / 252. `node plugins/tests/check-sandbox.mjs`: ok.
- Demo-tested in the desktop app's browser pane, five demo tabs on port 8801 (alice owner; bob and dave "Mods" with
  Manage nicknames + Manage roles; carol "Seniors", above Mods; erin no role):
  - Bob's menus: Erin "Change nickname…" enabled; Dave greyed (same role), Carol greyed (higher), Alice greyed (owner),
    each with its reason; Bob himself "Change my nickname…".
  - Bob renamed Erin in the dialog ("Erin the Bold" in the member list), then Reset nickname from the menu: name back,
    audit "Bob set Erin's nickname to …" / "Bob reset Erin's nickname".
  - Alice: role editor on Mods, the drop-downs under Manage nicknames; set "same top role: Can change", Save. Audit
    "updated the role Mods: may change nicknames of members with the same top role". The drop-downs hide and show
    with the Manage nicknames tick box. At 375 px no horizontal scroll.
  - Bob then renamed Dave (accepted). A rename of Carol was ignored ("member is above them"), and so was one of Alice
    ("only the owner …"). Bob's role editor on a new role below him: "higher" greyed. A hand-sent role event giving it was ignored
    ("can't grant nickname scopes they don't have").
  - Profile card ⋯ for Dave (who had a nickname): Change nickname… and Reset nickname.
  - Alice unticked Change nickname on @everyone and saved (audit "may no longer change their own nickname"). Erin: "Change my
    nickname…" greyed with the reason, and the Edit profile nickname field greyed with the line saying why.
- **Not tested:** the real database (by design), protected servers and group DMs (same replay code), touch long-press
  menus, a real older app on the same server, Firefox/Safari. In the browser pane a real right-click didn't open Hive's
  menu, so the menus were opened with a synthetic contextmenu event and clicked from there.

## Known limits and risks

- **Older Hive versions** still let anyone set their own nickname and only allow "below you" for others. On a server with
  old and new apps, the two can show different nicknames for one person until everyone updates.
- A timed-out member can no longer change their own nickname. Before this change they could, even while banned (the
  nickname check ran before the ban check). That is a deliberate tightening.
- Turning Change nickname off doesn't remove nicknames people already have. It only stops new changes. Moderators can
  reset them.

## Follow-ups

- Optional: a "Reset all nicknames" action for the owner, if Ivo wants one.

## Ivo must do

- Nothing (no SQL, no settings). After merge and deploy, everyone gets it on reload. Restarting the MCP server picks up the
  same rules there (it only uses them to judge settings events).

## Commits

- `74543ba` Nickname permissions: reset, Change nickname toggle, same/higher role scopes
- Worktree: `C:\Users\IvoPetkovImkershop\AppData\Local\Temp\claude\b5c4a843fdcc578e\11010564-918b-447c-840f-42683ea69b26\scratchpad\wt-nickperms`
  (work PC), pushed: no, uncommitted files: none.
