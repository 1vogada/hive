---
date: 2026-11-18
branch: quickreact
base: d1ad8a3
commit: f91df94
merged: no   # the main session sets "<yyyy-mm-dd> into main" when it merges
task: "Quick reactions: most used or your own picks"
status: done
pc: work PC
---

# Quick reactions: most used or your own picks

## In short

The six emoji at the top of a message's right-click menu can now be Hive's usual six (still the default), the
six you react with most, or six you pick and order yourself. You choose in Settings → Messages → Quick reactions.
Until you change it, nothing looks different.

## What changed

- **New setting "Quick reactions"** (Settings → Messages), with three choices in "Emoji to offer":
  - **Hive's default**: 👍 ❤️ 😂 😭 🔥 💀, as before. This is what everyone starts with, also with settings saved
    by an older Hive.
  - **My most used**: the six emoji you react with most. Hive counts the reactions you add (taking one away
    doesn't count) on this device; older reactions slowly count less, so the row follows what you use now. Until
    you've used six different ones, Hive's defaults fill the rest. A "Forget" button starts the count again.
  - **My own picks**: six slots. Click a slot to open the emoji picker for it (skin tone and the open server's own
    emoji work; picking an emoji that's already in the row swaps the two). Drag a slot onto another to move it
    (mouse or finger), or focus it and press Alt + ← / →. "Reset" puts Hive's six back.
- The page shows the row as it is right now ("Right now" in the first two modes).
- **The message menu** (right-click, long-press on a phone, the ⋯ button on a message, and the same in threads)
  shows the chosen row. The … after it still opens all emoji.
- **The emoji picker**: its "Frequently used" fallback (shown before you've used any emoji) is your row instead of
  the fixed six. **:emoji: suggestions** in the message box rank your row's emoji first, as they did the fixed six.
- The settings search finds it ("quick reactions", "most used", "favorite", "right-click", "reorder"...).
- The emoji picker now opens on top of a settings window when it's opened from one (before, it always went
  under any open dialog; only this new setting opens it from a dialog).

## Where to find it

- Settings (gear at the bottom left) → Messages → scroll to **Quick reactions** (below Greentext). Or type
  "quick reactions" in the settings search.
- To see the row: right-click any message (long-press on a phone, or hover it and click ⋯). Works in channels,
  DMs and threads.
- "My most used" only shows a different row after you've reacted to something on this device. On a new device it
  starts with Hive's defaults again (the counts are per device, the choice of mode and your own picks are synced).
- A server's own emoji in "My own picks" shows only in that server; everywhere else (other servers, DMs) one of
  Hive's defaults takes that slot. Custom emoji can't be picked in a DM (the picker has none there).
- Nothing is behind a switch; checked after a reload (mode and picks stay).

## Design decisions

- **Counts per device, choice synced.** The mode and your six picks live in the synced settings (`prefs.qr`). The
  usage counts do not: syncing them would mean an account save after every reaction, and two devices would
  overwrite each other's counts (the settings sync is last-write-wins on the whole object). The UI says "counted
  on this device only (not synced with your account)".
- **Decay per reaction, not per day.** Each new reaction makes all scores 2 % smaller before adding 1 to its own
  (half after about 35 reactions). No timers and no clock needed; it only does work when you react.
- **A select, not radio buttons.** Three choices with a one-line description under the label fit the redesign's row
  system (label left, control right) and stay one row on phones too.
- **Slots keep their place.** In "My own picks", a slot that can't be used here (another server's emoji) gets a
  default in that same place, so the others don't shift around.
- **No quick row added to the hover toolbar.** The hover toolbar has only "React" (opens the full picker) and ⋯
  (opens the menu with the row); there was no second quick row to keep in step. Long-press and threads go through
  the same menu, so they were consistent by themselves.
- **Drop target is the slot that's lit up**, not whatever is under the pointer at release: what you see is where
  it lands.
- **Apple design skill (reference only):** menus.md / context-menus.md (keep the most-used items first, keep
  placement stable: the row stays in place and the … stays last), accessibility.md (every slot is a labelled button
  "Quick reaction 2 of 6: red heart", keyboard reorder with a description read out, 40 px targets, focus returns to
  the slot after a pick or move, a forced-colours outline for the drop target).

## Code map

- `app.js` `normQr` (next to `normPrefs`): cleans `prefs.qr`; always six different picks, gaps filled with the
  defaults. Has its own copy of the custom emoji token pattern because it runs while prefs load, before `CEMO_ONE`
  exists.
- `app.js` `normPrefs`: `qr: normQr(o.qr)`. `NEWER_PREFS` gets `"qr"`, so settings saved by an older Hive (which
  drops the key) keep this device's choice instead of resetting it.
- `app.js` "quick reactions" section after `emojiMenu`: `qrCounts` / `qrCount` / `qrForget` (the per-device counts),
  `qrUsable` (a server's emoji only in that server), `quickRow(s)` (the six for a server or DM), `setQr`.
- `app.js` `react`: after a successful add (not a removal) calls `qrCount`.
- `app.js` `messageMenu`: the row is `quickRow(s)`, labelled "Quick reactions". `menuEmojiRow`: draws a server's
  `<:name:id>` emoji as its picture, row gets `role="group"` + label when given one.
- `app.js` `updateEmojiSug` (`fav`) and `openEmojiPicker` ("Frequently used" fallback) use `quickRow()`.
  `openEmojiPicker` appends to the top open dialog (like `openMenu`).
- `app.js` `usQuickReact` (before `usMessages`, called from it after the greentext part), `US_FIND` entry.
- `style.css` after `.us-pill`: `.us-qr`, `.us-qr-slot` (and `.edit`, `.dragging`, `.lift`, `.drop`, forced colours).

## Formats

- Synced settings (`hive-prefs` and the account copy), new key, ignored by older Hive versions:
  `qr: { mode: "hive" | "used" | "mine", picks: ["<emoji>", "<emoji>", "<emoji>", "<emoji>", "<emoji>", "<emoji>"] }`.
  A pick is one emoji or a server emoji token `<:name:id>`. Missing or broken: mode "hive", default picks.
- This device only, per person: localStorage `hive-react-counts` = `{ "<emoji>": <score>, ... }`, at most 24
  entries, scores with two decimals (a few hundred bytes). Not in the synced settings, not exported.

## Tests

- `node --check app.js`: passed.
- `node tools/theme-codes.test.mjs`: 492931 / 492931 checks passed.
- `node plugins/tests/check-sandbox.mjs`: sandbox CSP ok (plugin runtime and index.html not changed).
- `node mcp/test.mjs --offline`: not run (mcp/ not touched).
- Demo-tested in the built-in browser pane (`?demo=alice`, port 8792, one tab, closed after): Settings → Messages
  in all three modes; clicking a slot opened the picker above the settings window, picking an emoji already in the
  row swapped the two and focus came back to the slot; Alt + → moved a slot; a mouse drag of slot 6 onto slot 1
  moved it; mode and picks stayed after a reload; the right-click menu showed the own picks; four reactions from
  the menu were counted (a second click on the same emoji, which removes it, was not), "My most used" then showed
  them first in both the settings and the menu; phone width 375 px, no sideways scroll; `normQr` with duplicates,
  junk and a custom emoji token.
- **Not tested:** a real phone (long-press and finger drag), a screen reader, a server with its own emoji in a
  slot (the code path is the same as the picker's), sync between two real accounts/devices (only the code pattern
  of `NEWER_PREFS`), Firefox and Safari, Light/Dark beyond the default theme.

## Known limits and risks

- The emoji names read out for the slots come from the picker's emoji data; before that has loaded once, a screen
  reader reads the emoji character itself (which most read by name anyway).
- "My most used" counts only reactions added from this version on; reactions from before aren't counted.
- Two tabs on the same device both write the counts; they read the stored counts fresh each time, so nothing is lost beyond a reaction made at the very same moment.
- An older Hive tab that saves settings drops `qr` from the account copy; this device keeps its own choice (the
  `NEWER_PREFS` rule), but a third device that loads in between gets Hive's default until this one saves again.
  Same as every other newer setting.
- Very long emoji (some family sequences with skin tones over 32 characters) don't pass `oneEmoji` and fall back to a
  default in their slot.

## Follow-ups

- Maybe: show the quick row in the hover toolbar too (a Discord-like strip), as a separate setting.
- Maybe: let "My most used" start from the recently used list instead of the defaults.

## Ivo must do

- nothing (no SQL, no settings; merge when happy).

## Commits

- `f91df94` Quick reactions: Hive's default, my most used, or my own picks (Settings → Messages)
- the report commit: "Report: Quick reactions: most used or your own picks"
- Worktree: `C:\Users\IVOPET~1\AppData\Local\Temp\claude\b5c4a843fdcc578e\11010564-918b-447c-840f-42683ea69b26\scratchpad\wt-quickreact` (work PC), pushed: no, uncommitted files: none.
