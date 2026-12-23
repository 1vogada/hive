# Changing the shortcuts

Settings → Keybinds lists every shortcut that can be changed: the quick switcher, moving between channels, unread channels and servers, the channel list, User settings, the list of shortcuts, and (only while your hidden notes are open) their flashlight.

- Click the keys of a shortcut and press the new ones. Esc keeps the old ones, Backspace turns the shortcut off. The small buttons beside the keys (point at the row, on a phone they always show) turn it off (✕) or bring back Hive's own keys (↺). **Reset all…** beside the page's title does that for all of them.
- The search box finds a shortcut by its name or by its keys: "channel", "ctrl k" ("cmd k" on a Mac).
- When another shortcut has the keys, Hive says which one. Enter takes them over, and the other one is off then.
- Hive says why when keys can't be used at all: the browser keeps them for itself (Ctrl+T), they are for editing text (Ctrl+C), or they would go off while you type (a plain letter).
- They follow your account to your other devices.
- A shortcut goes by the letter on the key. On a keyboard with other letters (Bulgarian, for one) it goes by the key's place, so Ctrl+K works without switching.

**All of them at a glance:** Ctrl+/, or click your picture at the bottom left → Keyboard shortcuts, or Settings → Accessibility → See them all. The pencil in that window opens Keybinds.

Enter, Shift+Enter, Esc, Tab and ↑ always do the same; they are listed under the others. What Enter does is in Settings → Chat box → Sending.

The code: `src/settings/keys.js` (the list and the rules), `src/settings/shortcuts.js` (runs them, and the page), `prefs.keys` (only what you changed). Test: `node tools/keys.test.mjs`.

## The lists beside the chat

The channels (at Home the conversations) and the members are one stop of Tab each: the row that is open, or the one you were on. **↑ ↓**, **Home** and **End** move from there, **Enter** opens it, **Shift+F10** its menu, where everything is that the small buttons in a row do (`lsRows` in `src/kit/list.js`). A message can't have the focus yet: its menu needs the mouse or a finger.

## The quick switcher

**Ctrl+K** (⌘K on a Mac), or your picture at the bottom left → **Find**, opens one box that goes anywhere and does anything (`src/ui/quick-switcher.js`).

- **With nothing typed** it shows what is unread (mentions first), where you just were, the channels of the server you're in, your conversations and the rest.
- **Type a part of a name**: servers, channels, threads, friends and people from your servers. Settings are found by their words ("dark mode", "ring"), and so is everything the menus of you, the open channel and the open server can do: "mute", "mute server for an hour", "invite", "do not disturb", and what the message box makes: "poll", "event", "checklist". What matched is marked; what changed without showing is said at the bottom.
- **A sign in front** looks for one kind only: `#` channels, `@` people, `*` servers, `~` threads, `>` actions and settings. The buttons at the bottom put it there.
- **↑ ↓** and **Enter** open one. **Alt+Enter** opens a conversation or a channel [beside the chat](split-view.md) you're in. The last entry searches the messages for what you typed.
