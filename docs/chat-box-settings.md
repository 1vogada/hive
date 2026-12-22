# Chat box settings

Settings → Chat box (and Settings → Messages for how messages look). Everything is in `hive-prefs` → `chat` (synced
with your account) and takes effect at once.

- **Greentext** (Settings → Messages). "My > lines are greentext": your lines starting with `>` go out as 4chan-style green text (the `>` stays;
  `>>12345` becomes a link to message 12345, "(You)" when it's yours; right-click a message → Quote as >>id). It is the
  **sender's** choice: such a message carries `gt: true` in its encrypted payload (edits carry their own), so others see it
  green whatever their own setting, and people without greentext keep their quotes. Each viewer can override it: "Other
  people's > lines: as the sender meant / always as quotes / always as greentext". Older Hive versions ignore `gt` and show
  quotes. The MCP server's `hive_read` returns `greentext: true` for such messages. Colour: `--greentext` (#789922 on dark
  backgrounds, #577510 on light ones; custom themes get a green pushed to 4.5:1).
- **Preview before sending**, per server, DM or group (the list in the tab, the server's menu or the DM menu → Preview before
  sending). Every message from the channel or thread box (also edits, GIFs, `/me`, `/shrug`, `/disappear`, `/silent`,
  `/important`) first opens a dialog with the message exactly as it will look: formatting, greentext, mentions, emoji, the
  reply line, attachments (names and thumbnails), the ⏱ timer, silent/important, view-once. **Send** (Enter), **Edit** (Esc,
  back to the box with everything kept), **Discard** (empties the box; for an edit: Cancel edit). A "🔎 Preview on" chip in the
  box shows it's on. "Ask before sending long messages" (500 / 1,000 / 1,500 characters) uses the same dialog everywhere.
  Polls have their own dialog and are not asked again; reactions never ask.
- **Sending:** Enter sends (Shift+Enter new line) or Ctrl/⌘+Enter sends (Enter new line); typing indicator on/off.
- **While you type:** @mention suggestions, :emoji: suggestions, :name: → emoji, text emoticons → emoji on send (`:)` 🙂,
  not in code, off by default), slash command hints and argument suggestions (commands work either way), spellcheck, keep drafts per channel (off:
  the box empties on a switch and saved drafts are deleted), the formatting preview.
- **Message box:** show/hide 📎, GIF, emoji, poll, checklist, 👁 and Send (Send always shows on touch screens); text size; height.
- **The bar and the drawer** (like the hidden icons next to the Windows clock). The buttons right of the text (🎤, GIF, emoji,
  poll, checklist, 🕒, 🎉, ⏱, ⏰, 👁, 🧩 and plugins' own buttons; not 📎 and Send) sit either in the bar or in the drawer: the ^ button
  opens a small panel of icons above it (closes on a click outside, Esc, or after you pick one). Default: 🎤, GIF and emoji in
  the bar, the rest in the drawer; a plugin's button starts in the drawer. Drag icons between the two and to reorder, in the
  message box itself or in Settings → Chat box ("In the bar" / "In the drawer", Reset to default). Without a mouse:
  right-click, Shift+F10 or the menu key on an icon (touch: hold it and let go) → Move to the bar / to the drawer / left /
  right, or Ctrl+Shift+arrows (← → move, ↑ into the drawer, ↓ into the bar); in the open drawer the arrows move between icons.
  On touch screens hold an icon to pick it up. A dot on ^ means a button in the drawer is on (a ⏱ timer, a ⏰ time, the
  formatting preview); its tooltip says which. A narrow window keeps as many bar icons as fit and puts the rest at the top
  of the drawer, without changing your layout. The thread panel uses the same layout. A switched-off button is in neither
  place. Stored as `chat.cbLay`, "bar ids|drawer ids" (`voice,gif,emoji|vid,poll,check,sheet,board,time,effect,dis,later,fmt,plugins`; plugins
  `pl:<id>`, server plugins `pl:s.<id>`; empty = the default), so it follows your account to your other devices.
- **Settings → Messages → What messages show:** formatting on/off (off: text as typed, links and @mentions still work), big emoji, video embeds
  (off: uploaded videos are plain files too), file previews.
- Settings saved by an older Hive (which drops prefs it doesn't know) don't reset these: a synced save without `chat`
  (also `dmFrom` / `frFrom`) keeps this device's. Unknown keys inside `chat` from a newer Hive are kept.
