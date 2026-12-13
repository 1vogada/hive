# Grouped menus

Settings → Appearance → Menus → **Group long menus** (also a tick box in the quick Appearance dialog: right-click ⚙ →
Appearance…). Off by default; off, every menu is exactly the flat list it always was. Stored in `hive-prefs` → `menus`
(`{grouped, open}`) and synced with your account like the other settings.

- **Which menus.** The right-click (or long-press) menus of a channel, category, message, member (also the member's ⋯
  in Server settings → Members), server (the rail icon or the server name), a DM in the DM list, and friend, and the plugin menus (🧩 in the channel header, a plugin's own menu on the chat, the
  "plugins in use" chip). A menu is grouped only when it has 6 entries or more in 2 sections or more; shorter menus,
  and menus that already have their own headings (⚙ quick settings, sound, threads list, issue board), stay flat. There
  is no thread right-click menu in Hive today (threads have header buttons; right-clicking a message in a thread gives
  the message menu).
- **Sections, in this order:** Actions (Reply, View profile, Message, Mention…), Notifications (Notify me, Notification
  type, Mark as read / unread, Mute, Remind me), Organise (Move…, Pin, Save, folders, New channel…, Collapse), Edit &
  settings (Settings, Rename, Topic, Nickname, Roles, receipts, Preview before sending, disappearing messages,
  view-once), Copy & share (Copy…, Invite, QR code, Export, Forward, Open link), Plugins (entries plugins add), and
  **Danger zone** last (Delete, Clear, Leave, Kick, Ban, Timeout, Block, Remove friend, Transfer ownership, every red
  entry). Empty sections are left out; the number on a header says how many entries it holds.
- **Open or closed is remembered per kind of menu** (channel, message, member…). Until you change it: channel menus open
  Notifications, category menus Organise, message menus Actions, Edit & settings and Copy & share, server menus
  Notifications and Edit & settings, the others Actions; Danger zone always starts closed. "Reset open sections" (under
  the switch, shown once you've changed one) goes back to that.
- **Keyboard:** ↑/↓ move over the headers and the entries of open sections, Enter or Space on a header opens or closes it,
  ← closes the section you're in (focus goes to its header), → on a header opens it; Enter on an entry, → on a ▸ entry,
  Escape work as before. Screen readers hear each header as a menu item with expanded / collapsed and its count; each
  section is a group named after its header.
- Follows the theme (light, dark, presets, your own) and Animations → Reduce motion (the arrow doesn't turn). On touch
  screens the headers are taller (40 px). Settings saved by an older Hive (without `menus`) keep this device's choice.
