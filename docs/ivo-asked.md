# Things Ivo asked for that are easy to forget

- **Say where to find it.** "It's live" is not done until Ivo can find it. Every report and every "live" message says
  the exact clicks from a fresh page load and every condition that hides it (lesson of 16 Nov: PiP lived behind a 🧩
  in the channel header that only appears while a plugin is running; Ivo couldn't find it). Check it after a reload,
  not only right after turning it on. A feature without a visible entry point is a bug.
- **Check it the way Ivo has it, not in a fresh profile.** Ivo's devices carry caches (plugin list, settings, old
  service worker / app version). Lesson of 16 Nov: Pip was in the live store for a fresh profile but not for Ivo,
  whose stored plugin list was from before Pip (the store only re-fetched every 6 h; fixed in d1d9f0d). After
  publishing a plugin or anything cached, check in a profile that already used the feature before.
- **Menus, windows and settings pages are modular** (22 Dec: "all menus ... as best and modular as possible"). A new one is
  made of the parts in `src/kit/` ([menu-style.md](menu-style.md)), never by hand, and a feature adds its own entries to the
  menus it belongs in.
- Real work goes to background agents so the main chat stays free for status reports; tiny tasks inline after
  saying so.
- Deploy with `node tools/deploy.mjs` in a visible terminal tab (progress bar). A hung Pages deployment (status never
  moves, 10-minute timeout) blocks later ones: cancel it with
  `gh api -X POST repos/1vogada/hive/pages/deployments/<sha>/cancel` and re-run the workflow.
- Test only in demo mode (`?demo=<name>`, also on the live site). Never write test data to the real database
  without asking. Never play audio or video with sound in tests.
- Never use the Supabase secret key. Never put keys, tokens or passwords in notes.
- **Never decide a setting for the user** (17 Nov): no modes auto-detected from the device. A switch in first-time
  setup and in Settings, off by default, findable in settings search.
- **No browser perf runs on Ivo's PC** (17 Nov): headless Chrome with throttling made the work PC unusable. Say
  first before anything heavy; one browser at a time, closed after each run, only with his go.
- Ivo's own to-dos in chat: one line `btw: a, b, c` at the end, never a list.
- Local preview: `python -m http.server 8765 --bind 127.0.0.1` in the repo, then
  `http://localhost:8765/?demo=<name>`. Keep `?demo=`: invite links Hive makes drop it. Browser-pane tests: background
  tabs keep `document.hidden = false` but get throttled timers and no focus (override `document.hasFocus` per tab
  for "seen"; since `seenfix` a visible unfocused tab counts after 2 s, so for "not seen" override `document.hidden` too).
- MCP tests: `node mcp/test.mjs --offline` (never writes to the real DB).
- Home PC: git has no user set; commit with `-c user.name=1vogada -c user.email=112830070+1vogada@users.noreply.github.com`.
  `core.autocrlf=true`, so compare `git show HEAD:app.js` with the live file, not a local `sha1sum`.
