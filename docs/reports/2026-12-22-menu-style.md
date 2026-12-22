# One style for menus, dialogs and settings (22 Dec 2026)

Ivo: the styling of the menus was all over the place and should be consistent. Read as: every menu, dialog and settings
page, in every theme. The parts are described in [menu-style.md](../menu-style.md).

## What was different and is the same now

- Plain buttons had the panel's own colour and a hairline, so "Upload…" or "Change password" hardly showed in dark themes.
- Fields had two fills and two edges, one of them too faint; drop-downs in small dialogs a third look.
- On/off settings were switches in User settings and tick boxes in Server and Channel settings. All switches now.
- Choices of one were separate cards, bare radio buttons or a list. One outlined group now.
- Server and Channel settings had headings inside the panel, some repeating the page's title. Above it now, as in User settings.
- Small capitals as headings in the profile card, invites, the emoji picker, friends and plugins are sentence case.
- 12.5, 13.5 and 11.5 px text and corners of 5 to 14 px are the shared sizes.
- Every confirmation button was red, also Export. Red is only for deleting, leaving and the like; Delete server was not red and is.
- In the themes with effects, red buttons (Delete) showed in the accent colours. They are red now.
- "Remind me" and "New post" filled the whole screen without margins. They are normal dialogs.
- A group with one setting had no bottom edge.
- Green text in Dark was too dark to read well (about 3:1): a lighter green. Green, red and yellow text of the other themes is
  checked against panels too.

## Checked

- Screenshots of 40 menus and dialogs and all settings pages in dark, light and at phone size.
- Contrast of buttons, fields and texts in all 23 built-in themes: text 4.5:1, field edges 3:1 or more.
- The tests of [settings-frame](2026-12-22-settings-frame.md), and the settings search still finds every setting.
