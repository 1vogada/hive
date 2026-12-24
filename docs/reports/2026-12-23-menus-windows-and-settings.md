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
  passes after it (`tools/bench/flows/`).
- **Then four more**, for what would hurt most: updating from today's Hive with two devices or two tabs open, who may do
  what, what a stranger can send, and a fresh pair of eyes on every kind of screen. Some 110 changes came of it, most of them
  to faults that are older than this work. `flows/` has over 370 cases with more than 1,000 checks now.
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
- **Two tabs or two devices open at once** put each other's things back: settings, themes, folders, friends, notes, saved
  messages, reminders, a plugin that had been removed. A draft was lost. Each of them is put together piece by piece now, and
  a tab whose account was removed elsewhere stops and loads again.
- **One message that can't be read** hid everything after it, and one broken "I'm online" froze who is online. Only that one
  is left out now. A channel whose newest 200 rows show nothing opened empty.
- **A deleted message** came back when enough was sent about it, and its words stayed in the pins.
- **Someone you blocked** could still ring you and put their words in your inbox.
- **A computer with a wrong clock** couldn't join, write or make a server, and saw bans and timeouts end at another time than
  everybody else. The database's time counts now, and a clock that is far off is named as the reason.
- **Coming back** with an invite link after a kick, or after leaving without internet, didn't work.
- **A message that waited** for the internet or for a key went out also where its writer may not write any more.
- **On a phone**, back changed the channel behind what was open, or left Hive. It closes what is open first now, also a
  mouse's side button does. A message tapped in a side panel was hidden under it.
- **A view-once picture** was gone after a double click on its card.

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
- A browser that still has the page from before with today's code beside it would have stood still. The page asks for its
  files by a number now (`?v=`, [when to raise it](../../src/README.md)), and one that doesn't fit loads itself again.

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

## The third part: what was left

After those two were live, most of what stood under "Left" was done as well:

