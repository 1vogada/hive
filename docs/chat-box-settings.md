# Chat box settings

Settings → Chat box (and Settings → Messages for how messages look). Everything is in `hive-prefs` → `chat` (synced
with your account) and takes effect at once.

- **Greentext** (Settings → Messages → Greentext). Pick **Greentext** instead of **Quotes** and your lines starting with `>`
  go out as 4chan-style green text (the `>` stays;
  `>>12345` becomes a link to message 12345, "(You)" when it's yours; right-click a message → Quote as >>id). It is the
  **sender's** choice: such a message carries `gt: true` in its encrypted payload (edits carry their own), so others see it
  green whatever their own setting, and people without greentext keep their quotes. Each viewer can override it: "Other
  people's > lines": as they meant them, always as quotes, always as greentext. Older Hive versions ignore `gt` and show
  quotes. The MCP server's `hive_read` returns `greentext: true` for such messages. Colour: `--greentext` (#789922 on dark
  backgrounds, #577510 on light ones; custom themes get a green pushed to 4.5:1).
- **Preview before sending**, per server, DM or group: the list at the end of Settings → Chat box (those that are on come
  first, with a search box from ten on), or the server's menu or the DM menu → Preview before
  sending. Every message from a message box (also edits, GIFs, `/me`, `/shrug`, `/disappear`, `/silent`,
  `/important`) first opens a window with the message exactly as everyone will see it: formatting, greentext, mentions,
  emoji, the reply line, attachments (names and thumbnails), the timer. Under it, in short lines, what will happen:
  scheduled for when, silent or important, when it disappears, marked as edited, how long it is. **Send** (Enter), **Edit**
  (Esc, back to the box with everything kept), **Discard** (empties the box; for an edit: Cancel edit), and a tick to **stop
  asking** in that server. A "Preview on" chip in the
  box shows it's on. "Ask before sending long messages" (500 / 1,000 / 1,500 characters) uses the same window everywhere.
  Polls have their own window and are not asked again; reactions never ask.
- **Sending:** Enter sends (Shift+Enter new line) or Ctrl/⌘+Enter sends (Enter new line); typing indicator on/off.
- **While you type:** the lists above the box, each with its own switch: @name and #channel suggestions, :emoji: suggestions,
  slash command hints (the commands work either way), see [Emoji, GIFs and the list while you type](emoji-and-gifs.md). Then
  :name: → emoji, text emoticons → emoji on send (`:)` 🙂, not in code, off by default), the formatting preview, spellcheck,
  [keep drafts](#what-you-are-writing).
- **Message box buttons:** a picture of the box with the drawer open. Drag a button from one to the other or to another
  place, or click it for a menu (Move, Hide this button). **Buttons to show** under it: Add files, GIF, Emoji, Poll,
  Checklist, Formatting preview and Send (Send always shows on touch screens). Box height is the row after it; the text size
  in the box is in Accessibility → Text size.
- **The bar and the drawer** (like the hidden icons next to the Windows clock). The buttons right of the text (voice, GIF, emoji,
  video, poll, checklist, time, effect, the timer, send later, the preview, plugins and plugins' own buttons; not Add files
  and Send) sit either in the bar or in the drawer: the ^ button
  opens a small panel of icons above it (closes on a click outside, Esc, or after you pick one). Default: voice, GIF and emoji in
  the bar, the rest in the drawer; a plugin's button starts in the drawer. Drag icons between the two and to reorder, in the
  message box itself or in Settings → Chat box → Message box buttons (**Reset** puts them back). Without a mouse:
  right-click, Shift+F10 or the menu key on an icon (touch: hold it and let go) → Move to the bar / to the drawer / left /
  right, or Ctrl+Shift+arrows (← → move, ↑ into the drawer, ↓ into the bar); in the open drawer the arrows move between icons,
  in the settings too.
  On touch screens hold an icon to pick it up. A dot on ^ means a button in the drawer is on (a timer, a time to send, the
  formatting preview); its tooltip says which. A narrow window keeps as many bar icons as fit and puts the rest at the top
  of the drawer, without changing your layout. The thread panel uses the same layout. A switched-off button is in neither
  place. Stored as `chat.cbLay`, "bar ids|drawer ids" (`voice,gif,emoji|vid,poll,check,sheet,board,time,effect,dis,later,fmt,plugins`; plugins
  `pl:<id>`, server plugins `pl:s.<id>`; empty = the default), so it follows your account to your other devices.
- **Settings → Messages → Text** and **Links, files and effects:** formatting on/off (off: text as typed, links and @mentions
  still work), big emoji, name styles, video embeds
  (off: uploaded videos are plain files too), file previews, message effects.
- **Settings → Messages → Quick reactions:** Hive's six, the ones you use most, or your own six (click one to change it,
  drag it to move it, or Alt and an arrow key on it).
- Settings saved by an older Hive (which drops prefs it doesn't know) don't reset these: a synced save without `chat`
  (also `dmFrom` / `frFrom`) keeps this device's. Unknown keys inside `chat` from a newer Hive are kept.

## What you are writing

Every channel, thread and direct message has a draft of its own. It is what stands in the message box there, and it waits
there when you go somewhere else:

- the words, and the message they answer: also after a reload, on this device. (**Keep drafts per channel** off in Settings →
  Chat box: a draft ends when you go to another chat, and the ones that were kept are deleted.)
- an edit you haven't saved, the files you attached, and what you picked for the next message with ⏰, ✨ and ⏱: until a reload.

Nothing of it goes along into another chat, whichever box its chat is in: the main one, a thread's or the one
[beside](split-view.md). A message belongs to its chat from the moment you press Enter: when you go on to another channel
while a picture is still being made ready, it goes out where you wrote it. When it can't, Hive says why and has the way back
(**Go there**), or the words when that chat is gone (**Copy what you wrote**). What you write, attach, pick or answer after
Enter is for the message after it. **Esc** stops one that waits for its picture, and all of it stays in the box.

Code: `src/composer/drafts.js` (a draft and all that belongs to it), `boxes.js` (the three message boxes, and whose draft is in
each), `submit.js` (their keys, and Enter), `src/chat/sending.js` (it goes out). Tests: `tools/bench/flows/drafts.mjs`, and
`random.mjs`, which plays somebody who does all of this in any order and compares everything after each step.
