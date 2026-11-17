---
date: 2026-11-17
branch: perfaudit
base: 3de7da4
commit: af7d2cc
merged: no   # the main session sets "<yyyy-mm-dd> into main" when it merges
task: "Animations and effects only when needed (performance)"
status: done
pc: work PC
---

# Animations and effects only when needed (performance)

## In short

Plain themes (Dark, Light and the other themes without ✨ effects) no longer pay for the effect and bubble
work that landed today: no extra properties on every message row, no key listener while typing, no
document-wide work on every scroll of the chat. Effect themes still look the same, but their animations
now stop when nobody is looking (tab hidden, window in the background, two minutes without input), stop on
rows you scrolled far away from and on Settings previews you scrolled past, and the text gradient flows
repaint about 12 times a second instead of 60. This was a code-reading audit: no browser was run, so real
frame rates still need a check on a slow machine (list at the end).

## What changed

- Plain themes: nothing from the effect / bubble work runs any more (details in the cost list below).
- Effect themes: all effect animations pause while the tab is hidden, 15 s after the window goes to the
  background (unless the mouse is over it), and after 2 minutes without a mouse move, key, touch or wheel.
  Any input starts them again.
- Effect themes: the flowing gradients on headings, names, message text, the message box border and the
  server rail move in small steps (about 12 repaints a second at the usual speed); the spotlight text
  animation too (eased by its keyframes). The shine sweep and everything that moves by transform / opacity
  (backdrop drift, patterns, sparkles, shimmer, pulsing dots) is unchanged.
- Effect themes: gradient names flow on the newest 24 rows (was 40); scrolled back more than about 1500 px
  in a chat, the newest rows stop moving until you come back; the channel intro at the top stops while you
  are not near the top.
- Settings > Appearance: the small previews with moving effects pause while scrolled out of view, and pause
  with the page. Theme card swatches never animated (checked).
