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

- the words, the message they answer, and what you picked for the next message with ⏰, ✨ and ⏱: also after a reload, on this
  device. With Hive open in two tabs both have the same draft, and once it is sent in one it is gone from the other.
  (**Keep drafts per channel** off in Settings → Chat box: a draft ends when you go to another chat, and the ones that were
  kept are deleted.)
- an edit you haven't saved, the files you attached and a [voice message](voice-messages.md): until a reload.

Nothing of it goes along into another chat, whichever box its chat is in: the main one, a thread's or the one
[beside](split-view.md). When you leave a server, its drafts go from this device too.

What you picked with ⏰, ✨ and ⏱ is for whatever goes out next in that chat: also a voice or video message, a GIF, a poll, a
checklist or an event, whose window says so (what it says when you open it counts, whatever you pick or send meanwhile). It is
said above the box when no button in sight shows it ("Your next message goes out today at 20:00 and comes with hearts"), with
**Take that off**.

When you may not write there any more in the middle of a sentence (a timeout, an announcement channel), your words stay, and a
line above the box says why and offers to copy them.

**Ctrl+Z** takes back what you typed or put in with a menu, a word
at a time, and only in this chat: what you wrote in another one, and what has gone out, doesn't come back into the box.

### After Enter

A message leaves the box as soon as you press Enter, also one with a big photo: it stands in the chat, faded, with
"Uploading…" and the names of its files. The box is free, and what you write, attach, pick or answer from then on is for the
next message. It goes out where you wrote it, wherever you are by then.

- **Cancel** beside the upload puts it back into the box, with all that belongs to it. When something else is in there by then it
  stays in the chat: "Not sent", with **Send** and **Delete**. What you wrote after it doesn't wait for it any longer. Once its
  files are up it is a message like any other.
- **A file that can't be sent**, one that is damaged for example, so that its location can't be taken out: before Enter it goes
  from the box, and Hive says why. After Enter the message waits, in red, for **Send without it** or **Delete**. One that takes
  very long to be read (it is still in somebody's cloud) doesn't hold up the messages after it.
- **An edit** shows its new words at once, faded until they are saved. If that fails, the old words are there again and the edit
  is back in the box.
- **It can't go any more**: you were timed out meanwhile, or the thread was closed. It says why, with **Retry** and **Delete**, and
  stays there until you do one of them, also after a reload. When you are somewhere else, a line at the bottom says so and has the
  way back (**Go there**), or, when that chat is gone, all that you wrote there and that isn't out (**Copy what you wrote**).
- **Slowmode** counts from what went out, not from a message that couldn't or that you called off.
- **No internet:** [it waits](outbox.md) and goes out by itself.
- **A command that couldn't be done** (`/warn`, `/unwarn`, `/rolepicker`): what you typed is in the box again.

Code: `src/composer/drafts.js` (a draft and all that belongs to it), `boxes.js` (the three message boxes, and whose draft is in
each), `submit.js` (their keys, and Enter), `undo.js` (Ctrl+Z), `src/chat/sending.js` and `delivery.js` (it goes out). Tests, in
`tools/bench/flows/`: `drafts.mjs` (before Enter), `enter.mjs` (after it), `unsent.mjs` (called off, refused, waiting), `kept.mjs` (Hive is thrown away, the
answer gets lost, two tabs), `undo.mjs`, `voice.mjs`, `boxes.mjs` (how the boxes look and how much room they take), and `random.mjs`, which plays somebody who does all of this in any order and compares
everything after each step. What they share is in `tools/bench/writing.mjs`.
