# Disappearing messages

- **Channel timer**: Channel settings → Type & options → Disappearing messages (off, 5 minutes, 1 hour, 8 hours, 1 day, 7 days). Needs Manage channels; in a server nobody owns, anyone can set it. In a direct message or a group: right-click it (or ⋯ at the top) → Disappearing messages. Every new message in the channel (and in its threads) disappears that long after it was sent. Messages from before stay. The channel shows ⏱ next to its name, and the chat shows a line like "Alice turned on disappearing messages: 1 day".
- **One message**: ⏱ in the message box picks a time for your next message only, or type `/disappear 1h your text` (`5m`, `1h`, `8h`, `1d`, `7d`, anything from 1 minute to 7 days). Anyone who may send can do this, in any channel.
- When the time is up the message disappears for everyone, live, with its edits, reactions, pin and thread. It also leaves saved messages, the inbox and search results; replies to it say "message disappeared". Hover ⏱ on a message to see how long it has left. Editing doesn't extend it.
- The time is inside the signed, encrypted message, so nobody can change it, and every app enforces it. Apps also apply the channel's timer to messages from older app versions that don't carry a time.
- **Deleted from the database too**, with `setup-disappearing.sql`: every row of a disappearing message (and of its edits and reactions) gets an `expires_at`, and the database function `hive_sweep()` deletes rows whose time has passed. Every open Hive calls it on start and about every 10 minutes; the file has an optional pg_cron job that does it without anyone online. Without the file the app still hides the messages on time, but their ciphertext stays in the table (anyone who has the server key could read it later), and admins get a note to run it.

What it does not do:

- **Anyone who saw it can keep it**: a screenshot, a copy, a forwarded copy (forwarding keeps the timer, but people can copy text), or a notification that already popped up.
- **Attachments stay in the storage bucket.** SQL can't delete Storage files. They are encrypted with the server key and only found through the message that points to them, so once the row is gone nobody can find them, but the ciphertext is still there until someone cleans the bucket by hand.
- **Metadata**: `expires_at` is plain text in the table. The database (and anyone with the public key) can see which rows disappear and when, so which messages were sent as disappearing ones and with what timer. It still can't read them.
- Rows can stay in the table a while after their time (until the next sweep), and backups of the database keep whatever was in them.
- An old app version that doesn't know disappearing messages shows them until it is updated, and its own messages in a timed channel are hidden by new apps but not deleted from the database.
