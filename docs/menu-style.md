# The look of menus, dialogs and settings

One set of parts for every right-click menu, dialog and settings page, in every theme. They use the theme's own colours
and nothing else, so a custom theme gets them too. The tokens are at the top of `src/css/base.css`.

| Part | How it looks | Where |
|---|---|---|
| Button | `--btn` fill, `--btn-line` edge, 34 px high; `primary` for the main one, `ghost` for Cancel | `base.css`, `dialogs.css` |
| Red button | only for what takes something away or can't be undone (`DANGER` in `src/ui/dialogs.js`, or `danger: true`) | `confirmBox`, `ask` |
| Text field, drop-down, text box | `--field` fill, `--ctl-line` edge (just over 3:1 in every theme, so calm but visible) | `dialogs.css` |
| Drop-down | Hive's own chevron, the same width as the others in its list (`--ctl-w`) | `base.css`, `settings.css` |
| Slider | a thin track (`--track`) filled with the accent, a round thumb, the value beside it; `usRange`, or `rangeFill` for one built elsewhere | `base.css` |
| On/off setting | a row with a switch on the right: `usRow` + `usSwitch`, or `srvSwitch` in Server and Channel settings | `settings.css` |
| Picking several things | tick boxes | `dialogs.css` |
| Picking one | an outlined group of rows, the picked one tinted: `usRadios`, or `.inv-appr` inside a panel | `settings.css`, `dialogs.css` |
| Section | heading above, panel under it: `usH` + rows, or `srvCard(title, ...)`; no heading if it repeats the page's title | `settings-dialog.js` |
| Text sizes | page title 22, section 17, body 15, row 14, helper 13, caption 12 (`--fs-*`); headings in sentence case | `base.css` |
| Corners | small 6, controls 8, panels, dialogs and menus 12 (`--r-*`); pills 999 px | `base.css` |

## The theme editor

Every section is built from the same rows, `src/settings/editor-parts.js`: `tedSwitch`, `tedSelect`, `tedRange`,
`tedColor`, and `tedGroup` for a few rows that need a common name. Never build a control there by hand.

- A row is the name with a short line under it on the left and one control on the right. Rows run edge to edge with a
  hairline between them; there is no box inside a section.
- On or off is always a switch, never a tick box.
- A colour that can follow the theme says what it follows under its name ("Same as the accent"). Picking a colour makes
  it your own and shows Reset, which puts it back.
- A setting that waits for another one is dimmed with the reason, not hidden.
- What a setting does goes in the line under its name; at most one short note at the end of a section.
- The options of one switch (Card options, Glass card options) sit one step in, under it.

`node tools/check.mjs` refuses a plain `font-size: 13px` or `border-radius: 8px` in these stylesheets: use the token.
Messages, the message box and the lists keep their own sizes (they follow the message text size and the theme).
