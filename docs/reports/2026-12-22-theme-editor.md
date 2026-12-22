# The theme pages in the shared style (22 December 2026)

The menu restyle of the same day (2026-12-22-menu-style.md) checked the theme editor only with its sections folded. Ivo
opened Bubbles and found the old look. This time every section was opened, with every switch in it on.

## What was wrong

- Tick boxes next to switches for the same kind of setting, and two different sizes of tick box.
- Drop-downs as wide as their text, so no two lined up, with a bright edge and the browser's own arrow.
- The browser's grey slider track with an outline; in the list options, sliders under their label instead of beside it.
- The gradient editor as a dark box in a box, with a box around each colour.
- Rows with 2 to 14 px between them, some with a line between them and most without.
- Paragraphs of small print under most sections.
- A frame around the whole editor, and a save bar of its own.
- On the Appearance page: the Background settings outside any panel, "Add a theme someone shared" with a smaller
  heading, "Match my system" cut off. On Accessibility: the high contrast buttons outside their row.

## What changed

- `src/settings/editor-parts.js`: one builder per kind of row, used by every section (rules: docs/menu-style.md).
- Automatic colours: the tick box is gone. The row says what the colour follows, picking one makes it yours, Reset puts
  it back. They all have a #hex field now. Automatic colours follow a change of the theme's colours right away.
- One drop-down and one slider for the whole app (`base.css`), in one column of equal width in the settings and in the
  quick Appearance dialog. Dark themes get a quieter edge on fields (`--ctl-line`, still 3:1).
- The small print became a short line under the setting it is about.
- On a phone the readability list starts folded, so the preview takes less of the screen.

The theme format, theme codes and saved themes are unchanged.

## Checks

Every control of the editor with everything on (178) changes the theme, and each of the 11 automatic colours goes back
with Reset. No row overflows at 390, 900, 1000 and 1400 px. Looked at in Midnight, Light, Dark, Deep sea, Paper and
Glasswing.
