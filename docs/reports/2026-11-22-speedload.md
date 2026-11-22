---
date: 2026-11-22
branch: speedload
base: 0a165a8
commit: f83dae8
merged: no   # the main session sets "<yyyy-mm-dd> into main" when it merges
task: "Startup speed pass and loading screen"
status: done
pc: not stated (a third PC, not the work or home PC paths in HANDOFF)
---

# Startup speed pass and loading screen

## In short

Hive now downloads and runs about a sixth less JavaScript before its first screen: the Settings pages, the plugin
pages, the Server and Channel settings pages and a handful of dialogs load only when you first open them (a short
"Loading …" note may show the first time). The first paint no longer waits for the Supabase library either. While Hive
starts, a small honeycomb loading screen shows (only if starting takes longer than 0.2 s), in your theme's colours,
and it says so with a Reload link if starting fails or takes very long.

## What changed

- A loading screen from the first paint: seven honeycomb cells, the outer six filling with honey one after another.
  It fades in after 0.2 s (a fast start shows nothing) and fades out as soon as the open server is drawn, at the
  latest 2 s after Hive's own start drew its window. No minimum time.
- After 12 s it adds "Still starting: this is taking longer than usual." and a **Reload** link. If a start script
  can't be loaded (network, failed integrity check) or app.js throws before it runs, it says "Hive couldn't start"
  with **Reload** at once and stops moving.
- Settings, Settings → Plugins, the plugin gallery, the permission manager, Server settings, Channel settings, the
  invite dialog, the GIF picker, new poll / checklist, a forum's new post, Export messages, Clone channel and the quick
  Appearance dialog now load on first use. Behaviour is otherwise the same.
- The first time one of them opens on a slow connection: "Loading Settings…" (etc.) at the bottom after 0.3 s. If the
  file can't be loaded: "Couldn't load … Check your connection." with **Try again** and **Close**. If the browser is
  still running an older cached Hive than the part it was handed: "Hive was updated. Reload the page…" with **Reload**.
- supabase-js (from jsDelivr) is loaded with `defer` (still with its integrity hash): the page is drawn, and the
  loading screen shows, while it downloads. It still runs before app.js.

## Where to find it

- **Loading screen:** reload Hive (best seen on a slow connection, a phone, or the first load after clearing the
  cache). Hidden when the start takes under 0.2 s, which is normal on a fast PC with a warm cache. It is not shown
  again during the session. With reduced motion (system setting) the cells stand still.
- **"Taking longer" / "couldn't start":** only on a start over 12 s, or when app.js / supabase-js can't load (for
  example offline on a fresh load).
- **Lazy parts:** open ⚙ Settings, Server settings, Channel settings, the Invite button, GIF, the poll or checklist
  button, etc. The first open after a page load fetches the part; the "Loading …" note shows only if that takes over
  0.3 s. Later opens are instant (until the next page load, and then usually from the browser cache).

## Design decisions

- **Lazy parts are app.js code moved as it was** into `parts/*.js`, each wrapped in one function that takes the app.js
  names it uses from one object (`H` = app.js `partScope()`). app.js is one big closure, so a part can't see its
  variables otherwise; `eval` would need `'unsafe-eval'` in the CSP, which stays out. Moved blocks are not
  reformatted, so a merge shows them as moves; each place a block left has a one-line `// (moved to parts/…)` marker.
- **Stubs keep callers unchanged:** for each function a part returns, app.js has a one-line stub. Once the part is in,
  the stub calls straight through (same return value as before). Before that it loads the part and returns a Promise,
  which is fine for click handlers. Pages that draw synchronously wait at their entry point instead (`partsIn` in
  `openUserSettings`, `openServerSettings`, `openChannelSettings`), so inside them everything is synchronous as before.
- **Only moved code whose imports are never reassigned** (checked with a TypeScript-based scope analysis run from a
  scratch folder, not added to the repo): a part gets a copy of each name when it loads, so a reassigned `let` would go
  stale. Small runtime pieces in the middle of moved areas stayed in app.js (`plRestart`, `plmRedraw`, `PL_RISK`, `PLG`,
  `BD`, `CB_ED`, `setMemberRole`, `rpDraft`, `rpEditList`, `usThemeSwatch`, `usFxBadge`, `themeChoices`,
  `FX_LITE_DESC`, `usFxStill`, the `setMsPref` trio, the `CH_TABS.push` lines, `EH_WARN`).
- **Not moved, on purpose:** Settings → My Account (`usAccount`, `usMeCard`, `usLogout`, `usAccountDialog`), the
  settings page frame and its search list (`US_TABS`, `US_FIND`), `accountDialog`, the demo account backend
  (`demoAccountRpc`, `hive_change_auth`): another branch (`admintools`) is changing them. The issue board renders inside
  the channel at start when a channel is in board view, so it stays. The setup wizard stays (main() uses its return
  value on a first visit).
