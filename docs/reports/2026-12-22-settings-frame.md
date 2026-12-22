# Settings: one frame, no leak between accounts, faster (22 Dec 2026)

Ivo asked for a refactor of settings and functionality, with speed and security. The restyle of the menus comes next, on
top of this.

## One frame

User, Server and Channel settings each built their own section list, page, close button and phone layout. Now
`src/settings/frame.js` draws all three: `settingsDialog` makes the dialog, `drawFrame` the list and the page. The list is
only rebuilt when it changes; a redraw of the page keeps its scroll and focus; arrow keys work in every list; a phone
shows the list first, then the page with a back button. The old styles (`.srv-wrap`, `.srv-nav`, `.srv-body`, `.srv-tabs`)
are gone.

## Security: a second account on the same device

Found and reproduced on main in demo mode. When alice signed out and carol signed in on the same browser:

- alice's friends, DM list and groups (with the groups' secrets) were merged into carol's account;
- alice's settings could be uploaded as carol's;
- alice's AI key, name and profile, drafts, server keys, previous identities and plugins stayed on the device.

Now `identitySync` (`src/account/vault.js`) clears those when the account's identity belongs to somebody else
(`takeoverWipe`), before the new identity is stored, and settings carry an owner tag (`hive-settings-of`) so one person's
never upload to another's account. Cost, on purpose: the first person's unsent drafts, plugins and AI key on that device
are deleted, since they exist only there. A first sign-in on a device that never had an account keeps its things, as before.

`tools/bench/takeover.mjs` checks it (fails on the old code). Also: settings read from the account or an import
file are looked up by own keys only (`isKey`), so a name such as `constructor` is refused.

## Speed (4x slower CPU)

| | before | after |
|---|---|---|
| Synced settings that change nothing (every signed-in start) | 235-490 ms | 20-34 ms |
| Going back to Appearance: script | 74 ms | 17 ms |
| Going back to Appearance: next frame | 113 ms | 89 ms |

Opening Appearance the first time, the start-up and switching channels are unchanged within noise. `content-visibility`
on the theme cards was slower, so it isn't used.

## Checked

- `tools/test.mjs`: everything passes except claude-bot's "killed bot process" test, which fails on main here too.
- `theme-codes.test.mjs`: 474,768 of 474,769; the one failure is the same on main (a size limit in the test).
- `tools/bench/dom.mjs`, main vs branch: all same. Plugin attack tests: the same 466 passed and 17 known failures as main.
- All 82 User settings search entries land on their setting; arrow keys, Escape and focus in all three settings pages.
