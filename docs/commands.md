# Custom commands

A server's own `/commands` with a fixed answer, such as `/wifi` or `/rules`.

- **Make one**: Server settings → Commands → **New command**: its name (1 to 16 letters and digits, a letter first), what it is for (optional: it stands beside the name in the list when someone types `/`) and the answer (up to 2,000 characters; formatting, links and emoji work, and `:names:` become emoji as in the message box, also those of this server's own: they stand in the box by their names, and the emoji button offers them). The window shows the message as it will look while you type. Needs Manage server. Up to 50 per server.
- **Change or delete one**: click it in the list, or its ⋯ menu (Edit…, Copy the answer, Delete…). Messages already sent with it stay. Whoever may see the audit log also sees who made each one, and from ten commands on the list has a search. Without Manage server a click shows the whole answer.
- **Use one**: type `/` in any channel or thread of that server: they come first in [the list](emoji-and-gifs.md), under the server's name. Sending `/wifi` sends the answer as your own message, and `/wifi @bob` puts "@bob" on the line above it.
- Because the answer is an ordinary message from the person who typed it, a command can't do more than they could: `@everyone` in an answer still needs that permission, and slowmode, read-only channels and disappearing messages apply.

Hive's own commands can't be replaced. A custom command wins over a [plugin](plugins.md)'s or a [bot](bots.md)'s of the same name. They don't exist in DMs.

## How it works

`{k:"server-setting", key:"cmd", value:{c: name, t: answer, d: description}}` in the signed settings log, sealed like every setting; an empty `t` deletes the command. No database change. Every change is in the audit log. Bots can't make them. An app from before this sends `/wifi` as plain text. Code: `src/server/commands.js` (the page is a list like Emoji, Sounds and Badges: `src/server/own-list.js`).
