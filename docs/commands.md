# Custom commands

A server's own `/commands` with a fixed answer, such as `/wifi` or `/rules`.

- **Make one**: Server settings → Commands → **New command…**: a name (1 to 16 letters and digits), an optional description and the answer (up to 2,000 characters; formatting, links and emoji work). Needs Manage server. Up to 50 per server.
- **Use one**: type `/` in any channel or thread of that server; the list shows them with "this server". Sending `/wifi` sends the answer as your own message, and `/wifi @bob` puts "@bob" on the line above it.
- Because the answer is an ordinary message from the person who typed it, a command can't do more than they could: `@everyone` in an answer still needs that permission, and slowmode, read-only channels and disappearing messages apply.

Hive's own commands can't be replaced. A custom command wins over a [plugin](plugins.md)'s or a [bot](bots.md)'s of the same name. They don't exist in DMs.

## How it works

`{k:"server-setting", key:"cmd", value:{c: name, t: answer, d: description}}` in the signed settings log, sealed like every setting; an empty `t` deletes the command. No database change. Every change is in the audit log. Bots can't make them. An app from before this sends `/wifi` as plain text. Code: `src/server/commands.js`.
