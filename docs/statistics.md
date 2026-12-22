# Server statistics

Server settings → **Statistics** → pick 7, 30 or 90 days → **Count**. Everyone in the server can open it.

It shows how many messages were written, by how many people, how many joined, the messages per day, the busy hours and weekdays (in your time zone), and the most active channels.

The server can't count anything, because it only sees encrypted rows. So your own app loads the channels you can see, back to the start of the period, and counts there. Two people can get different numbers when they see different channels. Nothing is sent or stored, and the page doesn't say who writes how much.

Not counted: threads and forum posts, deleted messages, and messages that already disappeared. A very busy channel is read up to 8,000 rows back; the page says when a channel was counted in part. Code: `src/features/stats.js`.
