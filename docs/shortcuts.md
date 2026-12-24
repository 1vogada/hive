# Changing the shortcuts

Settings → Keybinds lists every shortcut that can be changed: the quick switcher, moving between channels, unread channels, servers and the parts of the window, the channel list, User settings, the list of shortcuts, and (only while your hidden notes are open) their flashlight.

- Click the keys of a shortcut and press the new ones. Esc keeps the old ones, Backspace turns the shortcut off. The small buttons beside the keys (point at the row, on a phone they always show) turn it off (✕) or bring back Hive's own keys (↺). **Reset all…** beside the page's title does that for all of them.
- The search box finds a shortcut by its name or by its keys: "channel", "ctrl k" ("cmd k" on a Mac).
- When another shortcut has the keys, Hive says which one. Enter takes them over, and the other one is off then.
- Hive says why when keys can't be used at all: the browser keeps them for itself (Ctrl+T), they are for editing text (Ctrl+C), or they would go off while you type (a plain letter).
- They follow your account to your other devices.
- A shortcut goes by the letter on the key. On a keyboard with other letters (Bulgarian, for one) it goes by the key's place, so Ctrl+K works without switching.

**All of them at a glance:** Ctrl+/, or click your picture at the bottom left → Keyboard shortcuts, or Settings → Accessibility → See them all. The pencil in that window opens Keybinds.

Enter, Shift+Enter, Esc, Tab and ↑ always do the same, and so do the keys in the messages; they are listed under the others. What Enter does is in Settings → Chat box → Sending.

**Esc** closes what is on top: a menu, a window, then a side panel (pins, the Inbox), then a thread. In a message box it first cancels the reply or the edit, or takes attached files out again. Right after Enter, while a picture is still being made ready, it stops the message: nothing goes out, and all of it stays in the box. With nothing left to close, it marks the channel as read.

**Ctrl+Z** (⌘Z on a Mac) presses **Undo** while the line at the bottom of the window offers it, for instance after an item was taken off a checklist. In a text box it takes back what you typed, as always.

The code: `src/settings/keys.js` (the list and the rules), `src/settings/shortcuts.js` (runs them, and the page), `prefs.keys` (only what you changed). Test: `node tools/keys.test.mjs`.

## Hive without a mouse

**F6** goes to the next part of the window, **Shift+F6** to the one before: the servers, the channels, the buttons on top, a call, the messages, the message box, the chat beside it, an open thread or side panel, the members. What isn't on the screen is left out. On many laptops that is **Fn+F6**; other keys for it can be picked in Settings → Keybinds.

### The messages

However many links and buttons its messages have, a chat is one stop of Tab. From the message box **Shift+F6** goes to it (Shift+Tab does too, past the buttons in front of the box): to the newest message on the screen, or to the one you were on last while that is there.

- **↑ ↓** go from message to message, **Page up** and **Page down** a screen at a time, **Home** and **End** to the first and the last one that is loaded. ↑ on the first one loads what is older, ↓ on the last one goes into the message box.
- **Enter** opens the message's menu, with everything in it: react, reply, edit, forward... On a run of messages that is folded away, it shows them.
- **Tab** goes to the links, names and buttons in the message, **Esc** from there back to the message.
- **Esc** goes back to the message box. So does a letter: just type.
- A message you jumped to (from the search, a link, a reply) has the focus then, so you can go on from there.
- After a click in the chat ↑ ↓, Space, Page up and Page down scroll it, as on any page.

It is the same in a thread, in the [chat beside](split-view.md) and in your [notes](notes-to-self.md).

**Typing with nothing selected**, for instance after a click on the chat, goes into the message box you used last. Ctrl+V too, also with a picture or a file. Never into another one:

- The buttons on top, the side panels and the windows aren't a chat. After a look at Saved, the search or your tasks you go on where you were writing: in the thread, in the chat beside or in the channel.
- When you can't write in that box, or can't see it because something lies on it, the letters go nowhere.
- When what you were writing in goes away by itself (a channel or a thread is deleted, a role is taken from you, you are kicked), the rest of what you type goes nowhere either, until you use a chat again. Hive says what is gone and offers **Copy what you wrote**, also for a message that was still on its way.
- What you attach belongs to the chat you picked it for, like the words you haven't sent. Open another chat, and both wait in the first one (files until you reload Hive). Photos can take a moment to be made ready, and Enter waits for them: go on to another chat before that, and nothing is sent there. Hive says so, and one click leads back to it.
- A thread takes what you type from the moment you open it, also while its channel is still loading. A conversation with someone new takes a moment to be there, and until then the letters go nowhere.

**In a message box** ↑ edits your last message, as long as nothing is in the box; a picture you sent without words gets some that way. It never takes an older one: when the last one can't be edited (a poll, a game), ↑ does nothing. What you had written before an edit is back after it. While an edit is being saved you can write on, here or in the next channel. The code of all three boxes (the channel's, a thread's, the one of the chat beside): `src/composer/submit.js`.

**A screen reader** says for each message who wrote it, when, what it answers and what stands under it, like its reactions. Of a poll it says the answers with their votes, of a checklist what is done, of a table its cells, of a hidden spoiler only that there is one. A new message is read out while its chat is on the screen.

The code, in `src/chat/`: `row-keys.js` (the keys), `row-says.js` (a message in words), `type-on.js` (which box the letters go to), `areas.js` (F6). Test: `tools/bench/flows.mjs <url> keys,typing`.

### The lists beside the chat

The channels (at Home the conversations) and the members are one stop of Tab each: the row that is open, or the one you were on. **↑ ↓**, **Home** and **End** move from there, **Enter** opens it, **Shift+F10** its menu, where everything is that the small buttons in a row do (`lsRows` in `src/kit/list.js`).

## The quick switcher

**Ctrl+K** (⌘K on a Mac), or your picture at the bottom left → **Find**, opens one box that goes anywhere and does anything (`src/ui/quick-switcher.js`).

- **With nothing typed** it shows what is unread (mentions first), where you just were, the channels of the server you're in, your conversations and the rest.
- **Type a part of a name**: servers, channels, threads, friends and people from your servers. Settings are found by their words ("dark mode", "ring"), and so is everything the menus of you, the open channel and the open server can do: "mute", "mute server for an hour", "invite", "do not disturb", and what the message box makes: "poll", "event", "checklist". What matched is marked; what changed without showing is said at the bottom.
- **A sign in front** looks for one kind only: `#` channels, `@` people, `*` servers, `~` threads, `>` actions and settings. The buttons at the bottom put it there.
- **↑ ↓** and **Enter** open one. **Alt+Enter** opens a conversation or a channel [beside the chat](split-view.md) you're in. The last entry searches the messages for what you typed.
