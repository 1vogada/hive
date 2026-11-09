---
date: 2026-11-09
branch: scrollbars
base: 94c8515
commit: ee693ac
merged: no   # the main session sets "<yyyy-mm-dd> into main" when it merges
task: "Pretty, themeable scrollbars"
status: done
pc: work PC
---

# Pretty, themeable scrollbars

## In short

Every scrollbar in Hive is now a thin, rounded thumb in the theme's own colours, with no grey arrow buttons, and
it gets a little stronger under the mouse. A custom theme can pick the scrollbar colour, make it wider, square
it off, or hide it until you scroll or point at an area, and those choices travel with the theme's share code.
The High contrast theme gets a wide, light thumb on a visible track.

## What changed

- Chat log, channel list, member list, server rail, settings pages, dialogs, menus, emoji picker, code blocks,
  thread panel and the panels around plugins: themed scrollbars instead of the browser's grey ones.
- Settings → Appearance → New theme / Edit: a "Scrollbars" block with Thumb (a colour, or "Automatic"), Width
  (Thin / Normal), Style (Rounded / Square) and Show (Always / Only while scrolling or pointed at). The preview
  shows the scrollbar; the contrast list has "Scrollbar against the background" (aim 2:1).
- "Only while scrolling": the thumb is hidden until that area scrolls (then for 1 s), is hovered or holds the
  keyboard focus.
- Devices that ask for more contrast get the stronger thumb all the time plus a track. Windows high-contrast
  mode keeps the system's own scrollbars.

## Design decisions

- **Webkit pseudo-elements for Chromium, standard properties only for Firefox.** In Chromium 121+ setting
  `scrollbar-width` or `scrollbar-color` on an element turns `::-webkit-scrollbar*` off for it, and the standard
  look keeps the arrow buttons on Windows and has no rounded inset thumb or hover colour. So the standard
  properties sit inside `@supports not selector(::-webkit-scrollbar)`, which only Firefox matches. Chrome, Edge,
  Brave, Opera and Safari get the full look.
- **Options live in the custom theme, not in device prefs.** They are part of how a theme looks and Ivo asked
  for them "in the custom themes"; this way they also go into the share code. Presets use the defaults (thin,
  rounded, always; High contrast: normal width). To change them for a preset, start a custom theme from it.
- **Share code stays backward compatible.** A theme with default scrollbars produces exactly the old code, so an
  older Hive still imports it. Non-default ones use two new flag bits (8: thumb colour, 16: one options byte); an
  older Hive refuses those as "not a Hive theme code" rather than importing them wrong.
- **Older Hive versions syncing settings.** Their `normThemes` drops the new fields. Like `NEWER_PREFS`, but per
  theme: a synced theme without a `scroll` key keeps this device's thumb colour and options for that theme id.
- **Derived thumb is a solid colour** between background and text, pushed to at least 2:1 against the
  background (hover 3:1), so the contrast check can measure it.
- **No fade in Chromium.** Webkit scrollbars can't be animated; the thumb appears and disappears. Firefox fades
  it (0.25 s), switched off by the existing reduced-motion rules.

## Code map

- `style.css`: the `--scroll-*` tokens in the `:root` / dark blocks (light, dark, system); the "scrollbars"
  section at the end (webkit rules, `.sb-auto` rules, Firefox `@supports` block, `prefers-contrast` block);
  `.us-mini-sb` (preview scrollbar) and `.us-ted-sub`.
- `theme.js`: `VARS` (six scroll tokens), `SCROLL_DEFAULT`, `normScroll`, `derive(b, over, scroll)`, the High
  contrast preset's `over` + `scroll`, `normColors` (`sb`), `normThemes` (`scroll`), `resolve`, `baseOf`,
  `scrollOf`, `encode` / `decode` (`OPT` + `SCROLL_BITS`, `CODE_RE`), `checks`, `apply` (`html.sb-auto`), the
  capture `scroll` listener (`.sb-on`).
- `app.js`: `usMini` (preview scrollbar), `saveCustomTheme` (stores `scroll`), `usAppearance` (new theme / import
  pass `scroll`), `usThemeEditor` (Scrollbars block, `derive` with options, Copy code), `applySynced` (keeps this
  device's scrollbar fields for themes an older Hive saved).

## Formats

- `prefs.themes[i]`: `{id, name, c: {bg, panel, text, accent, on, box, boxLine, sb}, scroll: {size, shape, show}}`;
  `c.sb` is `"#rrggbb"` or `""` (automatic); `size` `"thin" | "normal"`, `shape` `"round" | "square"`, `show`
  `"always" | "scrolling"`.
- Share code `hive-theme:<base64url>`: `[1, flags, bg, panel, text, accent, (on), (box), (boxLine), (sb), (options
  byte), name]`. Flags: 1 on, 2 box, 4 boxLine, 8 sb, 16 options byte. Options byte: 1 normal width, 2 square,
  4 only while scrolling (0 is refused). Up to 116 characters after the prefix.
- CSS custom properties: `--scroll-thumb`, `--scroll-thumb-hover`, `--scroll-track`, `--scroll-size`,
  `--scroll-radius`, `--scroll-fx`. Root classes: `sb-auto`; element class `sb-on` while scrolling.

## Tests

- `node mcp/test.mjs --offline`: 286 / 286.
- `node plugins/tests/check-sandbox.mjs`: ok (sandbox untouched).
- A node script run against theme.js and main's theme.js (not committed): old codes import in the new version,
  a default-scrollbar code is byte-identical to main's, main refuses flags 8/16, every option with a 60-byte name
  round-trips, 20 000 random codes never throw and only give valid shapes, older `normThemes` drops `scroll`.
- Demo-tested by hand in the desktop app's Chromium browser pane (alice, `node tools/serve-dev.mjs 8800`):
  before/after on Light; Blossom, Dark, Ocean (emoji picker and a code block's sideways bar), High contrast,
  Paper, Midnight, Grape; a custom pink theme with its own thumb colour and normal width (saved, kept after a
  reload, share code round trip in the page); "only while scrolling" (hidden, shown while the log scrolls,
  hidden again); phone width 375 px (log and the editor, no sideways overflow) with emoji UI icons.
- **Not tested:** Firefox and Safari (only by reading the rules), Windows high-contrast mode, `prefers-contrast:
  more`, an older Hive actually syncing over a newer one, a real account (Supabase), the content inside plugin
  frames.

## Known limits and risks

- Content inside plugin frames (`plugins/sandbox.html`) keeps the browser's scrollbars; changing that runtime
  changes its CSP hash, and another agent is working on plugins. The host panels around them are themed.
- Firefox can't do square thumbs or the hover colour; it uses `thin` / `auto` and the theme colours.
- Phones draw their own overlay scrollbars and mostly ignore all of this.
- In "only while scrolling" a scroller with keyboard focus inside keeps its thumb visible (on purpose).
- Presets can't change width, style or auto-hide without making a custom theme.

## Follow-ups

- Optionally pass `--scroll-*` to plugin frames (plTheme + a rule in sandbox.html) once the plugins work settles.
- Try in Firefox and Safari.

## Ivo must do

- nothing (no SQL, no settings). Merge when happy.

## Commits

- `ee693ac` Scrollbars: thin, rounded, in the theme's colours; custom themes set thumb, width, style, auto-hide
- Worktree: `C:\Users\IvoPetkovImkershop\AppData\Local\Temp\claude\b5c4a843fdcc578e\11010564-918b-447c-840f-42683ea69b26\scratchpad\wt-scrollbars` (work PC), pushed: no, uncommitted files: none.
