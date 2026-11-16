---
date: 2026-11-16
branch: checklist
base: 37d664b
commit: 3fc2e8e
merged: no   # the main session sets "<yyyy-mm-dd> into main" when it merges
task: "Checklist messages"
status: done
pc: work PC
---

# Checklist messages

## In short

You can now post a checklist in a channel, a thread or a DM, like Telegram's: a title and up to 30 items. Everyone who
can post there can tick and untick items, and each ticked item shows a small picture and the name of whoever ticked it
(hover for the time). The author and moderators (Manage messages) can add and remove items later. Everyone else can add
items too when "Anyone who can post here can add items" is on, which it is by default. Everyone sees the same list, also
after a reload, and older Hive versions show the items as plain text.

## What changed

- A **Checklist** button (☑ icon) in the message box, right after the Poll button, in channels, threads and DMs.
- A `/checklist [title]` slash command with a Tab-completion entry, like `/poll`.
- A **Create a checklist** dialog: title, items (1 to 30; Enter on the last item adds the next one; pasting several
  lines makes one item per line, with bullets like `-`, `1.`, `[ ]` stripped), and "Anyone who can post here can add
  items" (on by default).
- The checklist card in the message: tick boxes, ticked items crossed out with the ticker's avatar and name (hover:
  "Ticked by Bob · 01:10 PM"), items added later say who added them on hover, "2 of 4 done", **+ Add items** (a small
  dialog, one item per line), and an × per item to remove it (author and Manage messages only, shown on hover).
- Settings → Chat box → Message box: a **Checklist button** switch, like the Poll button's.
- Search: `has:checklist`.
- Forwarding a checklist sends it as text, as it is now (✅ ticked, ☐ not). Channel export (JSON and text) includes the
  items with who ticked them.
- MCP: `hive_read` (and the other tools that return messages) gives `checklist: {title, others_can_add, done, total,
  items}` and the message text as the list is now.

## Where to find it

From a fresh page load, in any channel, thread or DM where you can post:

- **Button:** the message box, the ☑ icon right of the poll (bar chart) icon → Create a checklist → Post checklist.
  - Hidden when the message box is narrow (small window, phone, the thread panel): it moves into the message box's ⋯
    menu as **Checklist**.
  - Hidden when Settings → Chat box → Message box → **Checklist button** is off (`/checklist` still works).
  - The thread composer has its own ☑ (or ⋯ → Checklist) when a thread is open.
- **Slash command:** type `/check`, Tab completes `/checklist`, type a title, Enter opens the same dialog with the title
  filled in.
- **Ticking:** click the box in front of an item on the card. The boxes are greyed out when you can't post there
  (timed out, rules not accepted, announcement channel, a closed thread, a blocked DM).
- **+ Add items:** at the bottom of the card, after "N of M done". Only shows for the author, for people with Manage
  messages, or for everyone when the list was posted with "Anyone who can post here can add items"; never when the list
  already has 30 items or you can't post there.
- **Remove an item:** hover the item, × at the right end. Only for the author and people with Manage messages.

All of this was checked after a reload in demo mode (two tabs, `?demo=alice` and `?demo=bob`).

## Design decisions

- **Modelled on polls.** The checklist is a normal message with a `cl` field and a plain-text `t`, so older apps show
  "☑️ title / ☐ item" lines and ignore the new events. Changes are `{k:"check"}` events in the same room, like poll
  votes, and every app replays them in row-id order, so a reload or a late joiner gets the same state.
- **One shared state per item, latest row wins** (like Telegram), not a tick per person: an item is done or not, and the
  card names the person who last ticked it. Unticking clears it, by anyone who can post.
- **Who may tick: anyone with Send messages** at that row (the gate checks it, as it does for messages), not React like
  poll votes, because the brief said "every member who can post in that channel".
- **Who may add items:** the author and Manage messages always. Others only when the author left "Anyone who can post
  here can add items" on. It is on by default because a checklist is usually a shared to-do list. A junk item is cheap to
  fix (the author or a moderator removes it), and an author who wants a fixed list turns the option off. The choice is
  part of the signed message, so nobody can change it later.
