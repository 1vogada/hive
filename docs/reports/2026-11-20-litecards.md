---
date: 2026-11-20
branch: litecards
base: 2ce63db
commit: ee42d06
merged: no   # the main session sets "<yyyy-mm-dd> into main" when it merges
task: "Lite card themes"
status: done
pc: work PC
---

# Lite card themes

## In short

Hive has six new built-in themes that show the channel list and the member list as rounded cards, like Glasswing does,
but calm: solid colours like the stock themes, no glass, no moving background, no glow, no sparkle. Two are light
(Daylight, Linen) and four dark (Graphite, Onyx, Harbor, Moss). Their cards stay visible with Theme effects set to Calm,
with Lighter effects on and with reduced motion; only Theme effects Off turns them back into plain lists.

## What changed

- Six new themes in the theme picker, right after the stock themes (after Blossom, before Neon Hive):
  - **Daylight**: light grey and blue, lists as cards (light).
  - **Linen**: warm light with honey, lists as cards (light).
  - **Graphite**: neutral dark grey with honey, lists as cards.
  - **Onyx**: true black and soft blue, lists as cards (for OLED screens).
  - **Harbor**: navy and sky blue, lists as cards.
  - **Moss**: dark green and sage, lists as cards.
- Each channel and each member is a soft card: a light wash of the theme's accent, a thin accent border, 8 px corners,
  3 px between cards; the open channel's card is a little stronger. With Theme effects Full and animations allowed, a
  hovered card slides 3 px (channel list to the right, member list to the left). No knock and no chips.
- The theme cards in the picker for these themes carry a small **cards** badge (instead of "✨ effects") and their
  swatch shows two small cards in its sidebar. Glasswing's swatch now shows the cards too.
- The "Theme effects" setting's text now says it covers the list cards of themes marked "cards" too, and that Calm
  keeps the cards.

## Where to find it

- Fresh page load → your panel at the bottom left → ⚙ (settings) → **Appearance** → **Theme**: the third row of the
  grid starts with Daylight and Linen, the next row has Graphite, Onyx, Harbor and Moss. Click one; it applies right
  away. Also in first-time setup ("Pick a look") and in the small Appearance dialog's Theme list (same order).
- The cards show in the channel list (always) and in the member list (open the member list with the people icon in the
  channel header; on windows narrower than 1001 px it is a drawer).
- **Hidden when:** Settings → Accessibility → Theme effects is **Off** (plain lists then, the colours stay). The 3 px
  slide only happens with Theme effects **Full**, Animations allowed, no reduced motion on the device, and a mouse.

## Design decisions

- **Built from the existing effect switches, no new format.** The themes are presets with `fx: { cards, memCards, cl, ml }`
  only. Every value is one the card fine-tuning already has, so share codes, stored themes and older Hive versions are
  untouched. Built-ins are referenced by id, as before.
- **What each effect level does for cards (found, not changed):** the cards themselves are plain CSS on the list rows
  (`html.fx-cards`, `html.fxm-cards`). Motion is gated separately by `html.fx-move`, which only exists with Theme
  effects Full plus motion allowed. So:
  - Full: cards, plus the slide.
  - Calm: cards, static (theme.js leaves out `fx-move`; app.js adds no listeners).
  - Lighter effects: cards unchanged. It only swaps live blur for a tint and stops chips, and these themes have neither.
  - Reduced motion (system or Animations → Reduce motion): cards, static.
  - Off: no cards. Off removes every theme effect, and these cards are a theme effect. Showing them anyway would override
    the user's own choice (Ivo's rule), so I left it. Nobody's level was changed.
  So "cards for everyone on Calm / Lighter" already worked with no hack; only Off hides them, on purpose.
- **No listeners:** knock 0 and chips 0 mean app.js `cardFxSync` adds no `transitionend` listener for these themes,
  so they cost nothing per hover beyond a CSS transition.
- **Placement:** directly after the stock themes in `PRESET_ORDER`, in the same grid. A separate "Card themes" heading
  would have split the picker's single radio group (arrow-key navigation) for little gain; the "cards" badge shows the
  group instead.
