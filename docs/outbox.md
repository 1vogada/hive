# Sending when back online

A message that can't reach the server stays in the chat, faded, with "Waiting for the internet, then it sends itself".
As soon as the connection is back it goes out, in the order you wrote them. Nothing to turn on. "Try now" and "Delete" are
under each one.

- It also waits when you close Hive or restart: the text is kept on your device, like a draft, for up to 30 days, and goes
  out the next time Hive opens with internet. Signing in with another account or a Hive reset removes it.
- **Files wait only while the tab is open** (they are too big to keep). Hive says so under the message, and the browser asks
  before you leave.
- What you write after it in the same channel or thread waits behind it. Slowmode is respected.
- The database takes 15 messages in 10 seconds and 60 a minute from one network. With more than that waiting, the rest
  stays "waiting" and goes on by itself.
- A disappearing message's time starts when it goes out.
- Nothing goes out twice: Hive first reads what it missed, and a message whose answer got lost is recognised by its nonce.
- Only a missing connection makes a message wait. Anything else (no permission, too long) is "Couldn't send" with Retry.
  Scheduled messages (/later), edits and reactions don't wait: they tell you that they didn't go through.

Code: `src/chat/outbox.js`, called from `deliverLocal` in `src/chat/delivery.js`. In demo mode localStorage
`hive-as-<name>:hive-offline-demo` = "1" plays a lost connection.
