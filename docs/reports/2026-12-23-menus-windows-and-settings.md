# Every other window, settings page and picker (23 Dec 2026)

Ivo: "ok good proof of concept on hive, but now i want all menus, to be fully fledged out, redisgined to be as best and
modular as possible as well, just make the best possible thing ever". Read as: every menu surface of the app, made of
shared parts. [The first part](2026-12-22-menus.md) brought the parts (`src/kit/`), all right-click menus, the question
windows and the side panels. This is the rest: the other windows (there are over a hundred), the 40 settings pages with the
pages inside them, the list that comes up while you type, the emoji and GIF pickers, and the buttons on top of a channel.

How to build with it: [menu-style.md](../menu-style.md). What people see: [What's new](../whats-new.md), and
[Where settings are](../settings.md).

## How it was done

- **The parts first.** The kit grew by what the windows needed: choosing people, roles, channels and anything else from one
  list with a search (`choose.js`), days, times and "for how long" (`when.js`), points, steps, how far something is, files,
  pictures, notes, facts, long lists that draw only what is in view.
- **Then the windows and pages**, side by side in eight shares: a server's own pages; people, roles and bans; channels,
  forums and invites; plugins, bots and AI keys; your account and profile; looks, themes and keys; what opens from the
  message box and from a message; signing in, Home, friends and notes. After them the pickers and the list while you type,
  and the top of a channel. Each window was thought through again (what is it for, what comes first, what goes behind a
  "?"), with everything it could do before.
- **Then ten reviews** by agents that hadn't seen the work: people, servers, channels, plugins and bots, accounts and direct
  messages, message tools, settings, keyboard and screen reader, look, security. About 130 findings, each with a script or a
  picture that shows it.
- **Then the fixes**, ten branches at once. A fault that people could meet became a case that fails before its fix and
  passes after it (`tools/bench/flows/`, over 240 cases with more than 600 checks).
- **Last the old parts out:** 24 builders of rows, cards and windows and some 130 style rules that nothing uses any more. The
  computed look of 78 windows and pages, on a computer and a phone, is the same before and after.

## What is new, and where

- **Everywhere:** one look for every page and window, the "?" beside a name for the long story, a save bar that shows only
  while something isn't saved, sheets on a phone, a reason beside the button when something didn't work.
- **While you type** ([page](../emoji-and-gifs.md)): one list for commands, names and emoji, also in threads and in the second
  chat; new emoji and GIF pickers.
- **Top of a channel** ([page](../menus.md)): the buttons in your own order, a ⋯ for what has no room. The name is always
  readable; on a phone the row ran off the edge before.
- **Server settings:** the server's card while you change it; several emoji or sounds at once; a sample beside badges,
  commands, the welcome screen and the privacy pages; statistics as charts; a page for each role; members to filter; a log
  that can be searched; requests to join answered together ([roles and members](../roles-and-members.md)).
- **Channel settings:** who can open a channel, picked by role and person, with the list of who that is and why; what one
  role or person may do there; a new channel that is private from the start; a window for new posts with drafts
  ([servers and channels](../servers-and-channels.md)).
- **Settings:** the theme editor as a page with a preview, undo and how readable the theme is; the message box's buttons
  dragged in a picture of it; keybinds that can be searched and taken over; an AI key that can be tried; your card beside your
  profile; pictures cut to size.
- **Messages:** forward to five places at once; a reminder on a saved message; other words for a scheduled one; export with how
  far it is and a stop; the picture editor and the whiteboard with zoom and the same tools; tables and formulas that open
  again.
- **Plugins and bots:** a page for each, one window to find them, one list of what they may do; a bot's request as a card
  with what is there now.
- **People:** a page for friends, a profile card with the servers in common, folders, Ctrl+K for people, settings and what the
  menus can do.

## What was found and fixed

Older than this work:

- **Settings between devices.** A device that woke up with old settings, or was changed offline, put all of them over newer
  ones on the account, also who may write to you. Now only what was changed on a device counts, for that one setting
  (`src/settings/merge.js`).
- **Your name on a new device.** Signing in somewhere new put the username in the place of your name and took your profile
  away, in every server. Now a device says who you are only when you changed it there, and the newest change counts
  ([accounts](../accounts.md)).
- **Leaving a server** put you back in its member list right after, in a protected one also on the list of who gets its key,
  and your other devices stayed in it. Now they leave it too.
- **A copy of a private channel** was open to everyone when whoever made it wasn't allowed one of the things that are denied
  there.
- **Saving a role** put back what someone else had changed in it meanwhile, or a role they had deleted.
- **Approving a bot's request** that someone else had just turned down still carried it out.
- **Hidden notes** opened although the window for their password had been closed.
- A saved message was lost when Saved was opened at once; a poll, an event, a draft or a GIF hung at "sending" where one may
  not write; being signed out from elsewhere said nothing.
- **Right after joining** a protected server, what someone wrote in the first seconds failed: nobody had handed them the
  channel's key yet. It waits for the key now and then sends itself, and the channel says why it looks empty
  ([waiting messages](../outbox.md)).
- **A timeout, a block or a closed thread** left a thread's message box as it was: open where nothing arrived, or locked
  after it was over. A tick in a checklist and a move in a game followed other rules than a message. One rule for all now
  (`postNo`, `lockNo` in `src/chat/extras.js`).
- **A new post in a forum** and a forwarded message didn't ring people who have Hive closed.
- Dropping a file beside the message box made the browser leave Hive and open the file.

New in this work, and gone before it went live:

- "Clear all" on a channel's permissions opened a private channel to everyone at once. Whatever lets more people into a
  private channel now asks first, and says who.
- Two people on the same page undid each other: Access, a badge, a command, the welcome screen, a bot, a server's plugin.
  Save now sends only what was changed on the page.
- A link for one person was handed to the next one too. Giving a badge to many people stopped half-way at the database's
  speed limit. "Cancel" of a new server didn't cancel it.
- A plugin that had left the list froze Settings → Plugins, and a member could freeze the edit history window. A plugin's
  entry in a menu could pass for one of Hive's own.
- "Saved", "Copied" and "Done" were said when it wasn't so. Enter on a switch pressed the window's main button. After
  "see you at :30" Enter put a clock there instead of sending.
- Words, icons and edges were too faint in some themes, some places couldn't be reached with the keyboard or weren't said by
  a screen reader, and side panels had no size on Home.

Decided once for all pages, in the guide: the button that makes something stands in the middle of an empty list, and beside the
title once there is one; deleting is one red row at the very end of a page; a window with nothing to save has only its ✕.

## Checked

- `tools/bench/menus.mjs` (every kind of menu with the mouse, the keyboard and touch, every window and every settings page on a
  computer and a phone: nothing too wide, every control named, what the settings search promises is there),
  `tools/bench/pickers.mjs`, `tools/bench/flows.mjs`, `tools/bench/contrast.mjs` (new: text 4.5:1, icons and edges 3:1, in all
  23 themes).
- **Security:** the encryption, the signatures, the rules in `src/shared/`, the check of every incoming row and the MCP server
  are the code from before. 327 rows from a member without rights, many made to look like the owner's, changed nothing but that
  member's own name, nickname and bot mark (tried again after the fixes), and no markup or script got into a page. The plugin
  attack suite: 554 checks pass, none fails ([how it is run](../../PLUGINS.md)).
- The Node tests, except claude-bot's "a killed bot process", which fails on main in a cloud container too.
- `tools/bench/flows/news.mjs` walks every way named in the new entries of What's new, and clicks every "Show me" as an
  owner, as a member without rights and as someone new, on a computer and a phone.

Not tried: real phones, Firefox and Safari, a real screen reader, the real database, calls between real accounts,
notifications while Hive is closed.

## Left

- Opening a window or a sheet makes the browser work out the look of the whole page once more: 8 ms on a computer, some 30 ms
  on a phone four times slower. That comes with the browser's own dialogs, which keep the keyboard inside the window.
- A formula of nearly 5,000 braces inside each other takes over two seconds to draw.
- The names under a poll's answers and reactions are the ones the voters' own apps sent, as before.
