# Sending when back online

A message that can't reach the server stays in the chat, faded, with "Waiting for the internet, then it sends itself".
As soon as the connection is back it goes out, in the order you wrote them. Nothing to turn on. "Try now" and "Delete" are
under each one.

- It also waits when you close Hive or restart: the text is kept on your device, like a draft, for up to 30 days, and goes
  out the next time Hive opens with internet. Signing in with another account or a Hive reset removes it.
- **Files wait only while the tab is open** (they are too big to keep). Hive says so under the message, and the browser asks
  before you leave. When you leave all the same, the words are there the next time, in red: they say that the files are gone.
  While files go up, **Cancel** takes the message [back into the box](chat-box-settings.md#after-enter).
- What you write after it in the same channel or thread waits behind it. Slowmode is respected, a thread's and the panic
  button's too: the next one says "Waiting its turn (slowmode)".
- **What you may no longer send** when its turn comes isn't sent: you were timed out meanwhile, the thread was closed, files
  or links aren't allowed any more. It stays in the chat in red, says why, and has **Retry** and **Delete**, also after a reload.
  If you're looking at something else, a line at the bottom says so and brings you there. If the channel is gone, that line
  gives you the text to copy.
- When you leave a server, or are removed from it, what waited there is removed too.
- The database takes 15 messages in 10 seconds and 60 a minute from one network. With more than that waiting, the rest
  stays "waiting" and goes on by itself.
- A disappearing message's time starts when it goes out.
- Nothing goes out twice: Hive first reads what it missed, and a message whose answer got lost is recognised by its nonce.
- **Right after joining** a protected server your Hive may not have a channel's key for some seconds: someone who has it hands
  it over while their Hive is open. What you write until then waits too, with "Waiting for this channel's key, then it sends
  itself", and the channel says so where its messages will be.
- [Scheduled messages](send-later.md) wait the same way until they are stored. Edits and reactions don't: they tell you that they
  didn't go through, and the edit is in the box again.
- Deleted in one tab, it is gone from the others too, and two tabs never send the same one.

Code: `src/chat/outbox.js`, called from `deliverLocal` in `src/chat/delivery.js`. Tests: `tools/bench/flows/unsent.mjs`. In demo mode localStorage
`hive-as-<name>:hive-offline-demo` = "1" plays a lost connection.
