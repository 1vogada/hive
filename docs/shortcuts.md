# Changing the shortcuts

Settings → Keybinds lists every shortcut that can be changed: the quick switcher, moving between channels, unread channels and servers, the channel list, User settings, the list of shortcuts, and the flashlight in hidden notes.

- Click a shortcut and press the new keys. Esc keeps the old one, Backspace turns the shortcut off, **Reset** brings one back and **Reset all shortcuts** all of them.
- They follow your account to your other devices.
- Hive says why when keys can't be used: another shortcut has them, the browser keeps them for itself (Ctrl+T), they are for editing text (Ctrl+C), or they would go off while you type (a plain letter).
- A shortcut goes by the letter on the key. On a keyboard with other letters (Bulgarian, for one) it goes by the key's place, so Ctrl+K works without switching.

Enter, Shift+Enter, Esc, Tab and ↑ always do the same. What Enter does is in Settings → Chat box.

The code: `src/settings/keys.js` (the list and the rules), `src/settings/shortcuts.js` (runs them, and the page), `prefs.keys` (only what you changed). Test: `node tools/keys.test.mjs`.

## The quick switcher

**Ctrl+K** (⌘K on a Mac), or your picture at the bottom left → **Quick switcher**, opens one box that goes anywhere and does anything (`src/ui/quick-switcher.js`).

- **With nothing typed** it shows what is unread (mentions first), where you just were, the channels of the server you're in, your conversations and the rest.
- **Type a part of a name**: servers, channels, threads, friends and people from your servers. Settings are found by their words ("dark mode", "ring"), and so is everything the menus of you, the open channel and the open server can do: "mute", "invite", "do not disturb". What matched is marked.
- **A sign in front** looks for one kind only: `#` channels, `@` people, `*` servers, `~` threads, `>` actions and settings. The buttons at the bottom put it there.
- **↑ ↓** and **Enter** open one. **Alt+Enter** opens a conversation or a channel [beside the chat](split-view.md) you're in. The last entry searches the messages for what you typed.
