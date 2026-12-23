# Menus: hide, reorder, quick buttons, sections

**Where:** Settings → Menus. Or open any menu and press the small button with two sliders on top of it: that opens the
page for exactly that menu. (The message menu on a computer has "Customise this menu" as its last entry instead.)

Every menu you open with a right-click, a long press or a ⋯ button is there: messages, channels, categories, servers,
people, yourself, threads, direct messages, groups and friends. Until you change something, a menu holds everything, in
Hive's own order.

- **Hide an entry** with the eye. It isn't gone: the page still shows it, greyed.
- **Move an entry** by its grip, or focus the grip and press ↑ ↓. An entry stays in its section, so "Delete" never ends
  up next to "Reply".
- **Quick buttons** are the tiles on top of a menu. The star makes an entry one, up to five; drag them into the order you
  want.
- The preview on the right shows the menu as it will be. **Reset this menu** puts it back.
- **Smaller menus:** lower rows, more on the screen. Off by default.
- **Group long menus:** a menu with 6 entries or more shows its sections (Actions, Notifications, Organise, Edit &
  settings, Copy & share, Plugins, Moderation, Danger zone) under headers that fold. Which ones are open is remembered
  per kind of menu. Off by default.

A new feature's entry shows up at its usual place, also in a menu you changed. Entries that plugins add always stand
together under the heading Plugins, each with the plugin's own icon and its name, and can't be quick buttons.

Stored in `hive-prefs` → `menus`: `{grouped, small, open, kinds: {channel: {hide: [ids], quick: [ids], order: [ids]}}}`,
synced with your account like the other settings. Menus that aren't about a thing (sounds, sort, the threads list, a
plugin's own) are always as they are. The buttons on top of a channel are the kind `top` there.

**Keys:** ↑ ↓ move, Home and End jump, letters jump to an entry, → or Enter opens a submenu, ← or Esc goes back.
**On a phone** a menu is a sheet at the bottom of the screen: drag it down or tap beside it to close it, a submenu slides
over it with a way back.

## The buttons on top of a channel

**Where:** Settings → Menus → **Top of a channel**. Or right-click any of those buttons (on a phone: press and hold) →
**Customise these buttons**, which is also the last entry of the ⋯ there.

The row beside a channel's name: Threads, Search, Pinned messages, Saved messages, My tasks, Calendar, Inbox, Invite people,
Two chats side by side, Members and Plugins, in a conversation also Call and Video call. A button is only there where it can
do something.

- **What has no room is in the ⋯** at the end of the row, so that the name can always be read. The narrower it gets: first
  Invite loses its word, then the buttons move closer together, then they go into the ⋯ one by one, from the right. A number
  or a dot of a button in there shows on the ⋯. In a direct message or a group that ⋯ is the menu of the conversation, with
  those buttons on top of it.
- **Your own order:** drag a button by its grip, or focus the grip and press ↑ ↓.
- **Only in the ⋯ menu:** the eye. Or right-click the button itself → **Only in the ⋯ menu**. It does the same from there.
- **Stay the longest:** the ones that go into the ⋯ last, up to five, the top one last of all. Search, Members, Call, Inbox
  and Threads until you change it.
- **On a phone** the topic stands under the name.
- **A thread** has one ⋯ at its top, the same menu as a right-click on it in the list of threads.
- The light that shows a plugin using something of yours always stays, in front of the buttons.

**For developers:** a feature adds its own entry with `menuAdd`, also a button on top of a channel, see
[menu-style.md](menu-style.md).
