# Small message tools

Forwarding, reminders, checklists, times, jumping to a date, exporting, message effects and swipe to reply. None of them needs anything in the database.

## Forward a message

- Right-click a message (or long-press it) → **Forward…**. Tick up to five places: the ones you wrote in last are on top, then your DMs, then every server with the channels you can write in. Type to find one (`#gen`, a server's name, a friend).
- **Your own words** go as a message of yours right after the copy. Not in a channel with slowmode, which lets one message through at a time; the window says so.
- The copy says where it came from and who wrote it; in the same server a click on that jumps to the original. There it names the channel as it is called now, and the author from the original itself when that is loaded on your device; a copy from another server says what the app that forwarded it said, which nobody can check. Out of a DM it only says "a direct message". Attachments are downloaded, decrypted and encrypted again for each place.
- A [`#name`](servers-and-channels.md#a-new-channel) in the copy is a link as long as the text comes from this server. From another server, a DM or a group it is a word: it means a channel over there, also when the copy is forwarded on.
- From an encrypted channel into one that isn't, the window warns and the button says **Forward anyway**. A disappearing message's copy disappears at the same time as the original; a view-once message can't be forwarded.
- A poll goes as text without the voting, an event as text with its time, a checklist as it is now.
- When it doesn't get through somewhere, the window stays open and says why: that place is still ticked, so **Forward** tries it again. One that was deleted meanwhile is marked as gone, and the others get it. Closing the window halfway stops it.
- A message that is deleted, or disappears, while the window is open isn't forwarded any more.
- Forums and media channels aren't in the list (a message there needs a post of its own). Code: `src/chat/forwarding.js`.

## Remind me about a message

- Right-click a message (or long-press it) → **Remind me** → in 20 minutes, 1 hour, 3 hours, tomorrow morning, Monday morning, or **Pick a time…** (up to a year ahead).
- It pops up on whichever device has Hive open at that time, with a notification when you allowed those. One that you moved to later or took away on another device meanwhile doesn't ring. Nothing wakes a closed Hive.
- With a Hive account that is also the device where you didn't set it. An open Hive hears that a reminder was set, moved or taken away on another device within five minutes, in a tab in the background within about ten, and at once when you come back to it. It hears it from the list of your devices, which it asks for anyway ([Your devices](devices.md)), and only then looks at your saved messages. If the database hasn't had [setup-devices.sql](setup.md), it looks at them when Hive starts and when you open Saved messages.
- The message goes into Saved messages (the bookmark at the top right, on a phone in the ⋯ there) with the time on it; the alarm button there changes the reminder, and also adds one to a message you saved before. **Remove reminder** is in the same window and in the message's menu.
- Not for view-once messages: a copy would outlive them. Code: `src/chat/saved.js`.

## Checklists

- In the message box: **^ → the checklist button**, or `/checklist Before the release`. A title and 1 to 30 items: Enter goes to the next one, a list pasted from somewhere else becomes one item per line (its bullets, numbers and boxes are taken off), the dots at the end of a line move it. **Post checklist**.
- Everyone who can post there can tick and untick items. **Everyone here can add items** (on by default) decides whether they can add some too: **+ Add items** under the list. You, and people with Manage messages in a server with an owner, can always add and remove items.
- **✕** on an item takes it off the list, and **Undo** in the line that comes up (or Ctrl+Z, ⌘Z on a Mac) puts it back: at its place, with its tick and whose task it is. While the line is there, the next ✕ on that list joins it, and Undo brings them all back. What someone with Manage messages took off, only they and others with Manage messages can put back.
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

## Go to the message a reply answers

Click the line above a reply. When that message isn't loaded yet, Hive loads back until it is there (up to about 5,000 messages and reactions). The same goes for a link to a message, a search result and a pinned one. It works in a thread and in the [chat beside](split-view.md) too. Code: `src/chat/message-links.js`.

## Export messages

- Right-click a channel or a DM → **Export messages…**. As **Text (.txt)**, easy to read, or **Data (.json)**, for programs; everything, or the last 7 days, 30 days or year.
- Hive reads the history down to there, and 30 days further for [scheduled messages](send-later.md) that show in those days (the bar says how far it is; closing the window stops it), and saves the file on your device, **decrypted**: anyone who gets the file can read it. It is called like the server and the channel, in any alphabet, with the day.
- Not in it: threads, and deleted, view-once or disappearing messages. Attachments are only named. A very long channel gives its newest messages, and says so.
- Code: `src/chat/export.js`.

## Message effects

- In the message box: **^ → 🎉**, pick Confetti, Fireworks, Hearts, Balloons, Snow or Shake for your next message. Or `/effect confetti Happy birthday!`.
- It plays once over the chat for everyone who has the channel open, or who comes back to the tab within 10 minutes. The small button under the message plays it again. Several at once don't pile up.
- It doesn't play by itself with **Settings → Messages → Message effects** off, or with Animations set to Reduce (in Hive or in your system). The button still works.
- In the signed message it is one word from a fixed list (`ef`), so a message can't bring its own animation. Code: `src/features/message-effects.js`.

## Swipe to reply

- On a touch screen, drag a message to the **left** until the arrow lights up and let go. Also in threads. Letting go earlier does nothing.
- A drag that starts on something that scrolls sideways itself (a code block, a voice message) stays that thing's.
- Off: **Settings → Messages → Swipe to reply**. Code: `src/chat/swipe-reply.js`.
