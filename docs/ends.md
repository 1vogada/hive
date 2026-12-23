# Bans and roles with an end

A ban or a role that ends by itself.

- **Ban**: right-click a person → **Ban**, or Server settings → Bans → **Ban someone…**. Under **For how long**: for good, an hour, a day, 3 days, a week, 30 days, or **Pick a day and time**. Server settings → Bans shows when each one ends, and **Lift the ban** ends one early. The banned person is told until when. When it is over they can join again, with an invite link as always.
- **Role**: right-click a person → **Roles** → **Give a role for a while…**: pick the role and for how long. Or for several people at once: Server settings → Roles → a role → People → **Give it to…**. The role has a small hourglass on their profile card and in Server settings → Members (point at it for the date); the Roles menu and the role's People tab say until when, and the ⌛ there changes it. **For good** makes the role stay. Needs Manage roles, a role below your own, and no permissions you don't have, as for giving a role.

Both are in the audit log with their end.

## How it works

Fields on two signed events in the settings log, so no database change: `{k:"ban", uid, until: <ms>}` and `{k:"member-roles", uid, roles, ends: {"<role id>": <ms>, or 0 for no end}}`. Nobody has to be online when the time comes, and nothing is posted then: every app works it out from the times the database gave the events.

- A settings event is judged after everything that had run out by its own time is taken away (`endExpired`).
- A message is judged by its own time (`authPick`): what someone wrote during a ban stays hidden after it, and what they write after it shows.
- An open app also lets go of what ran out at that moment (`endSoon`), about two seconds late so that clocks which differ a little don't matter.
- An end stays on a role when someone changes the person's other roles, also from an older app that knows nothing about ends.

An app from before this ignores the end: it shows such a ban or role as one that stays, until it is reloaded. In a [protected server](protected-servers.md) a ban with an end changes the server key like any other ban, so what was written meanwhile can't be read afterwards either.

The rules are in `src/shared/governance.js` ("bans and roles that end by themselves"), shared with the MCP server; the window for a role in `src/server/ends.js`, the one for a ban in `src/server/moderation.js`.
