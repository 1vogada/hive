# One copy of the rules for the app and the MCP server (refactor plan, step 5)

13 Dec 2026, thread "Refactor Hive for code quality and speed". Plan: https://claude.ai/artifact/VbzreGEJHG8CBFvmTNaybF

## What changed

The MCP server used to carry its own copies of the app's rules: permissions, the kinds of settings events, roles,
nicknames, the role picker, channel settings, key layers, who may edit or delete, polls, checklists, bot settings and
bot approvals. Some were marked blocks that `mcp/test.mjs` compared with app.js as text, others plain copies the tests
ran side by side. A rule changed in one place had to be changed in the other by hand.

They now live once, in `src/shared/` (726 lines, six modules), and both sides run that code:

| Module | Lines | What is in it |
|---|---:|---|
| `basics.js` | 20 | The limits every Hive app enforces, `UID_RE`, `clean` |
| `governance.js` | 113 | Permission bits, `permsIn` / `chanPerms` / `rolePos`, event kinds and what each needs, AI modes, bot marks |
| `gov-rules.js` | 195 | Role picker, welcome check, channel settings and overrides, nicknames, `normRole` / `normOrder` |
| `keys.js` | 61 | Key layers (`layerOf`, `protLayerWhy`), private channels' key rules |
| `messages.js` | 101 | `textLimit`, `govFx`, `mayEdit` / `mayDelete`, `rowPlain`, disappearing times, polls, checklists |
| `bots.js` | 236 | Bot settings and bot approvals |

- app.js: `src/main.js` imports them right after `core/guards.js`; the build joins them like any module. The app's
  modules that held this code import it from there now (`node tools/check.mjs --fix` wrote the import lines).
- The MCP server: `mcp/lib/` imports them as they are (`../../src/shared/…`; `src/package.json` says
  `"type": "module"` so Node loads `.js` there as ES modules). 147 declarations went out of `mcp/lib/` (and one the
  server didn't have, `WARN_PERMS`, came in): `mcp/` is 545 lines shorter (5,150 → 4,605). `lib/bot-rules.mjs` was
  only the bot rules and what this bot refuses; with the rules gone it is `lib/bots.mjs` (35 lines).
- `tools/check.mjs`: a module in `src/shared/` may use only the `shared/` modules before it and globals both the
  browser and Node have, and exports every top-level name. `tools/check-mcp.mjs`: no module in `mcp/` declares a name
  `src/shared/` has (import it instead); `--fix` writes those imports like the others.
- Tests: the app.js slicing both test files had is one helper, `tools/lib/app-code.mjs` (`SHARED`, `appSlicer`,
  `appFn`, `loadAppFunctions`): slices of app.js run with `src/shared/`'s names in scope, as in app.js. Comparisons of
  a copy with its original (the bot rules, chanMgrPerms and EH_WARN as text; checklists, the AI-mode rules and the bot
  settings rules run side by side) became checks that there is one copy: `mcp/test.mjs` section 0 runs check-mcp and checks
  that what the server exports of the rules is `src/shared/`'s own objects. The comparisons of the app's rules with
  the server's replay (`govReplay`, still a port) on scripted logs stay (1d, 1f, 1h, 1i), now with the rules from
  `src/shared/` and only `checkMod` / `checkRoles` / warnings sliced out of app.js.
- Docs: src/README.md ("src/shared/", the map, the rules), mcp/README.md (intro, "The code", the test), README.md (bot
  approvals), CLAUDE.md.

## What the server does differently now

Where the two copies had drifted, the server took the app's version:

- `clean` also strips bidirectional text controls (U+202A–U+202E, U+2066–U+2069), as the app has for a while.
- warn / unwarn events count as moderation in its replay (`MOD_KINDS`, `MOD_NEED`, `WARN_PERMS`): a moderator's warning
  is no longer counted among the ignored events. The server keeps no warnings, so nothing else changes (its `checkMod`
  doesn't look at the warning's fields, which only matter for showing them).
- `aiModeOf` knows direct messages (`a.dm`), which the server's states never have; `normRole` keeps every field the app
  keeps, and the server's readers pick the ones they show. No visible change from either.

Same answers otherwise: `initialize`, `tools/list` and `hive_list_servers` over stdio give byte-identical output on main
and this branch.

## What stays separate, and why

- Crypto and identity (base64url, HKDF, AES, ECDH, ECDSA, the P-256 maths, `canon`, signing and verifying): the app runs
  WebCrypto with its keys in the vault, the server Node's crypto with its identity file. So do what builds on them:
  invites and lobbies' keys, key ids (`skidOf`, `kidOf`), the database's clock, `verifyRow`, anonymous poll keys. The
  anonymous poll keys block is still the same text in both, and `mcp/test.mjs` still compares it.
- The settings log's replay (`authorize`, `applyGov`, `applyMeta`, `checkMod`, `checkRoles`, `checkChan`): the server's
  is a port that leaves out what only draws the app (audit log, nicknames' display, the forum/media fields' details).
  Sharing it means first splitting the app's replay into pure functions; the rules it calls are shared already.

## How

`docs/reports/2026-12-13-shared-rules/`: `names.txt` (the 148 names, found by comparing every top-level declaration of
app.js with the server's: the same text, the same apart from comments and spaces, or one of the drifts above, with
everything they use shared too), `move-src.mjs` (cut those declarations out of `src/` into the six modules, with the comments above them; then
`node tools/check.mjs --fix`), `move-mcp.mjs` (drop the server's copies, then `node tools/check-mcp.mjs --fix`). Then
by hand: the module headers, comments the cut took along or left pointing at the old copies, the marker lines
around the bot rules, checklists and role picker (gone: nothing compares them as text any more), `aiRules` without its wrappers, `botRules` / `approvalRules`
removed (only the tests used them).

## Checked

- `node tools/check.mjs`, `node tools/check-mcp.mjs`: pass.
- app.js before and after: 2,646 top-level declarations each, none with a different text; the only changed lines are
  comments (11 old ones: the marker lines and notes about the copies; 49 new: the shared modules' headers and notes).
  The order changed: the shared rules now come first.
- `node tools/bench/dom.mjs` main vs branch, in Chromium (boot, switches, threads, emoji styles, reactions, edits, the
  action bar, 40 streamed events, sending, a catch-up): ALL SAME, no page errors.
- `node tools/test.mjs`: checks pass; `mcp/test.mjs --offline` 438 passed (main: 439; three checks that compared copies
  are gone, two that check there is one copy are new); demo-users 42 (main 42), jira-bot 104; claude-bot 254 passed,
  1 failed: "crash: a killed bot process", which fails the same way on main in a cloud container (CLAUDE.md).
- The MCP server over stdio, as above: byte-identical to main.

## Next

Step 6 of the plan: tidying inside modules. The replay (`authorize` and friends) as pure functions both sides share is
the bigger follow-up, and needs care: it decides which settings events count.
