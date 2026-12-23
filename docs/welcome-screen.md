# Welcome screen and rules

What someone new sees first in a server: its pictures, what it is about, its rules, and roles to pick.

- **Set it up** (Manage server): Server settings → Welcome. **Show it to new people** turns it on and off at once. Under
  it are the rules (up to 2,000 characters; lists, bold and links work as in a message; **Start from an example** fills in
  five common ones), which are saved with **Save**. **Preview**, beside the page's title, opens the window as new people
  see it, with the rules as they are typed right now.
- **Who sees it**: everyone who joins while it is on, until they press **Agree and start**. It comes up by itself once per
  visit; **Later** closes it, and until they agree the message box stays closed, with a link to read the rules. People who
  were there before don't get it, nor do the owner and people with Manage server.
- **Roles to pick** on it are the ones of the [role picker](role-picker.md). The server's pictures and description come from
  Server settings → Overview.
- **What it can't do**: Hive's own apps keep to it, but someone with an old or a changed version can write without agreeing.
  That someone agreed is only remembered in their own browser; nobody else sees it.

For developers: the setting is `{k:"welcome", on, rules, roles}` in the signed settings log, the window and the page are
`src/server/welcome.js`.