- **Removing items:** only the author and Manage messages (the same rule as deleting a message, `mayDelete`). No editing
  of item text: remove and add again.
- **Item keys can't collide:** the message's items are "0".."n-1", items added later are "<row id of the add>.<j>", so an
  add can't take over someone else's item key.
- **Judged when drawn, not when received:** check events are kept per message and evaluated against it on every draw,
  so it doesn't matter whether the message or its events load first (history pages, threads).
- **30 items at most** (Telegram's limit). Adds past 30 are ignored by everyone; a removal makes room again.
- **"Add items" is a dialog**, not an inline input, because the card is redrawn whenever someone ticks something and an
  inline input would lose what you were typing.
- **MCP:** `hive_read` didn't render polls, but a checklist's fallback text shows every item unticked forever, which
  would mislead an AI reading the channel, so the MCP renders checklists (read only, no tick tool).

## Code map

- `app.js` "5b. checklists" (after the poll section, before "6. YouTube and video embeds"):
  - `// >>> checklist rules` … `// <<< checklist rules`: `cleanChecklist`, `clText` (fallback text), `clNowText`,
    `clEvent` (one check row → what counts), `clState` (the list as it is now). `mcp/test.mjs` slices this block out.
  - `onCheck` (handleRow / handleThreadRow hook, keeps events in `box.checks`), `renderChecklist` (the card),
    `clSend`, `openChecklistDialog`, `openChecklistAdd`, `clLines` (paste / textarea → items), `clWhere`, `clMe`,
    `clCanPost`, `clItemsOf`.
- `app.js` small hooks: `gateEvent` (check needs Send messages), `BOT_NEED.check = "post"`, `handleRow` /
  `handleThreadRow` (`kind === "check"`), `msgExtras` (`msg.cl`), `renderMsgExtras` (draws the card), `adoptLocal`
  (redraws a checklist once its "sending" copy becomes the real message, so its buttons work), `forwardFlow`, the
  channel export, `SLASH` (`/checklist`), `CMP` / `wireMsgExtras` (the buttons), `CB_OVF` / `cbMoreLabel` (⋯ menu),
  `CHAT_DEF.bCheck` / `applyChat` / the Chat box settings switch, search (`SEARCH_HAS`, `msgHas`), the `checklist` UI
  icon (SVG and ☑️ in the Emoji look), `hiveTest` exports (demo only).
- `index.html`: `#checklistBtn`, `#tChecklistBtn`.
- `style.css`: `.checklist`, `.cl-*`, `.cl-dlg`, `.cb-no-check`.
- `mcp/hive-mcp.mjs`: a copy of the rules (exported `cleanChecklist`, `clText`, `clNowText`, `clEvent`, `clState`),
  `clView`, `toMsg` (`m.cl`), `buildChannel` (collects check events, `m.clItems`), `fmtMsg` (`checklist`, text),
  `gateRow` and `BOT_NEED` mirror the app.
- `mcp/test.mjs`: section 1g (rules, app.js vs module) and a `hive_read` check in section 2.
- `README.md` (Features, Chat box settings), `mcp/README.md` (the `checklist` field).

## Formats

The message (signed and sealed like every message):

```
{k:"msg", t:"☑️ <title>\n☐ <item>\n☐ <item>", cl:{t:"<title, ≤200>", i:["<item, ≤100>", … 1-30], open:true|false}}
```

Events about it, in the same room (the channel's, or the thread's), each signed and gated with Send messages:

```
{k:"check", ref:"<message row id>", i:"<item key>", on:true|false}   tick / untick (anyone who may post)
{k:"check", ref:"<message row id>", add:["<text>", … 1-10]}          add items (author, Manage messages, or anyone when open)
{k:"check", ref:"<message row id>", rm:["<item key>", …]}            remove items (author or Manage messages)
```

Item keys: "0".."n-1" for the message's items, "<row id of the add event>.<j>" for added ones. Rows about a later row
(ref ≥ own id), with bad keys or nothing to add are ignored. Disappearing messages, clearing a channel and view-once
apply to check events the same way as to votes (they carry `ref`).

MCP `hive_read` message field:

```
checklist: {title, others_can_add, done, total, items:[{key, text, done, by?, by_id?, at?, added_by?}]}
```

Chat box settings: `prefs.chat.bCheck` (boolean, default true).

## Tests

- `node mcp/test.mjs --offline`: 331 passed, 0 failed (6 new checks: 5 in 1g comparing app.js's rules with the module's
  on the same events, closed / open / full lists, plus the fallback text; 1 `hive_read` end-to-end check; "check" added
  to the bot settings cross-check).
- `node plugins/tests/check-sandbox.mjs --fix`: not run, the plugin sandbox runtime wasn't touched.
- Demo-tested by hand in the desktop app's built-in browser, `node tools/serve-dev.mjs 8811`, two tabs (`?demo=alice`
  owns the protected demo server Alpha, `?demo=bob` joined with an invite):
  - Alice: `/checklist` + Tab + title + Enter → dialog → 3 items → posted; the card appeared for both.
  - Bob ticked an item: Alice saw it ticked with Bob's avatar and name; hover text "Ticked by Bob · time".
  - Bob added two items with + Add items (one with a "- " bullet, stripped); both saw them, "Added by Bob" on hover.
  - Alice ticked one, removed one; Bob has no × buttons.
  - Reloaded both tabs: same ticks, names, items and counts.
  - Alice posted a second list from the ⋯ More menu → Checklist with "anyone can add" off, items pasted as 3 lines: Bob
    sees no + Add items. Bob then sent forged events from the console (an add and a removal he isn't allowed to make):
    both tabs ignored them; his tick counted.
  - Thread: a checklist posted from the thread composer, ticked by Bob, still ticked after his reload.
  - DM (Alice ↔ Bob): posted with `/checklist`, ticked by Bob, Alice saw it.
  - Chat box setting off → the button is hidden (`cb-no-check`), on → back. In a 1024 px window the button sits in the
    box; at 800 px it moves into ⋯.
- **Not tested:** a real older Hive version reading the new message (the fallback is the message text, so it shows as
  text, and older apps drop unknown event kinds); the phone layout; a group DM; an unowned (legacy) server by hand (the
  rules for it are in the 1g test); the Emoji icon look; a list near 30 items or the 12,000-character row limit by hand.

## Known limits and risks

- The thread name suggested for a thread on a checklist is its fallback text ("☑️ Trip packing ☐ Passport ☐ …"), like
  polls get "📊 question". It can be renamed in the dialog.
- Editing the checklist message only changes its fallback text (what older apps show), not the card.
- Older apps keep showing the items as first posted, unticked.
- In a server nobody owns (legacy), unsigned check rows from older tools count like unsigned poll votes do; owned
  servers and DMs only take signed ones.
- The console in the demo tabs showed "An unknown error occurred when fetching the script" on load; sw.js and the
  plugin registry answer 200 on the dev server, this branch doesn't touch either, so it looks like the browser pane's
  service worker, not this feature. Not investigated further.
- Touches shared spots other branches may also edit: `gateEvent`'s `need` line, `BOT_NEED`, `CHAT_DEF`, `CB_OVF`,
  `SLASH`, `CMP`, `msgExtras`, `renderMsgExtras`, `adoptLocal`, the search filters. Each change is one or two lines;
  expect small merge conflicts there.

## Follow-ups

- An MCP tool to tick items or add them (`hive_check`), if Claude should work on lists.
- A nicer default thread name for checklists (the title only).
- Maybe notify the author when someone ticks the last item.

## Ivo must do

- nothing (no SQL, no settings). Merge and deploy as usual.

## Commits

- `3fc2e8e` Checklist messages: tick/untick items, who ticked, add/remove items
- Worktree: `scratchpad/wt-checklist` of the delegating session (work PC), pushed: no, uncommitted files: none.
