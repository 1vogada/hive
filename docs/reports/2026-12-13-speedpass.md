---
date: 2026-12-13
branch: speedpass
base: 73e5e61
commit: 6e75633
merged: not yet (the coordinating session pushes the branch and opens the PR)
task: "Speed pass: port the measured, never-merged PR #4 onto today's app.js (behaviour unchanged, only speed)"
status: done
pc: cloud session
---

# Speed pass: the message list does less work (PR #4, ported)

## In short

The chat log now does far less work for the same result. Reactions and edits redraw only their row, not the
whole log. A channel or server switch draws the log once, not two or three times. A row's action bar
(React, Reply, Edit, ...) is made the first time it can show, not for every row on every redraw. New messages that
arrive in a burst (a busy channel, a catch-up after the phone slept) cause one scroll and one layout per frame,
not two per row. Emoji passes skip text that has no emoji, and the base64 helpers that every row goes through at
load are 2x / 9x faster.

On a CPU slowed down 4x (medians of 7 runs, demo mode, a 400-message channel), from the action to the frame that
shows it: a reaction 310 → 74 ms and an edit 286 → 66 ms (−76 %, −77 %); back to a loaded channel 476 → 230 ms
(−52 %); back to a loaded server 694 → 216 ms (−69 %); a full redraw of 600 messages −40 %; a catch-up of 150
missed events 1.5 → 0.67 s (−57 %); a live stream of 60 events −31 % main-thread time. Boot to the first messages
and opening a channel for the first time are only somewhat faster (−7 to −10 % and up to −30 %, within the noise
of a single run). After boot the page has 64 % fewer elements (6,819 → 2,460).

The DOM is the same: in 37 compared steps (boot, switches, reactions, edits, action bars, a live stream, sending,
a catch-up) base and branch drew exactly the same message log and app, and every one-row redraw gave exactly what
a forced full redraw gives. What a person can notice: see "Known limits and risks" (mainly: a reaction somewhere
in the channel no longer resets things you opened in other rows, such as a revealed spoiler).

This is the old PR #4 (branch `claude/project-thread-arwisv`, stacked on PR #1), ported by hand onto today's
`app.js`, which moved on a lot since. The minified deploy from that PR and everything from PR #1 were left out
(below).

## What changed

1. **Base64 helpers** (`b64u`, `unb64u`): a byte string in chunks of 32 KB (`String.fromCharCode.apply`) and a
   plain loop into a `Uint8Array`, instead of a per-byte iterator and a callback per character. Same output,
   checked on 1303 inputs: 0 to 200,000 bytes across the 32 KB chunk edges, subarrays, plain arrays, Node
   Buffers, other typed arrays (they keep the old loop), and odd base64 text (padding, the standard alphabet,
   junk: the same result or the same error). In Node, `b64u` of 1,200 bytes 22.3 → 9.9 µs, `unb64u` of 1,600
   characters 68.2 → 7.9 µs. They run for every row's iv, ciphertext, signature and key at load.
2. **Emoji passes**: `emojify` returns at once when the text has no emoji at all (one regex on `textContent`),
   `cemoFill` when it has no `<:` (server emoji token). Before, both walked every text node of every row, two or
   three times per row on a full redraw. Same result by construction: if the whole text has no match, no text node
   has one.
3. **Action bars made on first use**: `appendMessage` still decides which buttons a row gets (same order, same
   handlers), but makes them the first time the bar can show: a `mouseover` or `focusin` anywhere in the row
   (one capturing listener each on `document`), or a menu opened on the row (`openMenu` → `actsFill`). A
   600-row log had about 2,400 buttons with their icons (some 25 elements per row) that nobody hovered.
   `style.css`: an action bar with nothing in it yet never shows (`.msg:hover .actions:empty`).
