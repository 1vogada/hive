# Changing the shortcuts

Settings → Keybinds lists every shortcut that can be changed: the quick switcher, moving between channels, unread channels and servers, the channel list, User settings, the list of shortcuts, and the flashlight in hidden notes.

- Click the keys of a shortcut and press the new ones. Esc keeps the old ones, Backspace turns the shortcut off. The small buttons beside the keys (point at the row, on a phone they always show) turn it off (✕) or bring back Hive's own keys (↺). **Reset all** beside the page's title does that for all of them.
- The search box finds a shortcut by its name or by its keys: "channel", "ctrl k".
- When another shortcut has the keys, Hive says which one. Enter takes them over, and the other one is off then.
- Hive says why when keys can't be used at all: the browser keeps them for itself (Ctrl+T), they are for editing text (Ctrl+C), or they would go off while you type (a plain letter).
- They follow your account to your other devices.
- A shortcut goes by the letter on the key. On a keyboard with other letters (Bulgarian, for one) it goes by the key's place, so Ctrl+K works without switching.

**All of them at a glance:** Ctrl+/, or click your picture at the bottom left → Keyboard shortcuts, or Settings → Accessibility → See them all. The pencil in that window opens Keybinds.

Enter, Shift+Enter, Esc, Tab and ↑ always do the same; they are listed under the others. What Enter does is in Settings → Chat box → Sending.

The code: `src/settings/keys.js` (the list and the rules), `src/settings/shortcuts.js` (runs them, and the page), `prefs.keys` (only what you changed). Test: `node tools/keys.test.mjs`.
