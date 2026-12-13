# Client security audit (clientsec), 23 Nov 2026

> **Landed 13 Dec 2026, rechecked on main 73e5e61.** The branch had sat unmerged for three weeks; it merged into
> today's code without conflicts and every fix was checked against what changed since (private nicknames, warnings,
> notes to self, trusted accounts, syntax highlighting, the key reset repair). Changes against the old branch:
> - Names: the sender's name a message keeps (`govMsg`) is now `srvName` (what the server knows: nickname or roster),
>   not `dispName`: since private nicknames, `dispName` is *my* private nickname, which must never leave this device
>   (forwards, plugins).
> - The settings replay's per-event `try/catch` also covers events that arrive live (`metaArrived`), not only rebuilds.
> - The syntax highlighter's language tables (`HL_LANGS`, `HL_ALIAS`, new since this audit) have no prototype either:
>   a fence named "```constructor" or "```__proto__" is plain code.
> - The claim wait is enforced for claims from **14 Dec 2026** on (`CLAIM_CHECKED`, app.js and the MCP), just after it went
>   live, so no claim that every app accepted before is undone. The MCP's test replay (`govReplay`) now tracks the
>   creator and first event like `applyEntry`, and `mcp/test.mjs` has a claim-wait section (1g2).
> - Tests: `mcp/test.mjs` crashed at section 1h on main since the warnings PR (its app.js slices lacked
>   `WARN_PERMS` / `warnWhy`), so nothing after it ran; fixed. The presence check now looks at the socket that carries
>   the presence channel instead of the newest open one (an older test's socket can close late). The focus-guard check
>   in `plugins/tests/run.js` also passes when the browser never lets the frame take focus: Chromium 158 blocks
>   `focus()` from a sandboxed frame without a click there (`focus-without-user-activation`), so the keylogger no longer
>   works in Chromium at all; the guard stays for other browsers.
> - "Not fixed: needs Ivo", first item (the shared `1vogada.github.io` origin): done since 23 Nov, Hive has its own origin
>   (hive.kiripad.dev); its plugins are served from that same origin on purpose (`.github/workflows/pages.yml`).
> - `tools/claude-channel.mjs`: server and channel names from rows go through the same `tty()` cleaning as message text
>   (the 23 Nov fix only cleaned what `show()` prints; names were printed raw in `list`, `read` and the errors).
> - Results: `node mcp/test.mjs --offline` 437 passed, 0 failed (main, with the same harness fix: 427 passed);
>   `plugins/tests/run.js` 399 passed, 16 failed, the same 16 as main (overlay frames need a headed browser, the server
>   plugin test a second server, the honest plugin's PiP checks); Playwright checks in demo mode all pass (keys stay in
>   the message box, AI helper `/ai` and `/catchup`, typing in its panel, masked links, framing, settings, notes, a DM).

Overnight audit of everything that runs in the browser and on the operator's machine: app.js, index.html (CSP),
theme.js, the plugin system and hive-plugins, accounts and invites, the MCP server and the Node bots. The database
side (SQL, RLS, RPCs) was audited separately in its own thread. Four focused reviews ran in parallel (rendering and
injection, client-side trust and permissions, the plugin sandbox, accounts/invites/tools), every finding was checked
against the code, and the ones that could be fixed safely are fixed on this branch.

Status: done, merged 13 Dec 2026 (first on branch `claude/project-thread-5bpjto`).

## How it was tested

- `node mcp/test.mjs --offline`: same result as main (one timing test, "presence: resealed every 200 ms", fails on
  main too). New checks for `save_to` (7) all pass.
- Plugin attack tests (`plugins/tests/run.js`) in a `?demo=alice` tab under headless Chromium: 399 passed (2 new), the same 16
  failures as main (the overlay frame tests and "two servers" need a headed browser and a second server).
- New browser checks (Playwright, demo mode): a no-permission plugin that steals focus is stopped and the message box
  keeps every key; a panel plugin the person clicks into still gets its typing; masked links with a lying label show
  the real host; Hive refuses to run inside another site's frame.
- Not tested live: anything that needs the real Supabase project (cdn.jsdelivr.net is blocked in the cloud session,
  so supabase-js never loaded). The history query's new `server` filter matches what the live feed already filters on.

## Fixed

Severity is for the bug as it was. "Member" means someone with the server's key; "anyone" means anyone with the
public anon key in config.js.

### High

1. **A plugin with no permissions could log every key typed in Hive** (also the AI key in Settings) by calling
   `focus()` on its hidden frame every 50 ms. Chromium allows that for sandboxed frames. Now a focus guard
   (`plFocusCheck`) only lets focus sit in a visible plugin frame the person clicked or tabbed into, or that the plugin
   focuses right after a click on its own entry or command (the AI helper's box). A background frame that takes focus
   is stopped; a visible one is sent back and stopped on the third try. Chained with 3 below it could send the stolen text hidden in the
   person's own next message.
2. **MCP `hive_get_attachment` could write any file** (`save_to` took any absolute path, overwrote, and was marked
   read-only so clients auto-approved it). A chat message could steer the model into overwriting `~/.bashrc`,
   `authorized_keys` or an agent's settings. `save_to` is now a plain file name in `HIVE_MCP_DOWNLOADS`
   (default `~/Downloads/hive-mcp`), never overwrites, and the tool is no longer read-only.
3. **The other person in a 1-on-1 DM could make themselves its owner** (signed `claim` or a first `genesis`), then
   delete my messages, ban me or delete the DM on my screen. 1-on-1 DMs now never have an owner (`authorize`).
4. **One bad settings event broke the settings replay for good** (`constructor` as a channel type or mode,
   `w:[null]` in a key event): every later ban, role change and key version was lost on the next rebuild. Each
   replayed event is now in a try/catch, the audit text can't throw, key events need a list of objects
   (`wrapList`), and the lookup tables (`CH_TYPES`, `MODE_INFO`, `PLUGIN_PERMS`, `PL_PERM_UI`, `SPL_DESC`) have no
   prototype.

### Medium

5. **Plugin "click" checks took any click in Hive.** Typing in Hive's own box let a panel insert text into the draft,
   open PiP windows, and pass `plClicked`. They now need focus in the plugin's own frame.
6. **A plugin could open its own panel without a click**, which made "only while its window is open" permissions
   always on (and it reopened at once when closed). `ui.panel.open` now needs a click of the person's (its entry,
   bar, command or frame); a plugin command now counts as such a click, so the AI helper's `/catchup` still opens it.
7. **Invisible characters in plugin text** (zero-width, soft hyphen, tags, variation selectors) passed the "Send?"
   question and draft inserts. `plText` strips zero-width spaces, word joiners, soft hyphens, fillers and tags, and
   keeps what real writing needs only where it means something: ZWNJ/ZWJ between letters (Persian, Indic) or emoji,
   one variation selector after a character, single direction marks, flag tags. (Residual: one ZWNJ between letters
   is still a tiny hidden channel.)
8. **The "Send?" question could be re-asked forever** and lock Hive. After a "no" it waits (5 s doubling to 60 s), the
   third "no" stops the plugin, and `?noplugins` in the address starts Hive with no plugins.
9. **Password downgrade**: a database that answered `hive_kdf = 1` got the plain password (and recovery code). The
   device now remembers accounts it used the safe way and refuses the old way for them; for others it asks first.
10. **Legacy servers: the 14-day claim wait was only in the UI**; any member could claim at once. Now checked by
    every app and the MCP server, for claims from 14 Dec 2026 on (`CLAIM_CHECKED`), so no server that is owned today
    goes back to having no owner.
11. **Anyone could post signed messages in an owned server's open channels** under any name, looking verified.
    Senders who were never in the roster get a "not a member" tag.
12. **Message names were the claimed ones** in notifications, reply bars, the inbox, search, pins, saved messages and
    exports. Signed messages now carry the server's name for the sender (nickname or roster).
13. **The masked-link host warning could be dodged** (`paypal.com.`, a trailing space, a zero-width character, a
    fullwidth dot, "Log in at paypal.com now"). Labels are folded (NFKC, format characters out) and every
    address-like word counts.
14. **Junk rows under random server ids filled channel pages** (room ids are public; this also dodged the flood brake
    and filled the hold queue). `history()` now reads only the server's own ids, like the live feed.
15. **A group-DM invite from any non-blocked person joined at once** and posted my name and keys into whatever server
    the secret was. Now only from friends or people I already talk to.
16. **Kicked members stayed trusted if the key change failed.** Rows after the kick no longer count.
17. **Scheduled messages outlived bans** (up to 30 days, with @everyone). A message whose sender was banned or kicked
    before it was due never lands.
18. **Sign-out leaked into the next account**: making a new account on a device that still held someone else's
    identity uploaded their private key into the new account. Refused now, with a hint to clear local data.
19. **Pins showed the pinner's copy** of the text and author. The pin list shows the real message when it's loaded.
20. **`/important` got through everyone's mute with no right needed.** In servers it now needs the @everyone right
    (DMs and group DMs unchanged).

### Low

21. CSP `script-src` allowed every file on cdn.jsdelivr.net (any npm package or GitHub repo as script). It now allows
    only the one supabase-js file.
22. No clickjacking protection (Pages can't send `frame-ancestors`). Hive now refuses to run inside a frame and offers
    a link instead.
23. A bare `?demo` link on the live site signed the real account out. A bare `?demo` now gets its own demo person.
24. `tools/serve-dev.mjs` listened on every interface (the LAN could read `.git/config`). Now 127.0.0.1 unless `HOST`.
25. `tools/claude-channel.mjs` printed chat text raw: terminal escape injection. Control characters are replaced.
26. View-once and disappearing message text went into OS notifications (which keep it). Now a placeholder.
27. Bidi override characters in names and file names (`invoice‮fdp.exe`). `clean()` strips them.
28. `absorbChanKeys` (runs before authorization) could write onto `Object.prototype` with `m.id = "__proto__"`.
29. A lone `\r` forged lines in the .txt channel export.
30. Plugin watch words like `a+a+a+…` froze the main thread (ReDoS). Refused now.
31. AI plugins' ordinary message entries could be handed disappearing messages. `plMsgPick` rechecks `plVisible`.
32. "Clear local data" left the `hive-meta` IndexedDB (which servers this device was in).
33. MCP instructions now say chat content is untrusted data.
34. README: Mode B (a Claude Code session with all its tools reading open channels) now has a clear warning, and
    `tools/HIVE-BOT-SESSION.md` has rules for messages from strangers.
35. README claimed invite links don't stay in synced history; they do (the visit is in the history). Corrected.
36. Plugin gallery pictures: scripted SVGs (scripts, event handlers, foreignObject, javascript:) are refused.
37. Plugin RPC arguments: only own keys (`constructor`, `toString` were accepted, then dropped).
38. Hosted plugin ids (ai-helper, voice-transcripts, …) are reserved before the plugin list loads, and the gallery's
    "Turn on for me" never starts a link/file plugin that took such an id.
39. Regression test in `plugins/tests/run.js` (section 11): a no-permission plugin that takes the keyboard is stopped.

A second, independent review of the whole diff looked only for things the fixes break. It found five (an
interrupted account upgrade pinning the account, the focus guard stopping the AI helper, `plText` eating Persian and
Indic joiners, a background AI cap that stopped auto-translate, `/important` in group DMs) and two judgement calls
(old claims, the send back-off never decaying); all are fixed or reverted on this branch.

## Not fixed: needs Ivo

- **Shared origin.** Hive, hive-plugins and every other GitHub Pages repo of the account share
  `https://1vogada.github.io`, so its localStorage (identity private key, server keys, AI key). Any HTML page or
  scripted SVG committed to any Pages repo of the account, opened by a member, can read all of it and install
  plugins with every permission. Fix: a custom domain for Hive (and ideally another for plugins); until then, branch
  protection and a file-type check in CI for hive-plugins.
- **Self-assignable roles placed high in the role order** make their holder immune to moderators below that role and
  pass minimum-role gates. Fixing it changes role rules in app.js and the MCP server together (for example: a
  pickable role gives no rank). Also, the welcome screen's roles need only Manage server, not Manage roles.
- **Account lockout**: ten wrong passwords from anyone locked that account's sign-in and recovery for 15 minutes,
  repeatable. Fixed in the backend PR (#2): per-IP limits, and the account itself only locks after 60 failures an hour.
- **Silent merge on sign-in**: signing in on a device whose identity has no account hands that identity's roles and
  ownership to the signed-in account without asking (family PC). Needs a prompt; design choice.
- **Sign-out keeps the identity, servers and DMs on the device** by design. Point 18 stops the worst case; a "remove my
  data from this device" option at sign-out would close it.
- **Friends of friends can be faked**: the mutual-friend hashes are the sender's word.
- **Fake key grants** can make honest apps think someone already has a key, so they stop sending it.
- **Overlay (ui:overlay) is labelled harmless** but can paint fake messages over the chat. Relabel it ("sees some"),
  lower its picture area, or outline it.
- **AI spend**: a plugin with ai:generate can use the person's key in the background (60 calls an hour) with no daily
  budget. A tight background cap would break the AI helper's auto-translate, so this needs a budget setting.
- **Typing indicators and read receipts are unsigned**; "Forwarded from" headers and dice/transcripts are the
  sender's word.
- Plugin frames inside a real Document PiP window never start (functional bug, `e.source` is the opener there).
- Invite links stay in browser history; nothing a page can do removes the visit.

Full per-finding notes (attack rows, traces) were kept with the audit and summarized here.
