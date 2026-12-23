# Tasks

Give a checklist item or an issue to someone, with a day, and see everything that is yours in one list.

- **Give a checklist item**: point at the item and click the person icon (on a phone it is always there). Pick who (**Me** gives it to yourself) and, if it has one, the day: Today, Tomorrow, Next Monday or another day. **Save**. Either can be left out. The item then shows a small label with the name and the day; click it to change it, or press **Take it back** there and it is nobody's again. Anyone who may post in the channel can do this, as for ticking.
- **Give an issue** ([issue mode](issue-mode.md)): the issue's status menu (its pill, a board card's ⋯, or right-click → Issue status) → **Give to someone…**. The author and people with Manage messages may, and every member when the channel lets everyone change statuses. The person it is given to may set its status from then on.
- **My tasks**: the checklist button at the top right (on a phone in the ⋯ there), or `/tasks`. Every open task for you out of all your servers, groups and DMs, the soonest first; late ones have a red day. Tick one there, or click it to go to its message. The number on the button counts the ones due today or late.
- **When someone gives you one**, a message pops up in Hive, and a notification if you're in another window. Not while you're on Do not disturb, and no notification from a muted server. Hive has to be open.

## Limits

My tasks reads the messages this app has loaded. Opening it loads the newest page of every channel; **Look further back** loads older ones. Tasks in a thread are there once that thread was opened. A day has no time of day, so it is the same day in every time zone.

## How it works

A field on two events that were there before, signed and encrypted like them, so no database change: `{k:"check", ref, i: "<item key>", as: {u: "<uid>"|null, d: "YYYY-MM-DD"|null}}` and `{k:"issue", ref, as: {u, d}}`. The latest valid one per item wins, judged as of its row like a tick or a status. An older Hive ignores them. Rules: `cleanTask`, `clEvent`, `clState` in `src/shared/messages.js` and `issueOf` in `src/features/issues.js`; the rest is `src/features/tasks.js`. The MCP server shows them in `hive_read` and `hive_issues` as `assigned_to` and `due`.
