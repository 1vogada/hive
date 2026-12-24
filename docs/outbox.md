# Sending when back online

A message that can't reach the server stays in the chat, faded, with "Waiting for the internet, then it sends itself".
As soon as the connection is back it goes out, in the order you wrote them. Nothing to turn on. "Try now" and "Delete" are
under each one. When it isn't your internet, but Hive's server that is down or busy, it says "Waiting for the server".

- It also waits when you close Hive or restart: the text is kept on your device, like a draft, for up to 30 days, and goes
  out the next time Hive opens with internet, in a thread too. The same goes for one that was just on its way when Hive was
  closed, or when a phone threw Hive away while another app was in front. Signing in with another account or a Hive reset
  removes it. When your browser has no room left to save it, the message says so, and the browser asks before you leave.
- **Files wait only while the tab is open** (they are too big to keep). Hive says so under the message, and the browser asks
  before you leave. When you leave all the same, the words are there the next time, in red: they say that the files are gone.
  While files go up, **Cancel** takes the message [back into the box](chat-box-settings.md#after-enter). When their open
  channel is encrypted meanwhile, they go up once more, encrypted.
- What you write after it in the same channel or thread waits behind it. Slowmode is respected, a thread's and the panic
  button's too: the next one says "Waiting its turn (slowmode)".
- **What you may no longer send** when its turn comes isn't sent: you were timed out meanwhile, the thread was closed, files,
  links or long messages aren't allowed any more. It stays in the chat in red, says why, and has **Retry** and **Delete**, also after a reload.
  If you're looking at something else, a line at the bottom says so and brings you there. If the channel is gone, that line
  gives you the text to copy.
- When you leave a server, or are removed from it, what waited there is removed too.
- The database takes 15 messages in 10 seconds and 60 a minute from one network. With more than that waiting, the rest
  stays "waiting" and goes on by itself.
- A disappearing message's time starts when it goes out, and so does the time that a poll is open.
- Nothing goes out twice: Hive first reads what it missed, and a message whose answer got lost is recognised by its nonce.
  **Retry** under a red one looks for it first, too. Only for one that disappears after a while, and was on its way when Hive
  was closed, can nobody tell later: it says so, and has **Send again**.
- **Delete** also counts for one that had got there without your Hive hearing of it, or that another tab was just sending: Hive
  looks for it right away, or as soon as you're online again, and deletes it for everyone. A line says so ("Your message had
  gone out already. It is deleted now").
- **Right after joining** a protected server your Hive may not have a channel's key for some seconds: someone who has it hands
  it over while their Hive is open. What you write until then waits too, with "Waiting for this channel's key, then it sends
  itself", and the channel says so where its messages will be.
- [Scheduled messages](send-later.md) wait the same way until they are stored. Edits and reactions don't: they tell you that they
  didn't go through, and the edit is in the box again.
- Deleted in one tab, it is gone from the others too, and two tabs never send the same one.

## A chat that couldn't be loaded

When you open a channel, a thread or a chat beside another one without a connection, it says "Couldn't load the messages", with
**Try again**. You don't have to press it: the chat loads by itself as soon as Hive is connected again. What you write there
meanwhile waits like any other message. A search says how many channels it couldn't look into.

## How it works

A page that is put away (another app, another tab) writes down at once what is on its way, for a phone may never tell it that it
is thrown away. As long as that page is there, no other tab takes it: the page holds a lock with a name of its own, which the
entry carries (`obAway`, `pageGone`).

Code: `src/chat/outbox.js`, called from `deliverLocal` in `src/chat/delivery.js`; `src/chat/loading.js` for a chat's first page.
Tests, in `tools/bench/flows/`: `unsent.mjs` (what one can do with them), `kept.mjs` (the page is thrown away, the answer gets
lost, the server is down, two tabs, ...) and `loading.mjs` (a chat that couldn't be loaded). In demo mode localStorage
`hive-as-<name>:hive-offline-demo` = "1" plays a lost connection.
