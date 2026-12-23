# Server statistics

Server settings → **Statistics**. Everyone in the server can open it. Pick a period (7, 30 or 90 days, a year, all) and press **Count**.

It shows how many messages were written, how many that is a day, by how many people, how many joined, the messages per day (per week for a year, per month for longer), the busy hours and weekdays (in your time zone), and every channel you can see from the busiest to the quietest. A click on a channel opens it. The page doesn't say who writes how much.

- **One column**: point at it, slide a finger along the chart, or focus the chart and use the arrow keys. The line above it says the day and the number; without that it says the busiest one.
- **Table**: the same numbers in rows.

The server can't count anything, because it only sees encrypted rows. So your own app loads the channels you can see, back to the start of the period, and counts there. Two people can get different numbers when they see different channels. Nothing is sent or stored, and nothing is loaded before you press **Count**. A period that is here already shows at once: after 90 days, 7 and 30 days need no second count. What is written while the page is open is counted too.

**Stop** ends a count and keeps what it has. A very busy channel is read 8,000 rows back at a time. When something is missing, the page says which channels, and **Read on** goes on from there.

Not counted: threads and forum posts, deleted messages, and messages that already disappeared. For a server that is younger than the period, "a day, on average" is over the days it has been there.

Code: `src/features/stats.js`, the charts `src/features/stat-charts.js`.