- **The messages with the keyboard** ([page](../shortcuts.md#hive-without-a-mouse)). A chat is one stop of Tab, ↑ ↓ go from
  message to message, Enter opens a message's menu, Esc goes back to the message box; F6 goes from one part of the window to the
  next. In every chat: threads, two side by side, notes. Typing with nothing selected goes into the message box. A screen
  reader says each message in one sentence, and new ones when they come. A drawn chat costs what it did before: a row says what
  it is only once the keys are on it.
- **Channel names in any alphabet**, by one rule for the app and the MCP server (`channelSlug` in `src/shared/basics.js`). Names
  that look the same are the same, and one that only looks like another one's, in letters of another alphabet, says so before
  it is taken. An older Hive that is still open somewhere shows such a name as dashes until it loads again.
- **`#`** brings up the server's channels while you type, and `#name` is a link in messages, polls, checklists and events, only
  for those who can see the channel ([page](../servers-and-channels.md#a-new-channel)).
- **Reminders set on another device** ring on this one within five minutes. The list of devices, which an open Hive asks for
  anyway, says when a reminder was last changed; only then the saved messages are looked at.
- **Undo** after items were taken off a checklist, with Ctrl+Z too. **A reply** to a message that isn't loaded yet finds it in the
  chat beside too. **Several places** can be picked with the keyboard alone. **Mute** says until when, also when it is the
  server that is muted.
- **The names** under a poll's answers, an event and a reaction are those the server knows, not what the voter's app says. My own
  nickname for someone stands everywhere I read them: in answers, pins, threads, notifications.

Then two agents that hadn't seen it went through it, one as somebody who uses it, one as somebody who wants to do harm. They
found about fifty things, and fixing them turned up more. Two others did the same with what had changed by then: 22 more. Two more
after those: 32, most of them small. Then one found that photos went out in the chat one had gone on to, and that led to the biggest
change of this part: how a message is written and sent. Two more looked only at that: 35 points. One at what happens to a message
after Enter: 20. The last one only at how it gets to the server, and what can go wrong there: 16. Much of all this is older than this
work:

- **Letters in the wrong chat.** When a channel was deleted or hidden from me while I wrote in it, the rest of the sentence went
  into the channel that opened instead, and Enter sent it there. The same with a thread, the chat beside, a window. Now it goes
  nowhere, Hive says what happened and offers to copy what was written, of all the chats that went with it
  ([the rules](../shortcuts.md#the-messages)). A chat that loads slowly no longer takes the keys back from where they went
  meanwhile. A picture that is pasted follows the same rules. One module decides which box takes the letters
  (`src/chat/type-on.js`), and one sends from all three of them (`src/composer/submit.js`): Enter, Esc, ↑, attached files and a
  message that was refused are the same in the channel, a thread and the chat beside.
- **What one is writing, in the wrong chat.** A message box had things of its own: the reply or the edit that was on, the attached
  files, when the next message goes out, its effect, its timer. So files went out with the next message in another channel, an
  edit that wasn't finished was a new message after a look at Home, and a line meant to go out tomorrow took its time along into
  another chat. All of it belongs to the chat now, as the words did before: one draft for each
  (`src/composer/drafts.js`), and three boxes that show the draft of the chat that is in them (`src/composer/boxes.js`).
  What was picked for the next message is said in words above the box when no button in sight shows it, and is kept over a reload.
  [How it works](../chat-box-settings.md#what-you-are-writing).
- **Enter, and on with the next one.** Enter right after picking a big photo sent the words alone, and the photo stayed in the box. A
  message leaves the box at once now, with files that are still being made ready, and stands in the chat until they are up;
  **Cancel** beside them puts all of it back. An edit shows its new words before they are saved. What can't
  go any more (timed out meanwhile, a closed thread, slowmode, a file that can't be sent) says why where one is by then, and nothing
  that was written is lost ([after Enter](../chat-box-settings.md#after-enter)).
- **What couldn't go out** could get lost: called off while something else was in the box, in red when the page was reloaded, waiting
  when its channel was deleted. Now it stays in its chat, with **Send** and **Delete**, until one does something about it, and when the
  chat goes away its words can be copied with the rest ([page](../outbox.md)). A file that is never read (it is still in somebody's
  cloud) held up every message after it, in every chat, and Hive said it waited for the internet. A message that never went out
  counted for the slowmode, and one in red with a timer disappeared while nobody had got it.
- **What was just on its way.** A phone that throws Hive away while another app is in front lost the message that was going out. It is
  written down now as soon as Hive is put away. One whose answer got lost was sent a second time by **Retry**, and when it was deleted
  here everybody else still had it: now Hive looks for it first, and deletes it for everyone. A server that was down counted as a no
  ("error code: 524") instead of something to wait for. A photo in an open channel that was encrypted just then was left out by every
  Hive, a message in a thread waited until somebody opened its channel, a poll that is open for an hour was closed when it had
  waited for two, and what was typed as `/warn` was gone when it couldn't be done.
- **Without a connection Hive froze** as soon as a thread's bar was on screen: that couldn't be loaded, so the bar was drawn once more,
  which loaded it again, without end. And a channel that couldn't be loaded said "This is the start". It says "Couldn't load the
  messages" now, has **Try again**, and comes by itself when Hive is connected again. The same for a thread, a forum, the chat beside
  and a search ([page](../outbox.md#a-chat-that-couldnt-be-loaded), `src/chat/loading.js`).
- **When it goes out, its effect, its timer** counted for words only. A poll or a GIF picked for tomorrow went out at once. They count
  for whatever goes out next in that chat now, and the windows for it say so ([page](../send-later.md)).
- **Two tabs** had a draft each for the same chat: what was sent in one still stood in the other's box, and went out a second time.
  They have the same one now, as it is typed.
- **On a stage:** when a host moved somebody to the audience in the moment their microphone or camera went on, it stayed on, with no
  button to switch it off. Nobody could hear or see it, but the browser went on recording. It goes off again now.
- **Ctrl+Z** brought back what had been in the box of another chat, or what had just been sent. Every chat has its own history now
  (`src/composer/undo.js`).
- **A voice message** was gone after a look at another channel. It waits in its chat now, and the microphone is never on without its
  panel in sight ([page](../voice-messages.md)).
- **A low window or a narrow pane** left no room for one's own words: a reply, files, the list while one types and what was picked took
  it all. The box keeps two lines, and the rest scrolls or folds.
- **The chat beside** has the commands that make a message (`/me`, `/later 1h`, `/effect hearts`, the server's own ones), says what
  was picked for the next one, and its age warning looks like the one in the main chat.
- **A moderator deletes the message I am answering or editing:** the answer isn't one any more, and the words of the edit can be
  copied. They were stuck in the box before.
- **The log of who changed what.** Somebody with a changed app could make a ban, a role change or a deleted channel that every
  Hive carried out but that had no line in the audit log, and after a reload old verdicts turned round. Every change has its
  line now.
- **A server's key.** A member could hand somebody a key that isn't one, and that person could neither read nor write any
  more.
- **A role that came with an invite** was gone, for everybody who opened Hive after that, once the invite had ended: the database
  deleted the invite's row at its end. (Invites made before this keep that, see "Left".)
- **A ban** ended only the open invites among a server's newest 200, one after the other, by whoever banned. Whoever was banned
  could come back with an older one, with one they had made the settings log call used up, or when Hive was closed right after the
  ban. Now the ban itself ends every invite there is, for every Hive ([how](../invites.md#when-a-link-ends)). In a server that has
  had hundreds of links, people who ask to join show up at once now, not after 12 seconds.
- **One broken invite or key**, from a changed app, kept everybody out who asked to join and stopped the next key change.
- **Age-restricted channels** showed what came in below their warning before one had clicked Continue, and counted it as read.
  Their words and the names of their threads also stood in notifications, the Inbox, My tasks, the calendar, the search, the
  pins, the list of threads, Ctrl+K, on Home, in saved messages, reminders and exports. Nothing of them shows anywhere before
  Continue now, and Go back leads to where one was ([page](../age-restricted.md)).
- **My private nickname for someone** went out with marked words that I quoted, into an exported conversation and to plugins. A
  quote of a hidden spoiler gave it away. Marked words are only what the message says now: not "✓ Sent", "Show more" or who is
  coming, a table with its columns, and all of it when several messages are marked.
- **A forward** could say it was from #announcements and somebody else's. It names the channel and the author it is really from.
  A link whose words are #design, "see @Alice" or anything else that looks like a link of Hive's own shows its address beside
  them.
- **Somebody who calls themselves "You"** has their #tag beside it wherever "You" is me.
- **A checklist or a poll** with thousands of changes by one person stopped counting those of the others. Votes sent after a
  poll's end could push out the one that counted, for whoever opened Hive later.
- **Edit** isn't offered on a poll, a checklist or a game any more: it changed words that nobody sees.
- **What I read further up** moved when something above it changed. A GIF that can't load left an empty message. "@Bob's" opened
  nothing. An invite that ends at no time there is broke the pages it stands on.

**Claude and other bots** ([mcp/README.md](../../mcp/README.md)) had rules of their own for what counts, and those had drifted from
the app's: a member with a changed app could write to Claude where no person saw it, or make it follow another server than people
have. Both run the same code now, for the settings events ([`gov-check.js`](../../src/shared/gov-check.js)), the messages
([`rows.js`](../../src/shared/rows.js)) and what stands in them ([`messages.js`](../../src/shared/messages.js)), and a test plays the
same events to both and compares. Beyond that:

- One broken message made `hive_read` and the waiting for messages fail for the whole channel. Only that one is left out now.
- What every Hive would leave out (too soon for a slowmode, a message in a forum) isn't sent, and the answer says why.
- A channel, role, category or member is looked up by its name first. When a name and an id lead to different things, the answer
  lists both and nothing is done.
- Who did something is the name the server knows, with the id beside it.

**Checked:** `tools/bench/flows.mjs` has over 1,800 checks now (`keys`, `others`, `drafts`, `enter`, `unsent`, `kept`, `loading`, `undo`, `voice` and `boxes` are new); a
new case has to fail on the code from before its fix. `flows/random.mjs` plays somebody who does everything around a message box in any order
(over 40 things, from words and files that take a while to another tab), while somebody else deletes, hides, closes and throws out, and the
connection comes and goes. After each step it compares every box and the messages of every chat with what should be there. It found twelve
faults that nobody had thought of. The MCP server's own tests: 521. What decides who may do what was read once more against the code from before,
function by function. `tools/bench/update.mjs` plays the update itself: what somebody has in the old Hive (drafts, messages that wait, a
reminder, settings) is still there in the new one, and people of whom some still have the old one open get everything from each other.

## Left

- Opening a window or a sheet makes the browser work out the look of the whole page once more: 8 ms on a computer, some 30 ms
  on a phone four times slower. That comes with the browser's own dialogs, which keep the keyboard inside the window.
- A formula of nearly 5,000 braces inside each other takes over two seconds to draw.
- Whoever comes back after leaving, a kick or a ban has all their roles again. A kick or a ban leaves their messages.
- An invite with a role and an end that was made before this still goes from the database when it ends, and the role with it, also
  for those who joined with it. Give them the role by hand, or make a new link.
- A browser that still runs an older Hive can put an old name back in a server that is new to it.
