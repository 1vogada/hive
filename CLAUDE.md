# Hive: notes for working on the code

Hive is an end-to-end encrypted chat (servers, channels, DMs, plugins) on a static page: GitHub Pages at
https://hive.kiripad.dev plus a Supabase database that only sees hashes and ciphertext. Vanilla JavaScript, no
framework, no npm at runtime. Hive is source-available, not open source: never add an open-source licence (LICENSE,
SECURITY.md).

## Where things are

- `src/`: the app's code as ES modules by area, and its styles (`src/css/`). Read `src/README.md` first: the map, how
  the build works, and the rules `tools/check.mjs` enforces. `src/shared/` holds the rules the MCP server runs too
  (one copy: it imports them); never copy a rule into `mcp/`, move it there instead (src/README.md "src/shared/").
- `app.js` and `style.css` are build outputs (`node tools/build.mjs`), gitignored. Never edit or commit them; edit
  `src/`. The deploy workflow builds them, after `node tools/check.mjs` passes.
- `index.html` (the page and its CSP), `theme.js` (themes, runs before the first paint, `window.HiveTheme`), `qr.js`,
  `config.js`, `sw.js`.
- `mcp/`: the MCP server for Claude (`hive-mcp.mjs`, its code in `mcp/lib/`: mcp/README.md "The code") and its tests.
  `tools/`: bots, the dev server, the build and its checks, benches (`tools/bench/`). `plugins/`: the plugin sandbox
  page and the plugin attack tests (PLUGINS.md).
- `setup*.sql`: the database (docs/setup.md says which to run in which order).
- `docs/`: one page per feature (index: `docs/README.md`), `docs/ivo-asked.md` (things Ivo asked for that are easy
  to forget), the reports of past work (`docs/reports/`). `README.md` is the front page: how it works, the features
  in short, the files. A new feature gets its page in docs/ and a line in the index; `node tools/check-links.mjs` (in
  tools/test.mjs) checks every relative link and #anchor. It also gets an entry at the top of
  `src/features/whats-new-list.js` (the app's What's new list).

## Run and test

```sh
node tools/serve-dev.mjs 8788 ../hive-plugins   # http://localhost:8788/?demo=alice: demo mode, no database
node tools/check.mjs --fix                     # after editing src/: imports and exports
node tools/check-mcp.mjs --fix                 # the same after editing mcp/ (the MCP server's modules)
node tools/test.mjs                            # check + Node tests; --all adds theme-codes (~3.5 min)
```

- The plugin attack tests run in a `?demo=` tab: `(await import("./plugins/tests/run.js")).run()`.
- `tools/bench/` (Playwright): demo-mode benches and a base-vs-branch DOM check (see its files' comments). `menus.mjs` uses
  every kind of menu and window with the mouse, the keyboard and touch, and opens every settings page: run it after a change
  to `src/kit/`, a menu or a window (docs/menu-style.md says how to build one; a new window gets a line in `windows.mjs`).
  `flows.mjs <url> [area] ['name']` plays what people do step by step, also several at once: a fault that someone could meet
  becomes a case in `flows/<area>.mjs`. `pickers.mjs`: the emoji and GIF pickers and the list while you type. `contrast.mjs
  <url> all`: can every word, icon and edge be seen in every theme. `update.mjs <checkout of main>`: is what people have on
  their device still there after the update, and do both versions understand each other: run it before a merge.
- Known in a cloud container: claude-bot.test's "crash: a killed bot process" test and mcp/test's presence timing test
  can fail on unmodified main too; jsDelivr is unreachable, so serve supabase-js from `npm pack` (`HIVE_SB` in
  `tools/bench/env.mjs`).

## Shipping

Merging to `main` deploys (the "Deploy Hive" workflow). The site serves app.js, theme.js, qr.js and style.css
without comments and indentation (`tools/strip.mjs`; every line stays on its line, so `node tools/build.mjs --where N`
still maps a live stack trace; `STRIP=1 node tools/serve-dev.mjs` serves them that way). docs/security-model.md
and SECURITY.md describe what must not break; changes to crypto, signatures or the gate (`src/server/row-gate.js`,
`src/protected/`, and the rules in `src/shared/` it uses) need the most care.
Larger changes get a short report in `docs/reports/`.
