# Changing the shortcuts

Settings → Keybinds lists every shortcut that can be changed: the quick switcher, moving between channels, unread channels and servers, the channel list, User settings, the list of shortcuts, and the flashlight in hidden notes.

- Click a shortcut and press the new keys. Esc keeps the old one, Backspace turns the shortcut off, **Reset** brings one back and **Reset all shortcuts** all of them.
- They follow your account to your other devices.
- Hive says why when keys can't be used: another shortcut has them, the browser keeps them for itself (Ctrl+T), they are for editing text (Ctrl+C), or they would go off while you type (a plain letter).
- A shortcut goes by the letter on the key. On a keyboard with other letters (Bulgarian, for one) it goes by the key's place, so Ctrl+K works without switching.

Enter, Shift+Enter, Esc, Tab and ↑ always do the same. What Enter does is in Settings → Chat box.

The code: `src/settings/keys.js` (the list and the rules), `src/settings/shortcuts.js` (runs them, and the page), `prefs.keys` (only what you changed). Test: `node tools/keys.test.mjs`.