- Bubbles with glass blur: the blur is only drawn for see-through bubbles (opacity under 100 %) with
  something behind them (the theme's backdrop or your own background picture), and only on the newest 40
  rows. Older bubbles keep their colour without the blur.
- The time formatting used by every chat row reuses one formatter per clock format (faster for every theme).

## Where to find it

Nothing new to click. It shows as:
- With an effect theme (Settings > Appearance, a theme card marked "✨ effects", Theme effects: Full,
  Animations allowed): leave the window in the background for 15 s, or don't touch mouse or keyboard for 2
  minutes, and everything that moves stands still; move the mouse and it continues.
- Scroll back a long way in a busy channel with an effect theme: names and message text stop flowing.
- With Theme effects Calm or Off, reduced motion, or a theme without effects: nothing moves (as before),
  and now there are also no listeners or timers behind it.

## Cost list (what was found, where, what it cost, on which themes, what changed)

Line numbers are in the files after this branch.

1. **Per-row colour properties on every message, every theme.** `style.css:3209` (was `.log > .msg { ... }`):
   11 custom properties (`--ms-tx`, `--mb-bg`...) were declared on every chat row for every theme, so every
   style recalculation of a long chat resolved 11 extra properties per row. Now only under `html.ms` (theme.js
   `msStyle` adds `ms` only when it sets those colours, `theme.js:936`).
2. **Bubble / message-text selectors checked on every row, every theme.** `style.css` message style block
   (about 60 rules): written as `:is(html.mb .log..., .us-mini.mb .log) > .msg > .body`. The browser's
   quick "is this ancestor class there at all?" check cannot look inside `:is()`, so on every theme each row's
   body, text, meta etc. was matched against all of them in full. Split into two plain selectors each
   (page, preview) with the same specificity, so a theme without bubbles skips them at once.
3. **Document-wide capture scroll listener (save bar).** `app.js:288-320` (stickysave): every scroll event of
   every scroller, the chat log included, ran `querySelectorAll(".save-bar")` over that scroller's whole
   subtree, and for each bar a `getComputedStyle` walk up the tree plus two layout reads. All themes, all the
   time while scrolling the chat. Now: only scrollers known to hold a save bar (a WeakSet filled by
   `saveBarFloat`), at most once per animation frame, the scroller remembered per bar; its ResizeObserver
   disconnects once the scroller is gone.
4. **stickyWatch.** `app.js:5327`: ran on every scroll event with layout reads, also for save bars that the
   listener above already handled (double work in Server / Channel settings); its ResizeObserver was never
   disconnected. Now once a frame, skips `.save-bar`, guarded against being attached twice, observer
   disconnected with the page.
5. **Theme editor preview resize listener.** `app.js:16092` (was in `usTedPreview`): every opening of the theme
   editor added one more window `resize` listener, each holding the whole closed editor until the next resize.
   Now one listener for all, holding only the open editor.
6. **"Pop" while typing.** `app.js:16266-16290`: a document `input` listener ran on every keystroke in every
   box for every theme (cheap checks, but always there); when on, every keystroke copied 20 computed styles
   and the box's size into the overlay. Now the listener exists only while the theme has pop and may move
   (theme.js fires a `hive-fx` event when effects change; `popSync`), and the styles are copied only when
   they or the box's size changed.
7. **Effects never paused except for a hidden tab.** `theme.js:1409-1460` (was `fxPlay`): effects ran while the
   window was in the background or nobody touched anything; the Settings previews (`.us-mini`) did not even
   follow the hidden-tab pause. Now `fxWatch` pauses on hidden / 15 s in the background / 2 min idle; it only
   listens while something has `fx-move`, and `--fx-play` (inherited by the whole page, so writing it
   restyles everything) is written only on a real change and never for a plain theme. Previews follow it
   (`style.css:3011-3013`) and pause out of view (`app.js:15322`, IntersectionObserver).
8. **Repainting infinite animations.** `style.css` effect block: the gradient flows animate
   `background-position` (headings, newest 40 names, newest 8 message texts, message box border, server rail)
   and the text animations animate registered custom properties (`--fx-fp` flow, `--fx-sx` spotlight). None of
   these run on the graphics card: each frame repaints the text. Effect themes with gradient text / flow /
   spotlight only. Now `steps(120)` (rail `steps(240)`, spotlight 4 eased segments of 15 steps): at the
   default 10 s speed that is about 12 repaints a second instead of 60; the names budget is 24 rows instead
   of 40; rows far from view pause (`style.css:3008`, `app.js:9318` `jumpState` sets `.fx-away` / `.fx-deep`).
   Transform / opacity animations (backdrop drift and spin, patterns, twinkle, sparkles, shimmer, pulse,
   new-message glow, pop letters) were already compositor-only and stay as they were.
9. **Bubble glass blur.** `style.css:3248`, `theme.js:917`: `backdrop-filter: blur()` on every bubble of the
   whole chat (hundreds of blur layers), also when the bubble is opaque or nothing is behind it (then it is
   invisible but still costs). Bubble themes with blur only. Now: only see-through bubbles, only with the
   backdrop or a background picture behind, only the newest 40 rows.
10. **Time formatting per row.** `app.js:10126` `fmtWith`: `toLocaleTimeString([], options)` builds a new
    Intl formatter on each call; each row formats its time two or three times (side time, header time, and
    since msgstyle the bubble end time `app.js:10292` on every theme). Now one formatter per clock format.

Checked and left as they are (cheap or already right):
- Theme card swatches (`usThemeSwatch`): `setFx(..., move = false)`, no animation rules exist for `.us-tsw`.
- Settings search: the index (`usFindEntries` etc.) is built only while there is text in the search box.
- `fxPopNew` (new-message glow): one Map lookup per added row on plain themes; the glow itself only with
  `fx-popmsg` + `fx-move`.
- `mb-nx` class on the previous row and the hidden `.mb-time` span per row: kept so bubbles can be switched on
  by CSS alone without redrawing the chat (the design of msgstyle); with the formatter fix the span costs one
  small hidden element per row.
- No `setInterval`, `requestAnimationFrame` loop or MutationObserver was added by these merges.
- All fx rules on the page start with `html.fx...` classes, so a plain theme skips them quickly.
- reduced motion, Calm and Off: `theme.js` gives no `fx-move` then, and style.css stops every effect animation
  under `html.reduce-motion` / `prefers-reduced-motion` as before.

## Design decisions

- Pause by `animation-play-state` (the existing `--fx-play` hook) rather than removing classes: animations
  continue where they stopped and nothing is recomputed in theme.js.
- Idle pause after 2 minutes and background pause after 15 s (with the mouse over the window counting as
  looking): pauses when nobody can be watching, without stopping while someone reads.
- `document.hasFocus()` is used for "in the background", so a click into a plugin's frame does not count as
  leaving the window.
- Steps instead of converting the flows to transforms: a gradient clipped to text cannot move by transform.
  The rail flow could in theory, but the rail is a scroller and a moving layer inside it would scroll with the
  server icons, so it got steps too.
- Bubble blur limited by CSS (newest 40 rows) rather than an IntersectionObserver per row: no per-row script.
- Kept the per-row `mb-time` span and `mb-nx` class (see above) instead of redrawing the chat when bubbles
  are switched on.

## Code map

- `theme.js`: `fxPlay`, `fxTick`, `fxAct`, `fxBlur`, `fxWatch`, `fxUnwatch` (pause while nobody looks);
  `setFx` starts the watch when it adds `fx-move`; `applyFx` fires `hive-fx`; `msStyle` adds `ms`, blur only
  for see-through bubbles.
- `style.css`: effect block header comment; steps on the flows; `.log.fx-away` / `.fx-deep` and `.us-mini`
  pause rules; message style block split selectors, `html.ms` row properties, limited bubble blur.
- `app.js`: `saveBarFloat` + the scroll listener (`saveScrollers`), `stickyWatch`, `tedPlace` (editor preview
  resize), `popInput` / `popSync` / `popTyped`, `usMiniSeen` (previews out of view), `jumpState`
  (`fx-away`, `fx-deep`), `fmtWith` / `fmtTime` / `fmtShort`.

## Formats

- New classes: `ms` on `<html>` / `.us-mini` (theme sets per-row colours), `fx-away` and `fx-deep` on the chat
  log, `fx-off` on a preview out of view. New DOM event `hive-fx` on `document` (theme.js, no detail).
- No stored data, share codes or synced settings changed.

## Tests

- `node --check app.js`, `node --check theme.js`: ok.
- `node tools/theme-codes.test.mjs`: 158988 / 158988.
- `node plugins/tests/check-sandbox.mjs`: sandbox CSP ok (plugin runtime not changed, no `--fix`).
- `node tools/demo-users.test.mjs`: 41 passed, 0 failed.
- `node mcp/test.mjs --offline` (below-normal priority): 405 passed, 1 failed: "hive_wait_for_messages
  returns the new message" returned the right message but took 5237 ms against a 5000 ms limit. It is a
  timing check, the MCP code was not touched, and the test ran at low priority on a busy PC.
- Demo-tested (by hand): no, no browser was started (Ivo's rule for this task).
- **Not tested:** everything visual, see below.

## Known limits and risks

Needs a check on a real low-end machine (could not be verified without a browser):
- Real frame rates and CPU / GPU use with an effect theme before and after, with Chrome's performance panel
  or Task Manager: with the window focused, in the background, and idle.
- That the stepped flows look smooth enough (about 12 steps a second at the default speed; faster speed
  settings step faster). If it looks jumpy, the numbers in `steps(120)` / `steps(240)` / `steps(15)` can go up.
- That the spotlight still feels eased (now 4 keyframes approximating ease-in-out).
- That `.fx-away` (1500 px from the newest) never stops rows that are still on screen on a very tall window.
- Bubble glass blur: older rows (beyond 40) show no blur; check that this is not noticed, and that blur is
  right with a background picture.
- The split message style selectors: same meaning and specificity by construction (script-made and read
  through), but a visual pass over bubbles, mine on the right, tails, compact mode and the Settings previews
  is wise.
- Still costly on effect themes, left as they are (features Ivo asked for): glass panels
  (`backdrop-filter` on rail, channel list, members, `style.css:2877`) over a moving backdrop re-blur every
  frame on the graphics card; the drifting / spinning backdrop is a 150vmax square layer (`style.css:2860`),
  a large texture on weak GPUs; the shine sweep still animates smoothly; message text glow with gradient text
  uses `filter: drop-shadow` on every message text (static, costs while scrolling new rows in).
- The budget selectors (`nth-last-child`) mean that on effect themes each new message restyles the names /
  texts of the whole chat once (not per frame). Replacing them with a class kept on the newest rows by
  script would remove that; not done.
- An idle pause also holds a new-message glow at its start until you move the mouse.

## Follow-ups

- Measure on a low-end machine (list above), then tune the step counts and the 15 s / 2 min times.
- If glass panels over a moving backdrop prove heavy: offer to keep the backdrop still while glass is on, or
  lower the blur radius automatically.
- Optional: replace the `nth-last-child` budgets with a script-kept class on the newest rows.

## Ivo must do

- nothing (merge when happy; a visual check of an effect theme and a bubble theme on a slow PC is advised).

## Commits

- `f78e7ff` Effects and message style: nothing on plain themes, pause and step when on
- `af7d2cc` Listeners and per-row work only when needed (save bars, pop, previews, times)
- Worktree: `wt-perfaudit` in the session scratchpad (work PC), pushed: no, uncommitted files: none.