- **Cache safety without a service worker:** each part's URL carries its content hash (`parts/settings.js?v=<id>`), so
  a new app.js never runs an old cached part. An old cached app.js handed a newer part refuses it (the id inside the
  file differs) and asks for a Reload.
- **Loading screen is static HTML + an inline `<style>`** (style-src already allows inline styles; no new inline
  script, the CSP is unchanged). The fade-in delay, the 12 s message and the Reload link are pure CSS; the Reload link
  is a plain link to the page, so it works even when no script runs. The quick "couldn't start" comes from a small
  watchdog at the end of theme.js, the one script that already runs before the page is parsed.
- **The 2 s cap after Hive's own start:** the screen would otherwise stay up while the open channel's messages come
  over the network; from that point Hive works, so a slow network shouldn't keep it covered.
- **No CSS split:** about 60-70 KB of style.css is Settings-only (`.us-*`), but moving it into a later stylesheet
  changes the cascade order against the effect-theme and high-contrast rules further down, and without a browser
  check that risk wasn't worth 12 KB gzipped. Suggested as a follow-up with eyes on it.

## Code map

- `app.js` "lazy parts" (just before "boot"): `PARTS` (name → content id), `PART_LABEL`, `hiveLoad(name)`,
  `window.hivePart` (the parts register here), `partsIn(names, then)`, `partCall` (the stubs' body), `partNote` (the
  Loading / Try again note), `partScope()` (the names parts take), the stubs, `loadingDone()`, `loadingFailed()`;
  `window.hiveParts` in demo mode (`all()` loads every part, for tests).
- `app.js` `main()`: marks `#boot` as started, `loadingDone()` before the setup wizard / no-crypto message, a 2 s
  cap after the first `renderAll()`, and after the open server is drawn; `main().catch` → `loadingFailed()`.
  `resetBoot`: `loadingDone()` before the reset notice.
- `parts/settings.js`: the Settings pages except My Account, the theme editor, Chat box, AI keys.
- `parts/plugins.js`: install / update review, Settings → Plugins, plugin source box, permission manager, Server
  settings → Plugins, members' plugin dialog, the gallery.
- `parts/server-settings.js`: every Server settings and Channel settings page renderer, roles editor, bots page, bot
  approvals page, server emoji page.
- `parts/dialogs.js`: `openGifs`, `openInviteDialog`, `newPostDialog`, `cloneChannelFlow`, `exportChannelFlow`,
  `appearanceDialog`, `openPollDialog`, `openChecklistDialog`.
- `index.html`: the `#boot` loading screen and its inline CSS; supabase-js `defer`.
- `theme.js` (end): the loading screen watchdog.
- `style.css`: `.part-notes` / `.part-note` / `.part-spin` (the Loading note).
- `tools/parts.test.mjs`: the parts check (see Tests).
- `plugins/tests/run.js`: `await window.hiveParts.all()` first (the gallery and permission manager return their
  dialogs synchronously in those tests).

## Formats

- Part file: header comments, then
  `hivePart("<name>", "<10 hex id>", (H) => { "use strict"; const { <app.js names> } = H; <code> return { <functions> }; });`
  The id is the first 10 hex digits of SHA-256 of the file (LF line ends) with the id written as `0000000000`.
- `parts/<name>.js?v=<id>` is the URL; a retry adds `&r=<time>`.
- No stored data, events or database changes.

## Tests

- `node mcp/test.mjs --offline`: 426 passed, 0 failed.
- `node tools/claude-bot.test.mjs`: 252 passed. `node tools/jira-bot.test.mjs`: 104 passed.
- `node tools/demo-users.test.mjs`: 42 passed. `node tools/theme-codes.test.mjs`: 606435 / 606435.
- `node plugins/tests/check-sandbox.mjs`: ok (CSP hashes unchanged).
- `node tools/parts.test.mjs` (new): every part parses (`vm.Script`), shape and name, id = content hash and the same in
  app.js, every name given to `hiveLoad` / `partCall` / `partMods` is a part with a file and a label, every name a part
  takes is in `partScope` and every `partScope` name exists in app.js, everything a part returns is declared in it,
  every stub points at a returned function, app.js uses no moved name directly, and (best effort, a small tokenizer)
  a part uses no app.js name it didn't take. It caught a real slip during the work (a name dropped from `partScope`).
