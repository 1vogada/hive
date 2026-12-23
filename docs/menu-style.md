# Building menus, windows, settings and panels

Every menu, pop-up window, settings page and side panel in Hive is put together from one set of parts, `src/kit/`. A new
feature says **what** its menu or window holds; the kit decides how that looks and behaves on a computer and on a phone,
with a mouse, a keyboard and a screen reader, in all themes. So a change to a part changes it everywhere, and nothing has
to be styled again. The comment at the top of each file lists every option; this page says which part to take.

| You want | Take | File |
|---|---|---|
| An entry in the menu of a message, channel, server, person... | `menuAdd(kind, section, {id, name, icon, make})` | `kit/menu-parts.js` |
| A menu under a button | `openMenu(button, () => [...])` | `kit/menu.js`, what it can hold: `kit/menu-rows.js` |
| A button on top of a channel | `menuAdd("top", "main", {id, btn, name, icon, when, run})` | `ui/top-bar.js` |
| A question ("Delete it?"), one text to type | `confirmBox({...})`, `ask({...})` | `ui/dialogs.js` |
| Any other window | `dialogBox({title, icon, body, acts})` | `kit/dialog.js` |
| Something to fill in or to set | `fmGroup`, `fmSwitch`, `fmSelect`, `fmField`, `fmPick`... | `kit/form.js` |
| One or several out of a longer list (a person, a role, a channel) | `fmChoose({items: personItems(s)})`, in a window of its own: `pickBox({...})` | `kit/choose.js`, the items: `ui/choosers.js` |
| An emoji, allow or deny, a list of short words | `fmEmoji`, `fmTri`, `fmWords` | `kit/choose.js` |
| An emoji outside of a form | `openEmojiPicker(button, {title, pick})` | `ui/emoji-picker.js` |
| A day, a time, "in 1 hour", "for 7 days" | `fmDate`, `fmTime`, `fmWhen`, `fmAmount`, `calMonth` | `kit/when.js` |
| Files to add: dropped, pasted or chosen | `fmFiles({label, accept, add})` | `kit/form.js` |
| Rows of people, servers, files, things with a ⋯ | `lsList`, `lsRow`, `lsFind`, `lsTabs`, `lsEmpty`... | `kit/list.js` |
| A list beside the chat | `sidePanel(kind, {title, icon, btn, draw})` | `kit/panel.js` |
| A page in User, Server or Channel settings | an entry in `US_TABS`, `SRV_TABS`, `CH_TABS` + the form parts | `settings/frame.js` |
| Something else that floats by a button | `openPop(button, () => element, {label})`; `fill` when it has its own search box and scrolls by itself, `stay` and `back` when something is typed in it | `kit/menu.js` |
| A chat of its own (messages with a box under them) | `wireChat(log, box, "What it is called")`: its rows get the keys of every chat | `chat/row-keys.js` |
| A name, a quote or a piece of a line that can be clicked, where a button would break the text | `actsAs("link", el)` or `actsAs("button", el)`: the Tab key, Enter and a screen reader know it then | `kit/el.js` |
| Something to offer while someone writes a message | a view for the one list above the box: `slashView`, `mentionView`, `channelView`, `emojiView` are four | `composer/suggest.js` |

Never build one of these by hand, and never a second version of a part: when something is missing, add it to the part, so
everyone gets it. Styles are in `src/css/kit-*.css`; a feature's own stylesheet only has what no part has (the grid of a
calendar, the board of a game).

## Menus

```js
menuAdd(["channel", "dm"], "share", { id: "export", name: "Export messages…", short: "Export", icon: "download", at: 30,
  make: ({ s, chId }) => mayExport(s, chId) && { run: () => exportFlow(s, chId) } });
```

- The entry lives in the feature's own module. `make` gives back what differs from the name and icon, or nothing when it
  doesn't belong in the menu right now. Kinds: message, channel, category, thread, server, member, friend, me, and dm (also
  a group chat's: `make` gets `one: true` between two people).
