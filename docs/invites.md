# Invites that give a role

An invite link of a [protected server](protected-servers.md) can give a role to everyone who joins with it, and can carry a name so you know which link is which.

- **Where**: the **Invite** button at the top of a channel (without its word in a narrow window, on a phone in the ⋯ there; or the server menu → Invite people…), then **Channel, role and name** in that window: **Opens** (the channel they see first), **Gives the role** and **Name**. Server settings → Invites lists the links with their name and role, and the audit log says both.
- **To a private channel** ("Invite to this channel…" in its menu): the window says that whoever joins won't see it yet, and which role can open it; **Give it** puts that role on the link.
- **Who**: "Gives the role" shows for people with Manage roles (or the owner), with the roles below their own. Every member can see a link's name, people who open the link can't.
- **Which roles**: only roles without moderation or management permissions, the same rule as for [roles people pick themselves](role-picker.md). Every member's app can read the open links and let people in, so such a role must be safe for anyone in the server to have, also for the private channels it opens.
- Someone who is already in the server gets nothing from opening the link. Someone who left and joins again with it does.

## When a link ends

At its time, when enough people joined with it, or when somebody revokes it (Server settings → Invites). And with **a ban**: that ends every link of the server at once, because every member can read the links in the settings log, and whoever is banned could come straight back with one as someone new. Hive says how many were still open; make a new one when you need it.

Whoever has asked to join and hears nothing for over a week is told that the link may have ended by now. They can open a new one without cancelling the first.

## How it works

Two optional fields on the signed `invite` event in the settings log, so no database change: `role` (a role id) and `label` (at most 40 characters). When a member's app lets someone in, it posts the usual `keys` event with `admit: {u, inv}`; every app then gives `u` the invite's role while it reads that event (`invRoleGive` in `src/shared/gov-rules.js`, shared with the MCP server). It checks again at that moment: the invite is open and not used up (a request made in time may be answered up to 7 days after it expires), the role still exists and is still harmless, and the person isn't banned. The role stays when the link has ended, so the event's row never has an end of its own (`expires_at`): the database would delete the row then, and the role would be gone from everyone's Hive.

An app from before this ignores the fields: it doesn't show the role on people who got it this way until it is reloaded.

A ban in a protected server says in its own event that the links are over (`{k: "ban", uid, inv: true}`; `invitesEnd` in `src/shared/gov-rules.js`, for the app and the MCP server). So for every Hive they are, from that event on, whoever banned, and whatever became of the rest: Hive closed right after it, no internet, a link that the log says is used up, one whose secret in the log isn't the real one. The database hears of the open ones next, before the server's key changes (`shutOut` in `src/protected/invites.js`), so that whoever opens such a link is told. An older Hive that bans writes a line for every link instead, as before.
