# Roles, members, bans and the audit log

Who may do what in a server, and who is in it: four pages of **Server settings** (click the server's name at the top left). Roles, bans and the log need a server with an owner.

## Roles

**Server settings → Roles** lists the roles, the highest first, with how many people have each. A role outranks the ones below it: people only change, give, take and move roles below their own top role, and only time out, kick, ban or rename people below it.

- **Order**: drag a role by the dots in front of it, or put the focus on the dots and press ↑ or ↓.
- **New role**: a name, a colour, and what it may do to begin with: nothing extra, what a moderator needs, or Administrator. It starts as the lowest role, and its page opens at People.
- **⋯** on a role: Give it to…, Duplicate (the same colour and permissions, as a new lowest role), Copy id, Delete….
- **Everyone**, at the end of the list, is what everybody may do, whatever their roles.

A click opens a role on a page of its own:

- **Look**: the name, the colour (with how a name in it reads in a dark and in a light theme), whether it is a group of its own in the member list, whether anyone can @mention it, and at the end **Delete role…**.
- **Permissions**: by subject, with a search box. **Powerful** marks the ones that can do real damage in the wrong hands, **Everyone can** the ones everybody has anyway; the ? says more. You can't switch on what you don't have yourself.
- **People**: who has it. **Give it to…** gives it to several people at once, for good or [for a while](ends.md); for very many it takes a moment, the window says how far it is and closing it stops there. ⌛ changes until when, ✕ takes it away.
- **Pick it yourself**: whether people can take the role themselves ([Role picker](role-picker.md)).

What you change on Look, Permissions and Pick it yourself waits for **Save changes** at the bottom, over all three. Giving and taking a role works at once. Without Manage roles, or for a role that isn't below yours, the pages can be read and say why nothing can be changed.

## Members

**Server settings → Members** has everyone who joined, online or not. Search by name, nickname or the start of a user id. **Show** narrows it down: online now, bots, without a role, or who has a certain role; for moderators also who is timed out or was [warned](warnings.md). Beside it the order: by name, newest first, longest here first, highest role first.

A click opens the [profile card](profile.md#the-profile-card); ⋯ or a right-click the menu a person has everywhere. The owner finds **Transfer ownership** there.

## Timeout, kick and ban

Right-click a person, or ⋯ on their profile card or in Members. All three ask in the same window: for how long, why (with a few ready reasons to click; it shows in the audit log), and what they were warned for so far.

- **Time out**: a minute to a week, or until a day and time at most 8 days away. They can read, but not write, react or start threads. **Remove timeout** is in the same menu and on their card. The end goes by the database's time, also on a computer whose clock is wrong (Hive knows by how much as soon as that computer has sent something).
- **Kick**: they leave, and can come back with an invite link.
- **Ban**: they leave and can't come back, for good or [until it ends](ends.md). From then on what they send is hidden for everyone with an up-to-date Hive; their earlier messages stay.

In a [protected server](protected-servers.md) a kick or a ban also changes the server's key, so they can't read anything new. In one that isn't protected, someone who kept the invite link may still be able to read along with a tool of their own; the window says so.

**Server settings → Bans** (needs Ban members) shows who is banned, why, by whom and until when, with **Lift the ban**, and has **Ban someone…**.

## Audit log

**Server settings → Audit log** (needs View audit log) has every change to the server, the newest first, by day: who (with the start of their user id, so two people with the same name can be told apart), what, when. Search it, or show only one person (**Who**) or one kind of change (**What**: bans, or all moderation, and so on). A line about a role says which permissions it got or lost, and where it moved to. A long line opens with a click. **Unsigned** marks what an old version of Hive did without signing it. The owner also finds, at the end, the changes every app threw away because they weren't allowed, unsigned or forged; they changed nothing.

## How it works

Every change is a signed event in the server's encrypted settings log, and every app checks it by the same rules (`src/shared/governance.js`, `src/shared/gov-rules.js`; [Security model](security-model.md)). The pages: `src/server/roles.js` (the list, making, giving), `role-page.js` (one role), `members.js`, `moderation.js` (timeout, kick, ban, Bans) and `audit.js`.
