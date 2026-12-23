# Panic button

For when a server is raided or spammed. The owner and everyone with **Manage server** can press it: right-click the server → Panic button, or Server settings → Moderation → Panic button. Until someone lifts it:

- **Nobody new gets in.** Requests to join wait. Lifting it shows who asked meanwhile and turns them down unless you untick "Turn them down"; then they get in the usual way. After a big raid turning everyone down takes a while; closing the window stops it, and the panic button stays on.
- **Everyone can send one message every 30 seconds**, in every channel and thread.
- **Links and GIFs are off**, also in polls, forwarded messages and edits.

The page in Server settings says how it is right now: "Everything is normal", or since when it is on, who pressed it and how many people asked to join meanwhile. Its button presses it or lifts it (the menu entry does too), and while it is on the page has a mark in the list on the left.

A red line above the message box says so in every channel, with a "Lift it" link for whoever may. The owner and people with a moderator permission (Manage messages, channels or server, Kick, Ban, Timeout) can go on as usual. Messages from before stay. The audit log shows who pressed and lifted it.

Bots without a moderator permission are held back like everyone else: what they send sooner than 30 seconds after their last message isn't shown.

## How it works

`{k:"server-setting", key:"panic", value:"on"|"off"}` in the server's signed settings log, only in a server with an owner. The rules are in `src/shared/gov-rules.js` (the app and the MCP server run the same ones), the rest in `src/server/panic.js`. Every reader's app judges a message by the state as of its row, so a modified app can't get around it: the others drop what it sends.

Limits: someone still on an older Hive doesn't notice it until they reload the page. In a server that isn't protected, someone with the invite link can read along without joining ([Protected servers](protected-servers.md)); the page says so there, and **Go to Protection** leads to where the owner turns it on.