4. **Reactions and edits redraw only their row** (`patchMessage`): the row is drawn again by `appendMessage`
   into a detached container with the same grouping input renderLog would give it (the message above it for a
   continued row, the "new" line already placed), checked, and put in place of the old row; then the delivery
   line, seen heads, the plugins' "messages" view and the read scan run as after a full redraw, and the scroll
   position is kept as the full redraw keeps it. Whenever that is not enough or not safe it returns false and
   the whole log is redrawn as before (all fallbacks listed below).
5. **One log drawing per channel or server switch**: `openChannel` draws a channel that is already loaded once
   (it drew it again right after `loadChannel`, which returns at once for a loaded channel); `openServer` no
   longer lets `renderAll` draw the log that `openChannel` redraws right after (`renderAll({ log: false })`).
   A server switch built every row three times, a channel switch twice.
6. **No forced layout before a fresh drawing**: `renderLog` and `renderThread` read the scroll position (which
   lays out the whole old log) only for a redraw in place (`keep`), the only case that uses it.
7. **Streams and catch-ups**: a new message at the end no longer scrolls to the bottom right away (a layout of the
   whole log per row, two with the "near the bottom?" check): the scroll waits for the frame (`pinLog`), once
   however many rows came, and while it waits the log counts as at the bottom without asking the browser
   (`renderMessage`, `bumpJump`, `renderLog`, `patchMessage`, the motion slide-in). A reply at the end is
   appended like any other message instead of redrawing the log (falls back when the redraw would change more,
   see below). The motion layer reads its CSS timings once per combination of `html`'s classes, reduced motion and
   tab visibility (the only things the `--m-*` values depend on) instead of a `getComputedStyle` per batch of
   DOM changes, and decides slide-ins and badge pops once per frame.

### patchMessage: when the whole log is still redrawn

`patchMessage(s, chId, m, kind)` returns false, and the caller does `scheduleRender()` as before, when any of
these holds (in the order checked):

- the event is not a reaction or an edit (delete, pin, poll vote, checklist tick, view-once seen, issue events
  never reach it or go the old way);
- the server or channel is not the one on screen; a full redraw is already waiting (`renderTimer`, now reset to
  0 when it fires); a card is being dragged on the issue board (`boardHold`);
- the channel is unknown, a batch load is running (`box.batch`), it is a forum / media channel, the issue board
  or issue mode is on, or the channel is behind its age gate;
- the message is deleted, still sending (`m.local`), in a thread (`m.th`), folded as a bot message (`m.botOff`),
  or has just disappeared (`m.exp` passed);
- it is from someone I blocked (folded into "N blocked messages"; not in a 1-on-1 DM);
- an edit of a message that replies quote (their reply lines show its text);
- the log would change elsewhere too (`logStale`): the "new" line moved since the log was drawn (`S.marker`, it
  goes once I send), the day changed since (the "Today" / "Yesterday" lines), or a message menu is open on a row
  of the log (a full redraw drops its highlight);
- the row is not drawn (scrolled out of the loaded part, or not there at all);
- a continued row whose message above can't be found, or the new row comes out different in kind: no row, another
  id, or continued where the old one wasn't (or the other way round).

Replies at the end (`renderMessage`) still get the full redraw when the "new" line, the day or an open menu would
change (`logStale`), and for my own reply's "sending" copy (its real row then takes its place as it always did,
`adoptLocal`).

## Where to find it

Nothing new to click. It shows as speed: opening Hive, switching channels and servers, reactions and edits in a
long channel, a busy channel, coming back to Hive after a while. Everything looks as before.

## Design decisions

- **Ported by hand, hunk by hunk**, not merged: today's `app.js` moved on (code blocks with a Copy bar, view-once,
  notes to self, warnings, the resizable message box, edit history, checklists, polls, seen heads, issue mode,
  the message preview in Settings). Every fallback of `patchMessage` was checked against those: everything a row
  shows comes from `appendMessage` itself, so a patched row is complete; what lives outside the row (seen heads,
  the delivery line, the "new" line, day lines, the menu highlight) is either redrawn after the patch or a reason
  to fall back.
