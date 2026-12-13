# Demo people for a test server

`tools/demo-users.mjs` fills a test server with a few made-up colleagues (Sanne (demo), Jeroen (demo), Fleur (demo),
Daan (demo), Noor (demo)) who post a short, friendly conversation about a beekeeping webshop's day, so a demo looks
alive. The conversation is in `tools/demo-users.json` (fake order numbers DEMO-24xxx and tickets DEMO-1xx only).

They are **people, not bots**: most channels of a protected server are user only, and the app only gives those keys
to people. They are labelled instead: every name ends in "(demo)" and every profile says "Demo account for testing. Not
a real person." Each has its own identity in `~/.hive-demo-users/<id>.json` (outside the repo; `--dir` to change it,
never inside the repo). The tool only posts its script: it never reads or prints anyone's messages.

```bash
node tools/demo-users.mjs join --invite "<invite link>"   # or env HIVE_DEMO_INVITE; keep Hive open: it lets them in
node tools/demo-users.mjs status                          # who is in, which channel keys they have
node tools/demo-users.mjs post --server "Imkershop Test" --dry-run   # the plan, posts nothing
node tools/demo-users.mjs post --server "Imkershop Test"  # posts channel by channel, 2-6 s apart (--gap 1-3)
node tools/demo-users.mjs leave --server "Imkershop Test" # afterwards (kick them first, see below)
```

- **Joining**: make an invite with at least 5 uses (Server settings → Invites). Every person asks to join with it and
  waits up to 5 minutes (`--wait`); a member's open Hive lets them in and then shares the user-only channels' keys with
  them, within seconds. `join` without `--invite` keeps waiting for requests from before. The invite link is never
  printed or saved; each person's file keeps what the join needs, the way the MCP server does.
- **Posting** remembers what it posted (`posted-<server>.json` in the same folder): a second run posts nothing new and
  goes on where a stopped run stopped; `--again` posts the whole script once more. `--channel general` posts one
  channel. Messages a person may not post (no Send, an announcement channel, a missing channel or key) are skipped and
  listed at the end; a database error stops the run with where and why.
- **Removing them**: right-click each name → Kick (the server key changes, so they can't read anything new), then
  `leave --server "…" --forget` deletes their identity files. `leave` on its own posts a "left" for each, like Leave
  server in the app, but leaving doesn't change the key.
- Tests: `node tools/demo-users.test.mjs` (offline: a fake database, the app's own code lets them in).