- **Colours:** after the Apple design skill's restraint and colour guidance: a neutral or tinted solid base, one accent
  per theme, the accent only on what is chosen (open card, buttons). Daylight follows the iOS grouped-list greys.
  Muted text was set slightly stronger than the default so that offline member names stay at 4.5:1 even on a hovered
  or open card. The existing checks don't cover that case; these themes pass it anyway.
- **Message bubbles:** none (stock look), as the stock themes do.

## Code map

- `theme.js`: `CARD_FX` (new, above `PRESETS`): the shared effects of the card themes; `PRESETS.cardday`, `cardlinen`,
  `cardgraph`, `cardonyx`, `cardharbor`, `cardmoss`; `PRESET_ORDER` lists them after `blossom`; `fxCardsOnly(fx)` (new,
  exported on `HiveTheme`): true when the effects are only the two lists as solid cards.
- `app.js`: `usFxBadge` shows "cards" for `fxCardsOnly` themes; the theme card's tooltip says "(lists as cards)";
  Theme effects descriptions (Accessibility row, Appearance pointer row) mention the cards.
- `style.css`: `.us-tsw.fx-cards .us-tsw-side::before/::after`: two small cards in a theme swatch's sidebar.
- `tools/theme-codes.test.mjs`: a new block for the card themes.

## Formats

none. New preset ids `cardday`, `cardlinen`, `cardgraph`, `cardonyx`, `cardharbor`, `cardmoss` are stored in
`hive-theme` like any built-in id. An older Hive that doesn't know an id falls back to "Match my system", as it did when
earlier built-ins were added.

## Tests

- `node --check app.js`: ok.
- `node --check theme.js`: ok.
- `node tools/theme-codes.test.mjs`: 493106 / 493106 passed. That includes the existing round-trip checks for every
  built-in, plus new ones: at least four card themes, two light; only cards in their effects; every readability check
  passes; cards present with and without motion; no other effect classes; knock 0, chips 0, slide ≤ 4 px; text and muted
  text ≥ 4.5:1 on the resting, hovered and open card in both lists; no "cards" badge on any other built-in; all built-in
  names unique.
- `node plugins/tests/check-sandbox.mjs`: sandbox CSP ok (no change needed).
- Readability per theme (the theme editor's contrast list, `HiveTheme.checks`): all rows pass. Channel names in the
  channel list 5.1–5.9:1, muted text in the member list 5.2–6.0:1, muted on a hovered card ≥ 4.86:1.
- Demo-tested (built-in browser pane, `?demo=alice`, one tab): Daylight (light) and Harbor (dark) on the main page,
  with the channel cards visible; Settings → Appearance theme grid with the six new themes, their "cards" badges and swatches.
- **Not tested:** the member list with two or more members (the demo servers had only Alice). It uses the same CSS as
  the channel cards and the contrast is covered by the tests. Calm / Off / Lighter effects were checked in the unit
  tests (classes with and without motion), not clicked through in the browser. Phone width not checked.

## Known limits and risks

- With Theme effects Off the six themes look like plain stock themes (by design, see above).
- The cards' border strength is fixed by the existing code (accent at 30 % on light themes, 22 % on dark). On the light
  themes it reads as a clear blue or honey outline. A softer line would need a new fine-tuning value, which means a
  share-code format change, so I left it.
- Glasswing's picker swatch now also shows the small cards (same CSS hook). Intended, but it is a visible change to an
  existing theme card.

## Follow-ups

- Look at the member list with several people in one of the new themes (a second demo tab with `?demo=bob` joining).
- If Ivo wants the cards even with Theme effects Off, that would need a deliberate setting of his own choosing, not an
  automatic exception.

## Ivo must do

nothing

## Commits

- `ee42d06` Lite card themes: Daylight, Linen, Graphite, Onyx, Harbor, Moss
- Worktree: `wt-litecards` in the session scratchpad (work PC), pushed: no, uncommitted files: none.
