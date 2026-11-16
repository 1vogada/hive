---
date: 2026-11-16
branch: ctxgroups
base: a06beaf
commit: 25beffb
merged: no   # the main session sets "<yyyy-mm-dd> into main" when it merges
task: "Grouped context menus"
status: done
pc: home PC
---

# Grouped context menus

## In short

There is a new switch, Settings → Appearance → Menus → "Group long menus". When it is on, long right-click
menus (channel, category, message, member, server, DM and a few plugin menus) are split into sections you can
open and close: Actions, Notifications, Organise, Edit & settings, Copy & share, Plugins, and Danger zone at
the bottom. Each kind of menu remembers which sections you left open. The switch is off by default, and off
the menus are exactly what they were.

## What changed

- New setting "Group long menus" in Settings → Appearance (its own "Menus" heading under Message display), and
  the same as a tick box in the quick Appearance dialog. Off by default, also for everyone whose saved settings
  are older than this.
- With it on, long menus show section headers with an arrow and a count. Click (or tap, or Enter / Space) a
  header to open or close its section. Delete, Clear, Leave, Kick, Ban, Timeout, Block, Remove friend, Transfer
  ownership and every other red entry sit in "Danger zone", always last and closed until you open it.
- What is open is remembered per kind of menu and synced with the account like other settings. Starting state:
  channel → Notifications; category → Organise; message → Actions, Edit & settings, Copy & share; server →
  Notifications, Edit & settings; member, DM, friend, plugin → Actions.
- "Reset open sections" button under the switch (shown once some section was toggled) goes back to those
  defaults.
- Keyboard: ↑/↓ move over headers and the entries of open sections; Enter/Space on a header toggles it;
  ← closes the section the focus is in and moves focus to its header; → on a header opens it. Enter on an
  entry, → on a ▸ entry (Roles, Issue status) and Escape work as before.
- README: new section "Grouped menus" and a line in the feature list.

## Where to find it

- The switch: from a fresh page load, ⚙ (bottom left, next to your name) → Settings opens on the last section
  used → "Appearance" in the left list → scroll past "Message display" → heading "Menus" → "Group long
  menus". On a phone (≤ 680 px) Settings first shows the section list: tap Appearance, then scroll.
- Second place: right-click ⚙ → "Appearance…" → tick "Group long right-click menus into sections".
- The grouped menus themselves: with the switch on, right-click (long-press on a phone) a channel, a category
  name, a message, a member's name or picture (member list, message author, @mention), a server icon or the
  server name, or a conversation in the DM list.
