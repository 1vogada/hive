# Small message tools

Reminders, checklists, times, jumping to a date, message effects and swipe to reply. None of them needs anything in the database.

## Remind me about a message

- Right-click a message (or long-press it) → **Remind me** → in 20 minutes, 1 hour, 3 hours, tomorrow morning, Monday morning, or **Pick a time…** (up to a year ahead).
- It pops up on whichever device has Hive open at that time, with a notification when you allowed those. Nothing wakes a closed Hive.
- The message goes into Saved messages (the bookmark at the top right) with the time on it; the alarm button there changes the reminder, and also adds one to a message you saved before. **Remove reminder** is in the same window and in the message's menu.
- Not for view-once messages: a copy would outlive them. Code: `src/chat/saved.js`.

## Checklists

- In the message box: **^ → the checklist button**, or `/checklist Before the release`. A title and 1 to 30 items: Enter goes to the next one, a list pasted from somewhere else becomes one item per line (its bullets, numbers and boxes are taken off), the dots at the end of a line move it. **Post checklist**.
- Everyone who can post there can tick and untick items. **Everyone here can add items** (on by default) decides whether they can add some too: **+ Add items** under the list. You, and people with Manage messages in a server with an owner, can always add and remove items.
- An item can be given to someone, with a day: [Tasks](tasks.md). Code: `src/features/checklists.js`.

## Times in everyone's own time zone

- In the message box: **^ → 🕒**, pick a day and a time in your own time zone, and one of six ways to write it (each card shows how it will look), **Add to message**. It goes in where the caret is. Or type `/time tomorrow 20:00 Game night` (the same ways of writing a moment as [/later](send-later.md)).
- Everyone reads it on their own clock. Point at it for the full date and how long it still is.
- In the text it is `<t:1798056000:F>`: seconds since 1970 and how to write it, the format Discord uses, so a tag copied from there works. `t` 20:00, `T` with seconds, `d` and `D` a date, `f` date and time, `F` with the weekday, `R` "in 3 hours" (keeps counting). Your time zone is not sent. An app from before this shows the tag as typed.
- Code: `src/features/times.js`.

## Jump to a date

- **Click a day line** in the chat ("Today", "21 December"), or right-click a channel → **Jump to a date…**, or the button in the search panel (🔍). Click a day in the month (a dot: there are messages; days further back than what is loaded have no dots yet), or Yesterday, A week ago, A month ago, A year ago, The very start.
- The channel scrolls to the first message of that day. When nobody wrote that day, to the next message after it, and it says so.
- Everything between that day and what is loaded is read in one go, so there is no gap; the window stays open with a bar until it is there. Over about 10,000 messages back it asks for a later day first. Forums, post channels and the issue board don't have it.
- Code: `src/chat/jump-date.js`, `loadBackTo` in `src/chat/incoming.js`, `idAt` in `src/core/transport.js`.

## Message effects

- In the message box: **^ → 🎉**, pick Confetti, Fireworks, Hearts, Balloons, Snow or Shake for your next message. Or `/effect confetti Happy birthday!`.
- It plays once over the chat for everyone who has the channel open, or who comes back to the tab within 10 minutes. The small button under the message plays it again. Several at once don't pile up.
- It doesn't play by itself with **Settings → Messages → Message effects** off, or with Animations set to Reduce (in Hive or in your system). The button still works.
- In the signed message it is one word from a fixed list (`ef`), so a message can't bring its own animation. Code: `src/features/message-effects.js`.

## Swipe to reply

- On a touch screen, drag a message to the **left** until the arrow lights up and let go. Also in threads. Letting go earlier does nothing.
- A drag that starts on something that scrolls sideways itself (a code block, a voice message) stays that thing's.
- Off: **Settings → Messages → Swipe to reply**. Code: `src/chat/swipe-reply.js`.