- Measured (bytes as served, LF; gzip level 6 with node's zlib) of what a fresh load needs before the first screen:

  | file | before | after |
  |---|---|---|
  | app.js | 1913 KB (599 KB gz) | 1593 KB (508 KB gz) |
  | theme.js | 137 KB (45 gz) | 138 KB (46 gz) |
  | style.css | 315 KB (64 gz) | 317 KB (65 gz) |
  | index.html | 16 KB (4 gz) | 21 KB (5 gz) |
  | config.js + qr.js | 13 KB | 13 KB |
  | **total** | **2393 KB (717 gz)** | **2080 KB (629 gz)** |

  Loaded on first use: settings.js 129 KB (41 gz), server-settings.js 105 KB (30 gz), plugins.js 65 KB (19 gz),
  dialogs.js 47 KB (15 gz). supabase-js no longer blocks the first paint (not measured: it comes from jsDelivr).
- **Not tested:** nothing was run in a browser (Ivo's rule for this task: no browser at all). Not seen by eye: the
  loading screen (light / dark / custom themes, phone portrait and landscape, notch safe areas, reduced motion,
  Windows high contrast), the fade timings, the "couldn't start" path, every lazy entry point (Settings and its
  search, each Server and Channel settings tab, settings search jumps into a tab, Browse plugins from the toast and
  from Settings, the permission manager from the privacy dot, the plugin review on update, splDialog from the server
  menu, Invite button and its right-click menu, GIF in both message boxes, /poll and /checklist, Export / Clone channel,
  quick Appearance from the ⚙ right-click menu), the Loading / Try again / Reload notes, and the plugin browser tests
  (`plugins/tests/run.js`) with the new preload.

## Known limits and risks

- A moved function that some app.js path calls and then uses its return value at once would get a Promise on the first
  call. The analysis listed every such call site; all are click handlers, menu `run` callbacks, `await`ed calls or
  pages behind a `partsIn` gate. Demo test handles (`window.hivePlugins`, `window.hiveProt.openInviteDialog`) return
  Promises until `hiveParts.all()` ran.
- On the first open of a part, the settings search can only jump once the part is in (it waits for it: same result,
  slightly later).
- If both Settings parts fail to load, two notes stack; Close on one cancels the open.
- The watchdog only sees errors before `main()` starts and script load failures; a hang later in the start shows the
  12 s message (the app removes the screen whenever it gets there).
- theme.js: an old cached theme.js without the watchdog still gets the 12 s CSS message.

## Follow-ups

- Check by eye in the browser pane (light, dark, a custom theme, phone width, reduced motion): the loading screen and
  each lazy entry point listed under "Not tested", then run `plugins/tests/run.js` in a demo tab.
- Minification (needs Ivo's OK to install a tool such as terser or esbuild, run at deploy): measured here, removing
  comments and indentation alone takes app.js from 1593 KB to about 1310 KB (406 KB gz); a real minifier that also
  shortens local names usually lands around 45-55% of the source, so roughly 750-850 KB (250-300 KB gz) for app.js.
  It needs a build step (minified copies deployed, sources kept), and source maps for debugging.
- CSS split for Settings (`.us-*`, about 60-70 KB) with a careful cascade check.
- A service worker cache (idea only, not done): cache the parts and app files by their content-hash URLs, and make
  index.html network-first, so a new deploy is always picked up and an old file is never served under a new URL.
- More candidates if wanted: the setup wizard (12 KB, needs main() to await it), the issue board (20 KB, needs a
  placeholder while it loads).
- ~~At merge with `admintools`: move its `admin.js` to `parts/admin.js`.~~ Done, see the addendum.

## Ivo must do

- nothing (no SQL, no settings). Merge, deploy, and look at it once on a fresh load.

## Addendum (22 Nov): the admin page as a lazy part

- After both branches were merged on main (fd2abfd), the admin page (admintools) failed with "mkEl is not defined": its
  `admin.js` expected app.js's helpers as globals. It is now `parts/admin.js`, a part like the others: it takes `mkEl`,
  `accountRpc`, `toast`, `copy`, `confirmBox`, `ask`, `hex`, `enc`, `sha256hex`, `DEMO`, `GUEST`,
  `demoAdminAddToken` and `userKey` from `H`; `openAdmin` uses `hiveLoad("admin")` (its Loading / Try again note
  replaces `loadAdminJs`); the root `admin.js` is deleted. Where to find it: Settings > My Account > Admin > Open admin
  page; the first open after a page load fetches the part.
- `tools/parts.test.mjs` has a new check: every free name a part uses is its own, from `H`, or a real browser or
  language global (a list of web names plus the language's own globals). It would have failed on the old admin.js.
  The "app.js uses no moved name directly" check now ignores names app.js only uses as its own locals (the admin
  part's generic names like `render` and `open` set it off).
- `tools/admin.test.mjs` loads the part through `hivePart` and checks the loader path and that no root admin.js is left.
- Tests: all required tests plus `tools/admin.test.mjs` pass (see the commit). Not tested in a browser.
- Commit: `f83dae8`.

## Commits

- `2eb6dba` Lazy parts: settings, plugin pages, server/channel settings load on first use; loading screen
- `b9fe2ae` Lazy parts: Chat box and AI keys pages into settings; dialogs part; README
- `f83dae8` Admin page as a lazy part: parts/admin.js via hiveLoad("admin") (follow-up after the merge)
- Worktree: `.claude/worktrees/agent-a23c46b24b00d6134` (this PC), pushed: no, uncommitted files: none.