- When it is hidden / stays flat:
  - the switch is off (the default);
  - the menu has fewer than 6 entries, or all its entries fall in one section. This depends on rights: a
    plain member's channel menu or their own member menu is often short and stays flat. A server owner or
    admin sees the grouped version of most menus;
  - menus that already have their own headings stay flat on purpose: ⚙ quick settings, notification sound,
    threads list, pinned list, issue board, the message-box plugin menu;
  - friend menus (Friends page ⋯ or right-click) are tagged but never have 6 entries, so they are always flat;
  - the plugin menus (🧩 in the channel header, a plugin's own menu on the chat, the "plugins in use" chip)
    only group when several plugins are running and the menu gets long enough.
- "Reset open sections" only shows when the switch is on and at least one section was toggled.
- Checked after a reload: the switch, and which sections were open, survive a reload.

## Design decisions

- **Appearance, not Chat box.** Chat box is about the message box and how messages are sent and shown. This
  setting changes how a piece of the interface looks and is laid out, next to UI icons, compact mode and
  animations, so Appearance is where people will look for it.
- **Central, in `openMenu`.** Callers only pass a kind (a new 5th argument). Each entry's section comes from,
  in order: an explicit `group` on the item (used for plugin entries in the channel and message menus), its
  `danger` flag (so every red entry lands in Danger zone), a list of label patterns (`MENU_RULES`), else
  "Actions". No menu was rewritten by hand; a new entry in an existing menu gets a section by its wording.
- **Off is the old code path.** `openMenu` with the switch off (or no kind) runs the same loop as before; the
  item and emoji-row builders were only moved into `menuItemBtn` / `menuEmojiRow`. Checked by rendering the
  channel, message, member, server and new-channel menus in this branch and in a copy of main for the same
  demo user and comparing the menu HTML and the focused element: identical (only the on-screen position
  differed, because the two tabs had different sizes).
- **Headers are `role="menuitem"` buttons with `aria-expanded` and `aria-controls`,** not plain buttons: inside a
  `role="menu"` only menu items, groups and separators are allowed, so a plain button would break the menu for
  screen readers. Each section is `role="group"` with `aria-labelledby` pointing to its header. The header's
  name includes the count ("Danger zone, 2 items").
- **The open/closed state syncs** with the account (it's small, and the same menus on every device feel the
  same). It lives in a new top-level `prefs.menus` added to `NEWER_PREFS`, so settings saved by an older Hive
  (which drops `menus`) keep this device's choice, the same rule `chat` and `icons` follow.
- **Short menus stay flat** (fewer than 6 entries or only one section): sections in a 4-entry menu only add
  clicks.
- **Message menu opens three sections by default** (Actions, Edit & settings, Copy & share) because Reply,
  Edit and Copy text are the everyday ones; the server menu opens Notifications and Edit & settings.
- Sections that would be empty are left out; one-entry sections are kept (Channel info alone in Actions) so an
  entry is always in the same place.
- Phones: Hive's menus are popovers at every width (there is no sheet style), so the grouped menu is the same
  popover; headers are 40 px tall on touch screens. The menu scrolls inside itself if a section makes it
  taller than the screen, and moves up when an opened section would go off the bottom.

## Code map

- `app.js`, section "right-click menus":
  - `openMenu(x, y, items, owner, kind)`: new `kind`; grouped → `menuFillGrouped`, else the old flat loop.
    Its keydown handler skips entries in closed sections and handles ←/→ on sections.
  - `menuItemBtn(it)`, `menuEmojiRow(it)`: the old item and emoji-row builders, moved out unchanged.
  - "grouped menus" block: `MENU_GROUPS` (order and names), `MENU_OPEN` (default open sections per kind),
    `MENU_MIN` (6), `MENU_RULES` (label patterns), `menuGroupOf(it)`, `menuGroups(items, kind)` (null = flat),
    `menuOpenState(kind, keys)`, `menuFillGrouped(m, grouped, kind)` (headers, groups, `h._set(open, save)`),
    `normMenus(o)`, `setMenusGrouped(on)`, `resetMenuSections()`.
- Callers that now pass a kind: `messageMenu` ("message"), `channelMenu` ("channel"), `categoryMenu`
  ("category"), `serverMenuAt` ("server"), `memberMenu`, `memberActions`, the profile card ⋯ ("member"),
  `dmMenu`, `dmBubbleMenu` ("dm"), `friendRow`'s ⋯ and right-click ("friend"), `plToolbarMenu`, `plOvMenu`,
  `plPrivacyMenu` ("plugin"). `pluginChanItems` and `pluginMsgItems` mark their entries `group: "plugin"`.
- `openMemberRoles` (Edit roles… → Server settings → Members): if the Roles entry is in a closed section it
  opens that section first (without remembering it), then opens Roles ▸ as before.
- `normPrefs`: `menus: normMenus(o.menus)`; `NEWER_PREFS` gains "menus"; the prefs comment lists it.
- `appearanceDialog` (quick dialog) and `usAppearance` (Settings → Appearance): the switch and the reset button.
- `window.hiveTest` (demo only): `menuGroups, menuGroupOf, menuOpenState, normMenus, setMenusGrouped,
  resetMenuSections, openMenu, closeMenu, channelMenu, categoryMenu, messageMenu, memberMenu, memberActions,
  serverMenuAt, dmMenu, MENU_GROUPS, MENU_OPEN, MENU_MIN, menuEl()`.
- `style.css`, after the submenu rules: `.ctx .ctx-gh` (header, hover, focus ring, danger colour, arrow that
  turns with `--m-quick`), `.ctx .ctx-g[hidden]`, taller headers under `(hover: none)`, forced-colors focus.
- `README.md`: "Grouped menus" section (before "Clearing a channel") and a feature-list line.

## Formats

`hive-prefs` (and the synced account settings, which carry the whole prefs object) gain one key:

```
"menus": { "grouped": false, "open": { "<kind>": { "<group>": true | false } } }
```

- kinds used now: channel, category, message, member, server, dm, friend, plugin; groups: main, notify, org,
  edit, share, plugin, danger.
- Normalised on load and on sync: `grouped` is true only for the boolean `true`; under `open`, kind and group
  names must be 1-20 lowercase letters (unknown ones from a newer Hive are kept), values must be booleans,
  anything else is dropped (at most 40 kinds × 20 groups). Missing key → `{grouped: false, open: {}}`.
- A synced save without `menus` (older Hive) keeps this device's value.

## Tests

- `node plugins/tests/check-sandbox.mjs`: passes (sandbox CSP ok).
- `node mcp/test.mjs --offline`: 406 passed, 0 failed (an earlier run had 2 to 4 timing failures in claude-channel / protected-server steps; a copy of main showed the same kind of flaky failure under the same load, and the rerun was clean)
- Demo-tested in the desktop app's browser pane, `?demo=alice` (server owner) with a second tab `?demo=bob`:
  - switch off: channel, message, member, server, new-channel menus flat; DOM and focus identical to main
    (copy of main served separately, same demo user and steps);
  - switch on, via Settings → Appearance and via the quick Appearance dialog: channel (also with a category and
    Move up/down), category, message (own and someone else's), member (list, message author, Server settings
    member menu), server (rail and server name), DM menu; short menus (own member menu, new-channel, home)
    stay flat; a menu with a heading in the middle stays flat; a menu without a kind stays flat; plugin entries
    with `group: "plugin"` get their own section (synthetic menu); Roles ▸ inside a section;
  - keyboard with real key presses: ↑/↓ skip closed sections, Enter and Space toggle a header, ← on an entry
    closes its section and focuses the header, → on a header opens it, Enter on an entry runs it and closes
    the menu, Escape closes;
  - attributes: headers `role=menuitem`, `aria-expanded`, `aria-controls` → the group's id, group
    `role=group` + `aria-labelledby` → the header;
  - remembered state survives a reload; old prefs without `menus` load as off; bad stored values normalised
    (`grouped: "true"`, `1`, arrays, bad kind/group names, non-boolean values); synced settings without
    `menus` keep the device's, with `menus` apply it;
  - 1300 px light and dark, a preset theme (Grape), reduced motion (arrow transition 0), 375 px mobile preset
    (touch: 40 px headers, no horizontal scroll, tap on a header opens it and the menu stays open);
  - Edit roles… from a member menu opens the closed Edit & settings section and Roles ▸.
- **Not tested:** a real screen reader (only the attributes were checked); the plugin menus with real
  running plugins (only a synthetic menu of the same shape); a real phone (only the 375 px emulation);
  sync between two signed-in devices (only `applySynced` called directly, demo mode has no accounts);
  Windows high-contrast mode.

## Known limits and risks

- Sections come from label patterns. A new menu entry whose wording matches nothing lands in "Actions"; one
  whose wording starts like another group's verb ("Move…", "Copy…", "Change…") lands there. Give it a
  `group` to place it explicitly.
- Some placements are judgement calls: "Close conversation" is in Actions (not destructive, the DM can be
  reopened), "Remove timeout" in Edit & settings, receipts / Preview before sending / disappearing messages
  in Edit & settings, Remind me in Notifications.
- Friend menus never reach 6 entries, so they never group; there is no thread right-click menu in Hive today
  (threads have header buttons; right-clicking a message in a thread gives the message menu, which groups).
- `openMenu`'s 5th argument is new. Any later code that calls `openMenu` without it gets a flat menu, which is
  safe.
- Code that looks inside an open menu for a specific entry (only `openMemberRoles` does today) must open a
  closed section first; `openMemberRoles` does.

## Follow-ups

- Listen with NVDA or VoiceOver once, to hear how "menu item, collapsed" reads on the headers.
- If Ivo wants, a per-menu "always flat" exception or a different minimum length (now 6).
- Tag new menu entries with `group` when they are added, instead of relying on the label patterns.

## Ivo must do

- nothing (no SQL, no config). Merge and deploy as usual when happy; the setting is off until each person
  turns it on.

## Commits

- `25beffb` Grouped context menus: a setting that puts long right-click menus in sections
- Worktree: `C:\Users\GADA-PC\Desktop\hive\.claude\worktrees\ctxgroups` (home PC), pushed: no, uncommitted
  files: none.