- Sections (in this order): `main`, `notify`, `org`, `edit`, `share`, `plugin`, `mod`, `danger`. Red entries go in
  `danger`. `at` is the place in the section, in steps of ten. `plugin` is only for what plugins add (`plEntry` in
  plugins/parts.js): it always has its heading, and each entry says whose it is (`by`).
- `short` is the name on a tile: one word, for the quick buttons on top.
- It then shows up in Settings → Menus by itself, where people hide it, move it or make it a quick button
  ([menus.md](menus.md)).
- A choice that is on or off is a switch (`on`, `set`) in the menu, not "Turn on ..." / "Turn off ...". One of a few is
  `picked` in a submenu, or `seg` when the words are short.
- An entry says what it does: "Rename channel", "Delete channel". Nearly all of them open or ask something, so that needs no
  "…"; it is only there where the name alone sounds as if it happened at once ("Forward…", "Export messages…").

### A button on top of a channel

```js
menuAdd("top", "main", { id: "notes", btn: "notesBtn", name: "Notes", icon: "file-text", at: 75, pop: "menu", when: ({ c }) => !!c, run: (b) => notesMenu(b) });
```

- Never put one there by hand: the row is one list (`src/ui/top-bar.js`, which lists every option). It measures what fits, and
  what doesn't goes into the ⋯, also on a phone. People choose the order and what is only in the ⋯
  ([menus.md](menus.md#the-buttons-on-top-of-a-channel)).
- Its number: `count(x)`, or `topBarNum("notes", n)` whenever it is another one, with `mark: "count"` or `"dot"`. While the
  button is in the ⋯ it shows there.
- What the button opens gets the button (`openMenu(b, ...)`, `sidePanel("notes", { btn: b })`), and opens at the ⋯ by itself
  while the button is in it (`spotOf`, kit/float.js). Never place something by the button's own box.
- Code may click a button at any time, also one that isn't on the screen: `$("notesBtn").click()`.

## Windows

```js
const w = dialogBox({ id: "dlgEvent", title: "Plan an event", icon: "calendar", size: "md", guard: true,
  body: [name = fmField({ label: "What", max: 100 }), when = fmField({ label: "When", type: "datetime-local" })],
  acts: [{ label: "Cancel", close: true }, { label: "Post event", primary: true, run: () => post(name, when), fb: { busy: "Posting…", done: "Posted" } }] });
```

- A window always has a title, an icon and ✕. `sub` is one line under the title, not a paragraph.
- `run` gives back a promise: the button shows that it is busy, then the window closes; when it fails the reason shows
  next to the buttons and nothing typed is lost. Never close first and show a toast when it went wrong.
- `false` from `run` keeps it open: say why at the field (`name.err("Give it a name")`).
- Cancel on the left, the main button last. The main button says what it does ("Rename", never "OK" or "Submit") and has no
  icon. Something new to keep is made with "Create"; "Post" is for what goes into the chat at once. Red only for what takes
  something away.
- `off: "why"` greys a button out, and shows the reason beside it when someone tries; `w.ready(on, why)` changes that while
  they fill it in.
- While a button works, the others are grey; Cancel and ✕ always go. One that has a point just then ("Stop", "Hide") gets
  `stop: true`.
- Enter in a text box presses the main button; on a switch or a tick box it doesn't. An Enter that is still held when a
  window comes up doesn't answer it.
- `guard: true` where someone writes more than a line: Esc asks once more.
- Better still, keep what was written for the next time (a new post in a forum does): then nothing has to ask, ✕ is the way
  out, and no Cancel is needed. A long text that may be pasted takes `over: true`, so nothing of it is cut off silently.
- A window that shows something in the middle of its work gets `fmProgress`, not a line of text that changes.
- What isn't typed (a drawing, a recording) is guarded too: `guard: () => "Your recording isn't sent."`, or `""` while nothing
  would be lost. Then ✕ and Cancel ask once more as well.
- A window about a message or a task has it on top as it was written: `msgQuote(s, m)`, or `fmQuote`.
- Something to draw on (a picture, a board) is `drawView` with `drawBar` (`src/composer/drawing.js`) in a `full` window with
  `cls: "dr-dlg"`: the tools, their keys, zoom and fingers are the same everywhere.
- Several steps are one window: `w.set({ title, body, acts, back, step: [2, 3], dir: 1 })`.
- Nothing to save in it: no buttons at the bottom, ✕ is the way out. Only when someone has to have read it: one primary
  button that says so ("I understand").
- Sizes: `sm` a question, `md` a form, `lg` a list with a lot in it, `xl` and `full` an editor.
- A window about something you clicked can sit next to it: `at`.

## Settings pages

- A page is a few `fmGroup` cards with a title each. A row says what it is, with at most one short line under it. What
  needs more words goes behind the small "?" (`more`). No paragraphs between the cards.
- On or off: `fmSwitch`. One of a few: `fmPick` (as cards with a picture or icon when there are up to four, as rows when
  each needs a line of explanation, `seg` for two or three short words), or `fmSelect` for more. Any of a few: `fmTicks`.
  A number with a feel to it: `fmSlider`, with `def` for the way back.
- What is chosen by how it looks (a theme, a background, a layout): `fmPick` with `look: "pics"`, a picture across the top
  of each card. An option of one's own gets `menu`: a ⋯ on its card and the same on a right-click.
- A colour: `fmColor`, with a few to click (`palette`), its `#code` (`hex`), or one that follows another until someone picks
  their own (`auto: "Same as the accent"`). Keys to press: `fmKeys(["Ctrl", "K"])`.
- One of more than six, or of things that come and go (people, roles, channels, places): `fmChoose`. It looks like a
  drop-down and opens a list with pictures and a search box (a click, Enter, ↑ or ↓). Never a plain `<select>` of names.
- For how long, until when: `fmWhen` (a moment: "1 hour", "Tomorrow morning", a day and a time of your own) or `fmAmount`
  (a length or a number). A moment is written with `whenText(ms)` and a day with `dayText("2026-12-24")`, everywhere.
- What only matters while a switch is on is its `sub`, one step in, and only there while it is on.
- `off: "why"` greys a row out and says why. Hide a row only when it could never apply to this person.
- Switches, choices and sliders work at once. Text and pictures are saved together: `saveBar(button, {discard})` comes up
  at the bottom of the page when something changed, and leaving the page asks once more.
- The page's name, icon and lead line are in its `US_TABS` / `SRV_TABS` / `CH_TABS` entry; the page itself doesn't repeat
  them. `tools: () => [fmBtn(...)]` are buttons beside the title ("New role"). `sub(id)` is a page inside the page (one
  role, one menu) with its own title and a way back; `wide: true` gives an editor with its preview beside it more room.
- What a feature does, when that needs explaining once: `fmPoints` (three or four short points with an icon each) behind
  `fmMore`, or under the switch that turns it on. Not a paragraph.
- A page that is one list (roles, bans, bots, badges): the list first, "New ..." as a tool in the header, and each thing
  on a page of its own (`sub`) or in a window. No card that only says what the page is for: that is the lead line.
- A part that changes with a switch is `fmLive((again) => fmGroup(...))`: call `again()`; the focus stays.
- News from others draws a page again, but not while something on it isn't saved. A switch that works at once shows the news
  then too when it is in a `frameLive((again) => fmGroup(...))` (settings/frame.js). Save puts only what was changed on the
  page into what is saved by now, so that nobody's change is undone.
- Nothing here yet: `lsEmpty` with an icon, what belongs here, and a button that makes the first one.
- Every setting needs an entry in the settings search (`src/settings/search.js`), by its exact title, with `when` for what
  isn't there for everyone.
- New settings start off, or as Hive was before; nothing is picked for someone by their device.

## Lists and side panels

- `lsRow` / `lsList` for rows: a picture or an icon, a title, a quieter line, badges, a value, small buttons, a ⋯ menu.
  `run` makes the whole row a button. `lsPick` is a searchable list to pick from (one, or several with `on`), with arrow
  keys; where several can be picked, Enter ticks the marked one and so does Space while the search box is empty, and what was
  typed is marked then, so that the next word takes its place. `lsSort` lets rows be dragged, also with the keyboard, `lsSlots` does the same for small tiles (six emoji, the
  colours of a gradient). `lsLines` is a list of short texts to type.
- `sidePanel` with `pnItem` for messages, tasks, events: who, where, when, the text, badges, and small buttons that show
  up with the mouse. `draw` is called again with `p.draw()`; it keeps the scroll place and the focus.
- Names are sorted with `nameOrder` (kit/list.js): "Room 2" before "Room 10".
- On its way: `lsWait()`. Never an empty box.

## The same everywhere

What was decided once, so that no page or window has to choose again. The parts do most of it.

- **An empty list** shows its picture, one line about what belongs here, and the button that makes the first one: a main
  button of the normal size. The page's header has no button then; with one entry or more it stands there, and nowhere
  else. A settings page gives it once: as `tools` in its entry, and `tools: true` in the list's `empty`.
- **"New ..." in a page's header** is a main button. ("Ban someone…" isn't: nobody has to be tempted.)
- **Deleting a thing for good** is one row at the very end of its page, red, with an arrow and no button in it:
  `fmGroup({}, fmRow({ icon: "trash", tone: "danger", title: "Delete role…", desc: "What goes with it.", go: () => ... }))`.
- **Buttons on a page** have the normal size. The small one is only where the kit puts it: beside a card's title, in a note,
  under a picture. What opens another page is a row with an arrow, not a button.
- **A window with nothing to save** has no buttons at the bottom, only its ✕.
- **"…"** at the end of a button or a row says that it asks or opens something first ("Change password…").
- **Two in a row or more**: a button in a list says whose it is ("Delete: Moderator"). The kit does that for the small
  buttons of rows, fields and panels; a button of your own takes `aria`.
- **People** are shown with their #tag wherever someone picks one (`personItems`), so that two with the same name can be told
  apart. Where I am "You" beside other people's names, `youOr` gives somebody else by that name their #tag too. A name on the
  screen is `dispName(s, uid)`, and the one over a message `saidBy(s, m)`: they know my own nickname for someone and don't
  believe what an unsigned message says about its sender. `srvName` is for what leaves this device (all four in
  `people/profiles.js`). What people wrote (a name, a role, a channel, an answer) goes into a title, a pill or a choice as an element,
  `mkEl("span", { text: name })`: in plain words the kit turns a glyph at the start into one of Hive's icons.
- **What plugins add** to a menu stands under a small heading "Plugins", with the plugin's own icon (or the puzzle piece)
  and "Plugin: its name" under it, so that nobody takes it for Hive's.
- **May I write here?** `postNo(s, t, chId)` gives the reason why not for a message, `lockNo(s, t, chId)` for anything else that
  makes a row of mine (a tick, a move in a game), both in `src/chat/extras.js`; "" means yes. The text goes into the
  disabled button or the line where the box was. In a handler of a row that is just coming in, ask what is so now with
  `asNow(s, fn)`: `can()` answers as of that row there.
- **Leaving a settings page** with something unsaved on it asks first, also when a link inside the settings leads away
  (`srvGo`, `usGo`). `{ sure: true }` skips the question: for when the page saved or deleted what was open on it.
- **"Saved"** is only said by a button that has saved: when `run` gives back a promise that comes to nothing, the button says
  nothing, unless it has words for it (`fb: { done: "Sent" }`).

## The look

Everything uses the theme's own colours, so a custom theme gets it too. The tokens are at the top of `src/css/base.css`.

| Part | How it looks |
|---|---|
| Button | `--btn` fill, `--btn-line` edge, 34 px high; `primary` for the main one, `ghost` for Cancel, red only for what takes something away |
| Text field, drop-down | `--field` fill, `--ctl-line` edge (3:1 or more in every theme); a `<select>` and `fmChoose` look the same |
| Card | `--card` fill, `--line` edge, corners `--r-lg`, a hairline between its rows (in a window `--line` is `--hair`) |
| Menus, windows, panels | `--panel` fill, `--btn-line` edge, `--menu-shadow`; corners: a menu `--r-pop`, a window 16, a sheet on a phone 20 |
| Quiet words | `--muted`; on a fill of their own (a pill, a chosen row) `--muted-on`, a step nearer to the text. Never `opacity` |
| Row under the mouse, pressed | `--row-on`, `--row-press`; the picked one is tinted with the accent |
| The accent | `--accent` for what is filled with it; words, icons, the edge of what is chosen and the ring of what has the focus are `--link`: the same colour, moved towards the text until it can be read (somebody's own theme may have an accent nearly as light or as dark as the page) |
| More contrast (the theme High contrast, or the device asks for it) | the same tokens, stronger, and a line where there is only a fill otherwise: a search box `--find-line`, the current row `--row-line`, the chosen segment `--seg-edge` |
| Text sizes | window title 17, page title 22, body 15, row 14, helper 13, caption 12 (`--fs-*`); headings in sentence case |
| Corners | small 6, controls 8, cards 12, what floats 14 (`--r-*`); pills 999 px |

`node tools/check.mjs` refuses a plain `font-size: 13px` or `border-radius: 8px` in these stylesheets: use the token.
Messages, the message box and the lists of channels and members keep their own sizes (they follow the message text size
and the theme).

**Icons** come from `src/ui/icons.js` (`icon: "bell"`), never an emoji in a menu, a button or a heading. An icon on every
row of a card, or on none of them.

**Words.** Short, plain, sentence case. A title is a thing ("Archived issues"), a button is what it does ("Archive it").
Say what happens to the person, not how it works inside. No exclamation marks, no "please", no "successfully".

## On a phone, with the keyboard, for a screen reader

The parts do this by themselves; a hand-built control has to do all of it, which is one more reason not to build one.

- On a phone (≤ 680 px) a menu and a window are sheets along the bottom that can be dragged down, a big window and a side
  panel take the screen, rows are at least 44 px high, and text boxes are 16 px so the page doesn't zoom.
- On a low screen (≤ 420 px high: a phone on its side, a page at 200 %) a window scrolls as a whole, title and all, and its
  buttons stay in sight at the bottom.
- A phone's own back (Android's button, an iPhone's swipe) closes the topmost thing before it goes to the place before.
  Windows and sheets have that by themselves; what else covers the chat there asks for it with `backCloses(close)`
  (`kit/float.js`). On a computer the browser's back and a mouse's side button close a window the same way.
- Every menu, list, tab bar and grid moves with the arrow keys, and so do the lists in a side panel; Esc closes the topmost
  thing and the focus goes back to where it was. Windows, menus and panels do that by themselves; something of your own that
  closes puts it back inside `goBack(() => el.focus())` (`kit/float.js`), so that a message box whose chat went away meanwhile
  doesn't take it.
- A bar or a grid of buttons (tools, symbols) is one stop of Tab, and the arrows move in it: `lsKeys(el)`.
- A chat is one stop too ([its keys](shortcuts.md#the-messages)). What draws a chat again asks for the place of the focus before
  and puts it back after: `const back = msgSpot(log)`, then `back()` (`kit/form.js`). Whatever a message can hold needs nothing
  more than being a real button or link, or `actsAs`.
- An arrow key or a letter means something to what has the focus only while the keys brought it there: `walked()`
  (`kit/float.js`). After a click they scroll the chat or go into its message box, as always. `walkTo(el)` puts the focus
  somewhere as the keys would.
- The focus goes into a message box through `chat/type-on.js`, never by `ta.focus()` after a wait, when they may be writing
  somewhere else already: `useBox(ta)` when a chat was opened by hand, `boxAgain(ta)` after a message was sent, `boxLeft(ta)`
  when its ✕ was pressed, `boxLost(ta)` when it went away by itself and `boxNone()` while one that was asked for isn't there yet,
  so that what is typed doesn't land in another one.
- What happens without the focus moving there is said with `heard("...")` (`kit/float.js`): "picked", "Loading older messages".
- A line at the bottom whose button takes something back: `toast("...", { action: "Undo", undo: true, run })`
  (`core/helpers.js`). Ctrl+Z does it too, and the button says so.
- A button that is only an icon needs words all the same: `label` in a row's, a panel's or a window's small buttons (the
  tooltip and the name), `tip` and `aria` for `fmBtn`.
- What is chosen, focused or on shows without colour too: Windows' high contrast draws no shadows, gradients or tints. The
  rules for it (`forced-colors`) are at the end of the parts' stylesheets.

## The theme editor

A page inside Appearance (`src/settings/theme-editor.js`), with the preview beside the settings and three tabs. Its rows are
the same as everywhere: `src/settings/editor-parts.js` only gives the parts of `form.js` shorter names (`tedSwitch`,
`tedSelect`, `tedSeg`, `tedRange`, `tedColor`, `tedTicks`), and `tedSec` is `fmMore`, a fold that remembers if it is open.
Never build a control there by hand.

- A fold says what is set in it beside its name ("Radial, 3 colours, drifting"), so nobody has to open it to know.
- A colour that can follow the theme says what it follows under its name ("Same as the accent"). Picking a colour makes
  it your own and shows ↺, which puts it back.
- A setting that waits for another one is dimmed with the reason, not hidden. The options of one switch (a channel list as
  cards) sit one step in, under it, and only while it is on.
- What a setting does goes in the line under its name; at most one short note at the end of a section.
- Nothing in Hive changes until it is saved (`saveBar`); Undo and Redo take back one step at a time.

## Checking it

`tools/bench/menus.mjs` opens every menu, window and settings page in a real browser and uses them with a mouse, the
keyboard and a finger: nothing too wide, every control has a name, big enough for a finger, the settings search only
promises what is there. A new window gets a line in `tools/bench/windows.mjs`; settings pages are found by themselves. Run
its parts side by side:

```sh
for p in keys touch windows mine boxes pages; do node tools/bench/menus.mjs http://127.0.0.1:8788/ $p & done; wait
node tools/bench/menus.mjs http://127.0.0.1:8788/ boxes 'poll|event'      # only the windows with these names
node tools/bench/menus.mjs http://127.0.0.1:8788/ pages 'server/roles'    # only these pages
```

The emoji and the GIF picker and the list above the message box have a bench of their own, `tools/bench/pickers.mjs`.
`tools/bench/contrast.mjs` measures every kind of words, icon and edge of the kit in every theme: words 4.5:1, icons and the
edges of what can be used 3:1. `tools/bench/flows.mjs` plays what people do step by step (`flows/kit.mjs`: with the kit's own
parts); a fault that someone could meet becomes a case there.

Then look at it: a computer and a phone (390 px), a light and a dark theme, with nothing in it and with a lot in it.

What an opening costs: `showModal()` makes everything behind the window inert, so the browser works out the look of the whole
page again, once when a window or a sheet opens and once when it closes (8 ms on a computer, some 30 ms on a phone four times
slower). Don't cause a second one: don't change `<html>` or `<body>` on the way, and measure sizes after the last change, not in
between. With less motion on, the same takes three times as long (the rule for `*` in `src/css/comfort.css`), so compare like
with like when you measure.