- **Changes against the old PR** (each found by the DOM check, or by reading today's code):
  - `style.css` hides an action bar that is not made yet (`:empty`), so a bar can never show as an empty pill
    (say, in a browser that applies `:hover` before it sends `mouseover`). A made bar always has React, Reply
    and More, so the rule never hides one.
  - `logStale` is new: the old PR patched rows and appended replies even when the "new" line or a day line
    would have changed, or a menu was open on another row; the next full redraw then looked different.
  - The reply line's click (`jumpTo`) searches the log the row is in when it was drawn into the detached
    container: in the old PR a patched reply's "jump to the quoted message" searched that detached container and
    said "That message isn't loaded" (found by reading the code; the branch was checked in the browser).
  - The old PR fell back only for a menu open on the same row; a menu open on another row now falls back too.
  - `patchMessage` also runs `pluginsView()` and `readSoon()`, as `renderLog` does (plugins with the
    "messages" view and the read scan saw the old row otherwise).
  - The frame pin follows the rule each row had on its own (my own message goes to the bottom; anything else only
    if the log is still within 150 px of where its rows ended when the first of them came). The old PR scrolled at
    the frame only if `scrollTop === top` (unchanged since the first row), which the browser's scroll anchoring
    breaks: it moves `scrollTop` by itself when a row above changes height, e.g. when the delivery line moves
    from my last message to the new one. A first port with `>=` showed it: sending while 600 px up left the log
    there instead of going to the bottom (base: bottom). The old PR also sent my own replies to the bottom; base
    and this branch keep the log where it was unless it was near the bottom.
  - `jumpTo` and `flashTo` drop a waiting pin (it would end their smooth scroll before it starts), as
    `renderLog` does; `patchMessage` leaves the scroll to a waiting pin.
  - Replies: my own reply's "sending" copy and the logStale cases keep the full redraw. The old PR appended them:
    my own reply's row then differed from base's (its avatar) until the next full redraw.
- **Kept from the old PR as it was**: the lazy bar design (decide now, make later), the two capturing listeners,
  `scheduleRender` resetting `renderTimer`, the `had` check in `openChannel`, `renderAll({ log })`, the cached
  motion timings and the badge / slide-in batching.
- **Left out**: item 8 of the old PR, the optional minified deploy (`.github/workflows/pages-build.yml`,
  `tools/build-site.mjs`, the `tools/deploy.mjs` change, `.gitignore`, its README line), and everything from PR #1
  (`parts/`, `partScope`, `hiveLoad`, the `#boot` loading screen, admin tools, `setup-admin.sql`), as asked.
- **Security functions untouched**: authorize, applyEntry, rebuildMeta, gateEvent, govMsg, history,
  maskedLink, clean, notify, verifyEvent / verifyRow / importPk, seal / unseal, signEvent, the plugin RPC checks
  and the focus / framing guards are not in the diff. `handleRowInner` changed in one line, after the gate: which
  redraw runs for a reaction or an edit.
- Text markers that tests cut code by (`function b64u(bytes)`, `const rand =`, ...) are unchanged.

## Code map

All in `app.js` unless named; sections by their `// ----------` names.

- helpers: `b64u`, `unb64u`.
- emoji: `emojify`, `cemoFill` (early returns).
- rendering: `renderAll({ log })`; `scheduleRender` (resets `renderTimer`); `renderLog` (scroll read only for
  `keep`, `log._marker` / `log._day` for `logStale`, `pinDrop`); `appendMessage` (lazy bar: `want`,
  `acts._fill`; the reply line's `jumpTo` target); `actsFill` and the `mouseover` / `focusin` listeners right
  after it; `renderMessage` (replies appended, the frame pin); `logStale`, `pinLog`, `pinWaits`, `pinDrop`;
  `patchMessage`; `jumpTo` / `flashTo` (`pinDrop`); `bumpJump` (a waiting pin counts as at the bottom).
- `openMenu` (fills the owner row's bar); `openServer`, `openChannel` (one drawing); `renderThread` (scroll read
  only for `keep`); `handleRowInner` (the `patchMessage` call).
- motion module: `timing` (cached) / `timingNow`; `slideSoon`; badges at the frame in `handle`.
- `style.css`: `.msg:hover .actions:empty, .msg.menu-open .actions:empty { display: none; }`.
- `tools/bench/`: `env.mjs` (shared Playwright setup), `seed.mjs` (demo state), `dom.mjs` (base vs branch DOM),
  `speed.mjs` (timings). Plain Node + Playwright from `NODE_PATH`; nothing added to the repo's dependencies.

## Formats

- No stored data, events, share codes, settings or database changes. Old and new clients mix freely.
- New element properties (JavaScript only, not in the DOM): `acts._fill` on an action bar until it is made;
  `log._marker`, `log._day` (what the log was drawn with); `log._pinT`, `log._pinEnd`, `log._pinForce` (a pin
  waiting for the frame).
- DOM: an action bar is empty until its row is hovered, focused or gets a menu; once made it is exactly the old
  bar. No new classes or attributes.

## Tests

Base for every comparison: `origin/main` at 73e5e61 in its own worktree, served next to the branch by
`tools/serve-dev.mjs` (two ports), both in Playwright's Chromium, demo mode (`?demo=alice`, bob in a second
page of the same browser), started from the same seeded state (`tools/bench/seed.mjs`: server Bench with
#general 400 messages with replies, reactions, edits, pins, a poll, a checklist, a thread and 6 unread for the
"new" line; #big 600; #two 150; server Other with 150). jsDelivr is not reachable from this machine, so
supabase-js came from a local copy (`HIVE_SB`) and the emoji pictures were blocked on both sides.

### Same DOM (`tools/bench/dom.mjs`)

Base and branch run side by side, each in its own browser context; after every step the message log is compared
child by child (`outerHTML` of each row) and the rest of `#app` as a whole (with `#log` emptied), plus
`scrollTop`. 37 comparisons, all the same, in 5 runs at normal speed and 2 with alice's CPU slowed down 4x (the
frame pin and slide-ins see more rows per frame then). No page errors and no console errors on either side; the
only failed requests were the blocked jsDelivr emoji pictures, 14 on each side (and Chromium's console line for
each):

- boot (Bench #general, 6 unread: the "new" line); channel switch to #two; back to #general (loaded); server
  switch to Other; back to Bench; #big opened (not loaded yet); back to #general; the thread "Side chat" opened
  (the thread pane is part of the app comparison); emoji style Twemoji and back to the system's;
- 8 events, each compared base vs branch and, on the branch, against a forced full redraw in the same page:
  reactions on a continued row, on a first row whose next row continues it (`mb-nx`), on a reply, taken back, on
  the top row in view, on the last row; an edit of my message no reply quotes; an edit of my message a reply
  quotes. Base replaced all 170 children of the log each time, the branch 1 (and all 170 for the quoted edit,
  the fallback);
- the action bar after a hover, after focus moved into the row, and with a message menu open on the row: same
  buttons, same `display`, same row classes;
- bob (a second page) streams 40 events into the open channel (messages, replies, a custom emoji token,
  reactions to new and old rows, edits) with alice at the bottom; alice sends through the message box while
  scrolled up (a message 600 px up goes to the bottom, a reply 600 px up stays, a reply 80 px up goes to the
  bottom: same distances on both sides); then 60 rows alice's page missed and a catch-up.

What was normalised before comparing, and nothing else:
- in every step: the "5m ago" / "just now" texts (thread bars), the time-left texts of disappearing and view-once
  messages (`.exp-left`, `.vo-left`, the `title` of `.exp-tag`), the `--fx-new-d` property in `style`
  attributes (an effect theme's glow delay; then-empty `style=""` dropped too), `#toast` (its fade is timing);
- every action bar is made before a dump (the same function a hover calls), and the bars that were still empty
  are counted separately (0 on base; on the branch all 168 message rows after boot, 1 after a patch); the "N messages
  scheduled here" chip is drawn before each dump (its 1.5 s ticker draws it first whenever it first runs);
- only in the steps after bob or alice sent (the two sides sent at different moments): `title` attributes that
  hold a date and time, and the text of `.time`, `.side-time` and `.mb-time`.

Two waits keep the test's own timing out of the result: after alice's own messages it waits 2.5 s for bob's page
to acknowledge them (delivered acks are batched for 1.5 s; before that wait, some runs had "Sent" on one side and
"Delivered" on the other), and before the catch-up it waits until alice's page sees bob's newest row in the demo
table (Chromium passes localStorage writes on to other pages a moment later; before that wait, some runs missed
the newest rows on one side) and for any catch-up already running. Every run since: all the same.

### Speed (`tools/bench/speed.mjs`)

`node tools/bench/speed.mjs <base> <branch> <state> 7`: alice's page with Chromium's CPU throttling at 4x, base and
branch one after the other in fresh contexts (which goes first alternates), 7 runs, medians. **ms**: from the start
of the step until the frame showing its result has been drawn. **busy**: main-thread time (Chrome's
TaskDuration) from the start until 1.2 s after, so work left for later counts too. **layout**: the style and layout
part of busy. The number of samples is in brackets (some steps run 2 or 3 times per run).

| step | ms, base → branch | change | middle half of the samples, base / branch | busy ms, base → branch | change | layout ms, base → branch |
|---|---:|---:|---:|---:|---:|---:|
| a reaction (21) | 310 → 74 | −76 % | 289–346 / 69–89 | 341 → 129 | −62 % | 70 → 12 |
| an edit of my message (21) | 286 → 66 | −77 % | 276–316 / 62–79 | 299 → 102 | −66 % | 65 → 4.5 |
| back to a loaded channel, #general (14) | 476 → 230 | −52 % | 448–508 / 206–335 | 544 → 284 | −48 % | 146 → 91 |
| to a loaded channel, #two (7) | 306 → 135 | −56 % | 293–312 / 121–169 | 338 → 164 | −51 % | 79 → 43 |
| back to #general after #big (7) | 486 → 204 | −58 % | 446–563 / 201–215 | 519 → 244 | −53 % | 153 → 80 |
| server switch back to a loaded one, Bench #general (14) | 694 → 216 | −69 % | 678–729 / 203–226 | 748 → 260 | −65 % | 236 → 85 |
| server switch to a loaded one, Other (7) | 420 → 150 | −64 % | 414–468 / 131–185 | 451 → 187 | −59 % | 107 → 53 |
| full redraw of #big, 600 messages (a delete) (21) | 543 → 327 | −40 % | 521–602 / 316–349 | 588 → 359 | −39 % | 114 → 102 |
| catch-up of 150 missed events (7) | 1543 → 669 | −57 % | 1338–1598 / 595–778 | 1632 → 994 | −39 % | 450 → 212 |
| a live stream of 60 events from bob (7) | | | | 2128 → 1466 | −31 % | 360 → 155 |
| boot: first rows shown, from navigation (7) | 1310 → 1223 | −7 % | 1268–1315 / 1112–1552 | 1380 → 1286 (until quiet) | −7 % | 256 → 262 |
| open a channel not loaded yet, #two (7) | 338 → 309 | −8 % | 307–379 / 262–384 | 401 → 353 | −12 % | 51 → 55 |
| open a channel not loaded yet, #big (7) | 386 → 344 | −11 % | 364–433 / 299–359 | 438 → 389 | −11 % | 55 → 68 |
| server switch, first visit, Other (7) | 342 → 357 | +4 % | 329–369 / 279–544 | 404 → 399 | −1 % | 54 → 60 |

DOM size: after boot 6,819 elements on base, 2,460 on the branch (−64 %); with #big at 600 messages 20,662 against
5,445 (−74 %). The full redraw in the table is one of my messages deleted in #big: both sides redraw the whole log
for that, so it shows what a full redraw itself costs now (from the event handled to the frame: 510 → 290 ms).

The last four rows are noisy: loading and decrypting the rows (the same on both sides) is most of their time, and
two of the branch's 7 runs were slow there. A second run of just those steps, 15 runs (`QUICK=1`), gave: boot to
first rows 1468 → 1318 ms (−10 %, middle halves 1337–1659 / 1157–1453), #two not loaded 365 → 288 (−21 %), #big
not loaded 487 → 347 (−29 %), server Other first visit 404 → 271 (−33 %), and again a reaction 325 → 77 (−76 %, 45
samples) and an edit 320 → 67 (−79 %). So: first openings and boot are somewhat faster (fewer elements per row),
by an amount within the noise of one run; reactions, edits and switches back to a loaded channel or server are two
to four times faster, a full redraw about 1.7 times, a catch-up about 2.3 times.

"ms" includes what a step costs the same on both sides (signing, sealing and storing an event in the demo's
localStorage database; base also waits for its 16 ms redraw timer). The idle floor (1.2 s with nothing happening)
was 8 to 32 ms of busy time on both sides, depending on whether a periodic task fell into the window.

### Node tests

Run on the branch, and on base wherever something failed:

- `node tools/demo-users.test.mjs`: 42 passed, 0 failed.
- `node tools/jira-bot.test.mjs`: 104 passed, 0 failed.
- `node tools/claude-bot.test.mjs`: 251 passed, 1 failed, the same on base: "crash: a killed bot process (no leave
  sent) drops its socket, so Realtime removes it like a closed tab".
- `node plugins/tests/check-sandbox.mjs`: sandbox CSP ok.
- `node tools/theme-codes.test.mjs`: 565,953 / 565,954, the same on base: "the member list only adds a few bytes";
  its compatibility checks were skipped on both ("git can't show e27e864:theme.js": this clone is shallow).
- `node mcp/test.mjs --offline`: stops on base and on the branch alike after 93 ok, in section 1h, with
  `ReferenceError: WARN_PERMS is not defined`: the test cuts `const MOD_NEED = ` … out of app.js, and on main
  `MOD_NEED` uses `WARN_PERMS`, defined one line above the cut. **This is broken on main** (73e5e61), not by this
  branch. With that one cut started at `const WARN_PERMS = ` in a temporary copy of the test (not committed): 427
  passed, 0 failed on both base and branch, the same checks.
- `node --check app.js`: ok.

### Plugin tests in the browser

`await (await import("./plugins/tests/run.js")).run()` in a demo tab (alice, the seeded state, Bench #general open),
7 times on each side:

- base: 458 passed, 17 failed, in all 7 runs.
- branch: 458 passed, 17 failed in 5 runs; 457 passed, 18 failed in 2 runs.
- The 17 are the same on both: the honest plugin's frame and actions after the attacks (2), the AI and note tests
  (they need a protected server I own; Bench isn't one) (2), and 13 overlay limit checks ("a rectangle over 320 px
  is refused" and the like came back `{"ok":true,"v":true}`). They come from this environment and state, not from
  this branch; the overlay ones may deserve a look on main.
- The extra failure in 2 of the branch's runs: "overlay: a frame Hive didn't ask for is refused". The test calls
  `ui.overlay.draw` directly and expects no tick to be outstanding, while Hive ticks the layer up to 30 times a
  second from `requestAnimationFrame` and the probe answers every tick: if a tick goes out while the test's call is
  on its way, the call counts as that tick's answer. A race in the test, whose odds move with frame timing; the
  branch doesn't touch `plRpc`, `plOvTicket` or the overlay loop. With the overlay tests run alone
  (`runOverlay`), 5 times per side in Bench #general and 5 in a new empty server, it passed 10 of 10 on both.

### One-off checks (scripts not committed)

- `b64u` / `unb64u`: 1303 inputs, identical output, timings above.
- Boot DOM: 6,819 elements on base, 2,460 on the branch (168 empty bars); a hovered bar is identical.
- Hover: in Chromium a row replaced under a resting mouse pointer gets its `mouseover` at the start of the next
  frame, before `requestAnimationFrame` and the paint, and `:hover` applies at the same time, so a patched row
  under the pointer shows its filled bar in the first frame (no blink).
- A live stream from bob with alice at the bottom, 100 px up and 600 px up, at 4x CPU: same scroll position,
  same rows and same jump button on both sides, 0 rows different from a forced full redraw.
- Sending while scrolled up (a message 600 px up, replies 600 / 80 / 2000 px up, a message at the bottom): the
  same distance from the bottom after each on both sides, 0 rows different from a forced full redraw.
- A reply's "jump to the quoted message" after its row was patched: scrolls and flashes the target.

## Known limits and risks

- **Other rows keep what lives only in their DOM.** A reaction, an edit or a reply at the end used to redraw the
  whole log, which reset every row: a revealed spoiler closed again, a text selection in the log went, keyboard
  focus on a button in a row was lost. Now only the reacted-to or edited row is redrawn (it resets as before) and
  the rest stay as they are. ("Show more" on long messages and playing audio / video already survived redraws.)
  Arguably a fix, but it is a visible difference.
- Time-relative text on other rows ("5m ago" on thread bars) is no longer refreshed as a side effect of a
  reaction's full redraw; its own 60 s ticker still does it (the time left of disappearing and view-once
  messages has a 1 s ticker).
- A reply from someone else at the end now slides in and moves seen heads like any other new message (before, the
  full redraw showed it without the slide).
- Lazy bars rely on `mouseover` / `focusin` reaching the row before the bar is painted. Verified in Chromium
  only. Safari and Firefox also send a `mouseover` when content changes under a resting pointer, but that was not
  checked here; if one of them does not, the bar of a row redrawn under the pointer stays hidden until the mouse
  moves (it never shows empty).
- Anything outside app.js that looks for a row's action buttons before the row was hovered finds an empty bar
  (nothing in app.js, theme.js or the plugin API does; plugins can't reach the DOM).
- The frame pin: in a hidden tab no frame runs, so the log goes to the bottom on the first frame after the tab
  shows again (it went there at once before, unseen). Scrolling by hand within the same frame as a burst of rows
  is judged by the rule above rather than per row; the DOM check found no difference.
- The diff is a bit larger than the old PR's (app.js +165 / −20 against +139 / −19): the extra fallbacks and
  46 lines of comments.
- Measured in Chromium (headless) on a cloud machine with its CPU throttled 4x; a real phone was not tried.

## Follow-ups

- Try Safari and Firefox once: hover a message in a busy channel while someone reacts to it; its bar should stay.
- More single-row cases could skip the full redraw later (poll votes, checklist ticks, pins, deletes): each needs
  its own fallbacks.
- `tools/bench/speed.mjs` can be rerun before and after other changes to the message list.

## Ivo must do

- Nothing (no SQL, no settings). Review and merge when happy.

## Commits

- `5c02bdb` Base64 helpers: same output, unb64u 9x and b64u 2x faster
- `d66337a` Emoji passes skip what has no emoji: emojify and cemoFill return at once
- `752a595` Message action bars made on first use (hover, focus, a menu on the row)
- `6ef2549` Reactions and edits redraw only their row (patchMessage)
- `a7ad143` One log drawing per channel or server switch
- `36448d1` No forced layout before a fresh log or thread drawing
- `573d36a` Streams and catch-ups: one scroll and one layout check per frame
- `c460036` tools/bench: demo state and a base-vs-branch DOM check (Playwright)
- `6e75633` tools/bench: speed.mjs, base-vs-branch timings on a slowed-down CPU
- (then this report and its line in `docs/reports/README.md`)
- Worktree: `/home/claude/wt-speedpass` (cloud session), pushed: no (the coordinating session pushes),
  uncommitted files: none.
