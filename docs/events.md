# Events and calendar

- **Plan something**: type `/event` in a channel, thread or DM (or `/event Game night`), or press **︿** next to the message box → the calendar button. Or open the calendar, click a day, and press **+** at its top right: it starts on that day and goes into the chat that is open (its tip says which). There is no + where you can't write, in a forum, and while no chat is open.
- **Fill it in**: What, a day (its small month has a dot on days that already have events) and a start. **How long** is open, 1, 2 or 3 hours, or until a time; a time before the start is the next morning. **Where** and Details are optional, and the speaker button in Where lists the server's voice channels. A `#channel`, an @name or a web address in any of the three can be clicked. The card under it is the one everyone will see, each in their own time zone. **Post event** posts it.
- **Answer**: Coming, Maybe or Can't come. Press the same button again to take it back. Point at a button to see who.
- **Reminder**: whoever says Coming is reminded 15 minutes before, on whichever device has Hive open at that moment. It's an ordinary "Remind me…" on that message, so it's also in Saved messages, where you can change it.
- **Calendar**: the calendar button at the top right of a channel (on a phone in the ⋯ there), or `/calendar`: a month with a dot for events, for [your tasks](tasks.md) and for [birthdays](profile.md), and below it what's coming. Click a day to see only that day; click an item to go to it. It covers all your servers and DMs.
- **Change or call off**: delete the message, and plan it again if only the time changed.

The calendar reads each channel's newest messages when it opens, and further back where this device saw an event before. "Look further back" loads more.

## How it works

An event is a message with a [poll](message-tools.md) on it: `{k:"msg", t, poll:{q, a:["Coming","Maybe","Can't come"], end}, evt:{t, at, end, w, d}}`. The answers are ordinary votes, so an app from before this, and bots, see a poll that works. Nothing new is stored in the database. `cleanEvent` in `src/shared/messages.js` checks the fields (shared with the MCP server, whose messages have an `event`); the rest is `src/features/events.js`. Which messages had events still to come is kept in this browser (`hive-events`: ids and times, no names).
