# Hive: handoff (as of 22 Nov 2026)

Pick-up notes for the next Claude session. Behaviour and design live in [README.md](README.md) (and
[mcp/README.md](mcp/README.md)); this file says where things stand, what is open, and the facts a fresh
session needs that the README doesn't have. Code sections in `app.js` are named in comments
(`// ---------- protected servers …`, `// ---- reminders …`); search for the names below.

## 1. Where things are

- **Live:** https://1vogada.github.io/hive/ (GitHub Pages from `main`, repo root).
- **`main`** (local, 22 Nov, desktop PC `C:\Users\Ivogada\Desktop\hive`): `origin/main` (live since 20 Nov, last the
  message cards) plus `admintools` and `speedload` (22 Nov, below). **Not pushed, not deployed**: pushing main
  deploys. `setup-admin.sql` must be run in Supabase for the new admin page and Change username (row 14).
- **Clones:**
  - work PC `C:\Claude 2\hive` (at `f1c8ade`, pulled 18 Nov): the Hive MCP server runs from here (registered in
    `~/.claude.json` → `mcpServers.hive`, config `~/.hive-mcp.json`). Restart it after MCP changes.
  - home PC `C:\Users\GADA-PC\Desktop\hive`. Has a local, unpushed `backup-local-main-1105` (its own
    friends/DMs "inbox design" and old merges, superseded by main; keep or drop, nothing in it is needed).
  - work PC scratch working copy `C:\Users\IvoPetkovImkershop\AppData\Roaming\Claude\scratch-workspaces\…\scratch-2026-11-04-d600cd\chat`.
    Its `docs/sessions/2026-11-04-hive-build/` holds the export of the 4 Nov build session (main transcript +
    subagents, secret key redacted). It is git-ignored, so it exists only on that PC.
- **Supabase project:** `kkdoytehcvnjefuibvdj` (since 18 Nov; free plan). `config.js` has the URL and the publishable
  key (public by design). The secret key is never used. Set up with all 13 setup files in README order (combined
  into one paste on 18 Nov), "Grant API access to new tables automatically" off, "RLS on new tables" on. Reset count
  set to 2 so every device and the MCP drop the old project's servers. The old project `zwigicjqxkfpwoylkiqp` is
  restricted (egress quota, 18 Nov) and abandoned; its data was not moved.

## 2. Database

Run in the Supabase SQL editor, in this order. State checked on 9 Nov with read-only probes (publishable key,
junk arguments that make each function raise; `PGRST202` would mean missing). No write functions were called.

| # | File | Adds | Live DB |
|---|---|---|---|
| 1 | `setup.sql` | `messages` table, RLS, realtime | applied (select on `messages` works) |
| 2 | `setup-storage.sql` | bucket `hive` (10 MB/file, insert-only for anon) | applied (bucket exists) |
| 3 | `setup-accounts.sql` | `hive_users/sessions/user_data`, `hive_signup/login/get/set/whoami…` | applied (`hive_whoami("x")` → null) |
| 4 | `setup-accounts-v2.sql` | browser-side KDF: `hive_kdf`, `hive_signup_v2`, `hive_change_auth`, `hive_recover_v2`… | applied (`hive_kdf` → 2) |
| 5 | `setup-hardening.sql` | DB-set `created_at`, id indexes, flood brake trigger (60 rows/10 s per server and per room) | applied per the 4 Nov notes; no RPC to probe |
| 6 | `setup-servers.sql` | protected servers: `hive_servers`, `hive_invites`, `hive_post`, `hive_server_*`, `hive_invite_*`, `hive_messages_delete` | applied (`hive_server_info` answers) |
| 7 | `setup-reset.sql` | `hive_meta`, `hive_reset_info()` | applied: epoch 1, 2026-11-06 10:59:59 UTC, note "Hive was reset to start fresh." |
| – | `reset-everything.sql` | destructive: deletes all rows/accounts/servers, epoch + 1 | run once (epoch 1 above). **Emptying Storage → hive afterwards: unconfirmed** (anon can't list the bucket) |
| 8 | `setup-disappearing.sql` | `messages.expires_at`, expiry check trigger, `hive_sweep()`, `hive_post2` | applied (`expires_at` selectable) |
| 9 | `setup-viewonce.sql` | `hive_expire_early`, `hive_expire_early_p` | applied |
| 10 | `setup-friends.sql` | `hive_directory`, `hive_dir_publish/unpublish/lookup` | applied (`hive_dir_lookup` → "signed out") |
| 11 | `setup-block.sql` | `hive_server_set_tokens` | applied |
| 12 | `setup-clear.sql` | `hive_channel_clear` | applied |
| 13 | `setup-flood-fix.sql` (8 Nov) | replaces the `hive_flood_brake` trigger body: per-room count per (server, room) | applied (Ivo ran it on 9 Nov). To re-check: `select prosrc like '%and room = new.room%' from pg_proc where proname = 'hive_flood_brake';` → `true` |
| 14 | `setup-admin.sql` (22 Nov) | Change username (`hive_change_username`, held old names, reserved names), locked accounts (`hive_users.disabled`), admin tokens (hashes only), `hive_admin_*` RPCs, audit log. Replaces `hive__session_user`, `hive__need_user`, `hive_recover_vault`: re-run it after re-running setup-accounts / -v2 | **not run yet**. Check: `select count(*) from public.hive_admin_guard;` → 1 |

Each file's header says whether it is safe to run again. What breaks without each one: README → Setup.

## 3. What's in the app (changelog since 4 Nov)

Base from 4 Nov (already in main before this list): themes and backgrounds (`theme.js`, `window.HiveTheme`, share
codes `hive-theme:…`, pictures in IndexedDB `hive-walls`), setup wizard, guest mode (`GUEST_PRE`, sessionStorage),
invite QR codes (`qr.js`, `window.HiveQR`), identity handover (`acct: <username>` on identities, `rekeySync`).

**Work PC, 5–6 Nov** (merged up to `4c29b2c`):
- Message box colours in custom themes (`5e7715c`).
- **Hive reset** (`setup-reset.sql`, `reset-everything.sql`): `resetBoot()` first in `main()`, wipe list `RESET_WIPE`
  (add every new per-account / per-server localStorage key there), `resetRecheck`, partial resets would go in
  `resetGroups(scope)`. MCP/claude-channel drop their servers (`resetEpoch`, `resetNotice` in `~/.hive-mcp.json`).
  Demo: `hiveReset.demoReset(note)`, `.demoMissing()`, `.demoUnset()`. README "Reset".
  - Report: [docs/reports/2026-11-06-reset.md](docs/reports/2026-11-06-reset.md)
- **Disappearing messages**: channel timer `{k:"channel-settings", id, ttl}`, ⏱ / `/disappear`, `exp` in the signed
  payload, `outExp`/`rex`, `rowExp`, `expTrack`/`expPurge`, `withExpiry`, `hive_post2`, `hive_sweep()` every 10 min
  (`hive-sweep-at`). Demo flag `hive-demo-nodis`, handle `window.hiveDis`. README "Disappearing messages".
  - Report: [docs/reports/2026-11-06-disappear.md](docs/reports/2026-11-06-disappear.md)
- **Channel settings**: private channels (View channel = bit 16, minimum role, own keys in protected servers),
  slowmode for threads + exempt roles, forum and media channels, channel options, clone, channel invites, Channel info
  panel and pinned guidelines. README Features.
  - Report: [docs/reports/2026-11-06-channels.md](docs/reports/2026-11-06-channels.md)
- **View-once mode**: `{k:"server-setting", key:"viewonce", value, grace, max}`, seen rows `{k:"seen", ids ≤ 200, exp}`,
  `voAt`/`s.voLog`/`voNeed`, receipts forced to read, `hive-vo-note` (in RESET_WIPE), demo flag `hive-demo-novo`,
  handle `window.hiveVo`. MCP reading counts as seen. README "View-once mode".
  - Report: [docs/reports/2026-11-06-seenmode.md](docs/reports/2026-11-06-seenmode.md)
- **Save feedback** on every save button (`withFeedback`, busy → "✓ Saved" / readable error), **sticky Save bar**
  (its shadow only while there's more to scroll, `451efac`), **right-click member → Roles ▸** tick boxes.
  - Report: [docs/reports/2026-11-06-fb2.md](docs/reports/2026-11-06-fb2.md)
- **Friends, DMs, group DMs** (`8046414`): a DM is a hidden server `s.dm = {kind, uid?, ch?, gate?}`; 1-on-1 secret
  HKDF(ECDH(my ek, their ek), "hive/dm/v1|uidLo|uidHi"), channel via `dmChannel`, gate `dmRegister` → `s.preProt`.
  Groups ≤ 10 (`groupCreate`, kick + `rotateKey`, `dmGovChanged` re-keys after a leave after 0.4–3.4 s). Inbox room
  HKDF(ek, "hive/inbox/…"), kinds freq/facc/fdrop/dm/gdm/blk/unblk, cursor `hive-inbox-cur`, 30-day expiry. State
  `hive-social` (account key `social`), prefs `dmFrom`/`frFrom`, card cache `hive-dir-pub`. Demo flag
  `hive-demo-nofriends`, handle `window.hiveDm`. Directory misses return null so they count toward the rate limit.
  README "Friends and direct messages".
  - Report: [docs/reports/2026-11-06-dms.md](docs/reports/2026-11-06-dms.md)
- **Blocking in the database**: `dmDbBlock(peer, on)` with random tokens `peer.bt {o,w,m,k}` (synced, kept before the
  call), `hive_server_set_tokens`; fallback set_owner + rotate. Blocked side: `peer.bb/ub`, `bbE`, `dmRefused`,
  banner `#dmBlockBanner` stays, popup once per block (the "every load" variant was reverted, `c11dffe`),
  `dmGateRow`. Demo flag `hive-demo-noblock`. Unread counts skip blocked/closed/left DMs (`eb2b7c5`).
  - Report: [docs/reports/2026-11-06-dms.md](docs/reports/2026-11-06-dms.md)
- **DM bubbles** on the rail (`dmBubbles`, `DMB_MAX` = 5, `dmBubbleMenu`) and **emoji `:name:` on hover**
  (`emojiHover`, `emojiCodeOf`, `<span class="emo">`).
  - Report: [docs/reports/2026-11-06-dmbubbles.md](docs/reports/2026-11-06-dmbubbles.md)
- **Seen heads** (Messenger style) instead of "Read by": `seenAck`, `seenPlaces` → `seenDraw`, positions in
  `hive-seen-<server id>` (in RESET_WIPE), read acks carry `ts`, `seenReack` on presence join. README "Message receipts".
  - Report: [docs/reports/2026-11-06-seenheads.md](docs/reports/2026-11-06-seenheads.md)
- **Receipts from the rows** (`15ac8cc`): `ackLoaded`/`dlvLatest`, `{k:"want", s}` after reconnects (`askAcks`),
  `msg.rxBy`, `box.fxBy`; reactions/replies/later rows count as delivered/seen.
  - Report: [docs/reports/2026-11-06-rxseen.md](docs/reports/2026-11-06-rxseen.md)
- **Clear a channel**: `{k:"channel-clear", id, upto}`, `clearWhy`, `clearApply` (`g.clears`, `g.clearLog`),
  `clearPurge`, `hive_channel_clear`. Demo flag `hive-demo-noclear`, handle `window.hiveClear`. README "Clearing a channel".
  - Report: [docs/reports/2026-11-06-purge.md](docs/reports/2026-11-06-purge.md)
- **New servers are always protected** (`9666889`); the tick box only shows with
  `localStorage["hive-allow-unprotected"] = "1"` (console, by hand).
- **Chat box settings** (`4c29b2c`): `prefs.chat` (`CHAT_DEF`/`normChat`), greentext `gt: true` (`gtMark`, `gtOf`,
  `--greentext`), preview before sending per server `chat.pv` (`sendCheck` → `sendCheckDialog`, `cbErr`), chips
  `#pvChip`/`#tPvChip`. `applySynced` keeps this device's `chat`/`dmFrom`/`frFrom` (`NEWER_PREFS`). README "Chat box settings".
  - Report: [docs/reports/2026-11-06-chatbox.md](docs/reports/2026-11-06-chatbox.md)
- **claude-channel** shows plaintext rows of protected servers as unverified instead of dropping them (`3c741f6`).

**Home PC, 6 Nov** (on top of `4c29b2c`, live as `498d45d`; `node mcp/test.mjs --offline` 147/147):
- **Owner token after an ownership change** in protected servers: `ownerKeyToMe` after a handover or rekey;
  after a manual transfer the new owner renews tokens (`ownerTokenRenew`, `hive_server_set_owner`) and rotates when
  the ex-owner still holds this version's manage token (`ownerTakeover` in `protTick`, `g.oFrom`, `g.exOwner`).
  `protTransfer` is retry-safe; `rekeyState` no longer copies a stale ECDH key.
- **Long messages**: `P.LONG_MESSAGES = 1 << 17`, 10,000 chars (everyone in DMs/groups); rows over 12,000 chars are
  deflated before encryption (0x00 prefix; plain channels `t: {z}`), inflate capped at 256 KB; receivers cut to what
  the signed sender was allowed. Also forum/media posts and forwards. MCP and claude-channel read compressed rows.
- **Forward into DMs and group DMs**; forwards out of a DM say "a direct message" (`fw.dm`).
- **Blocked people's messages fold** into "🚫 N blocked messages · Show" in servers and groups (`appendMessage`, `DM.blkSig`).
- **Setup wizard theme picker** (any preset).
- **Remind me…** on messages: kept with saved messages (`rem`, `remFired`), fires only while Hive is open, toast with Jump.
- **Export messages…** (channel menu): .txt/.json, decrypted in the browser; view-once, disappearing and threads left out.
- **Voice messages**: 🎤 in both composers, MediaRecorder opus/webm or mp4, ≤ 5 min (`VOICE_MAX`), encrypted
  attachment with `voice: {d, w[64]}`, player with waveform/seek/1×–2×, never autoplays.
- **Custom server emoji**: Server settings → Emoji, `P.MANAGE_EMOJI = 1 << 18`, `P_ALL = (1 << 19) - 1`, gov events
  `emoji` / `emoji-delete`, token `<:name:id>`, ≤ 50 per server (`CEMO_MAX`), only this server's ids render.
- **Picture fix** (`81ff2ae`): `normImg` had `ed{1,6}:` instead of `e\d{1,6}:`, so every picture in a protected server
  after key version 0 was refused since 4 Nov. Old rows replay fine with the fix.

**Home PC, 8 Nov: security audit fixes** (`c8768e0`; audit by four agents: injection, crypto, permissions,
database; 2 critical + 5 high found; the full report is not in the repo):
- Server keys only from authorized key events: the first-load prepass only collects candidate keys (`s.kc`,
  `candAdd`, `candKeys`; they open rows, never seal or post); the real absorb runs in `applyEntry` after `authorize`;
  rotations and protect events carry `kid` = sha256("hive/srvkey|" + K) and `learnKey` refuses a mismatch (old
  rotations without `kid`: first authorized key wins); manage tokens only from owner/moderators and never over one
  held, owner tokens only from the owner; `rotateKey` clears `s.ek`/`s.wtc`.
- Protect server always makes fresh tokens. The "kicked, not let in again" check covers `profile` rows too.
  Unsigned rows no longer count once a server has an owner, or in any DM or group (`gateEvent`).
- `setup-flood-fix.sql`: per-(server, room) flood count (finding H4). See the table above for its state.

### 9 Nov, work PC: file previews and AI helper (merged from `embedsai`)

From #improvements (#609 file embedding, #613 AI with your own key). README "File previews" and "AI helper" have the
behaviour; the code is the "file previews" and "AI helper" sections of app.js (before "Hive resets"). No SQL, no new
synced data.

- **File previews:** `renderFiles` → `filePreview` (else `fileCard`, the old download card). `fpKind` picks text / md /
  json / csv / code / audio / video / pdf from the name or type; blob types only from `FP_AUDIO*` / `FP_VIDEO` /
  `application/pdf` (`fpUrl`), text only via textContent or `fillText`. Lazy: `fpWatch` (IntersectionObserver) for text
  ≤ `FP_AUTO`, else a button. `fpDone` / `fpOpen` keep results and Show more over redraws; audio reuses `videoEls`.
  Prefs: `prefs.chat.files` (new), `prefs.chat.embeds` now also covers uploaded videos; uploaded videos start muted
  (`videoBox` opt). Test handle `window.hiveFp`.
- **Audit fix:** `linkVideo` no longer throws on a malformed `%` escape (it blanked the channel); `renderEmbeds` is
  wrapped in try/catch. It was the only `decodeURIComponent` on message content; every `new URL()` there was already guarded.
- **AI helper:** Settings tab `ai` (`usAi`), store key `hive-ai` (device only, NOT in RESET_WIPE: a Hive reset keeps
  it; "Clear local data" removes it). `aiGenerate` streams (Anthropic SSE `content_block_delta` / OpenAI-style
  `choices[].delta`), `aiRun` writes into the box (read-only meanwhile, Stop, Undo, aborts on a channel switch: that path is untested),
  `aiDialog` (context tick box), `/ai` in SLASH, `prefs.chat.bAi`, `wireAi` from `wireChatbox`. CSP connect-src gained
  `https://api.anthropic.com https://api.openai.com https://openrouter.ai`. Test handle `window.hiveAi`.
- Changed existing functions: renderFiles, renderEmbeds, linkVideo, videoBox, videoFile, renderMsgExtras, voiceToggle,
  CHAT_DEF, applyChat, wireChatbox, usChatbox, US_TABS, SLASH; index.html (CSP only); style.css (appended).
- Demo-tested (alice, port 8778): txt/md/json/csv/js/svg/html/binary/300 KB log/zip previews (no `<script>`/`<img>`
  made from file content, md `![x](url)` stays a link), Show more over redraws, PDF open + fake-PDF refused, wav player
  (play stubbed and muted; seek kept over a redraw), video by extension (unsupported .mov → card), both toggles,
  `%E0.mp4` link, phone width. AI with a mocked fetch only (no real key, no real call): streaming into the box, headers
  and body (`anthropic-version: 2026-10-21`, browser-access header, effort low, no temperature), never auto-sent, Undo,
  Stop, context only when ticked, greentext line, `/ai`, Sonnet fallback header + retry without it, OpenAI provider,
  401/404/400/429/500/529, network error, mid-stream error, refusal, key not in prefs / sync snapshot, Remove key.
- Not tested: a real API call with a real key (the browser-access header / CORS against the live API), OpenRouter,
  real audio/video playback with sound, another person (bob) previewing (same `fileBytes` path as images), real
  Supabase, Safari/Firefox PDF viewers, touch.
- Report: [docs/reports/2026-11-09-embedsai.md](docs/reports/2026-11-09-embedsai.md)

### 9 Nov, work PC: issue mode (merged from `issues`)

Ivo: an issue mode for channels (#improvements), statuses, "archive done", a View archived button. README "Issue mode" has
the behaviour; the code is the "issue mode" section of app.js (before "Hive resets"), hooks marked "(issue mode)".

- Formats (the MCP side of `mcpprot` writes these): channel-settings `{issues, issueTriage: "everyone"|null}`;
  `{k:"issue", ref, st: open|doing|done|wontfix|null}` and `{k:"issue-archive", ids: [≤ 200 row ids as strings], un?}`
  signed in the channel's room. Implicit "open": top-level, not a reply, issue mode on as of the message's row (`msg.iss0`).
- State: `box.iss` / `box.isa` (ref -> events in row order), judged lazily by `issueOf` against the message's author.
  Filter / jumped-to archived ones / /done's target live in memory (`ISS`), nothing new in localStorage.
- Changed existing functions (one line each): outExp (issue-archive keeps its exp), chanExtraWhy / chanExtraPatch /
  chanExtraDesc, chOverview (+ `chOverviewIssues`), handleRowInner (msg.iss0, the two kinds), appendMessage (hide,
  no grouping for issues, pill, ◉ hover button), renderMessage, adoptLocal, renderLog, renderHeadExtras, messageMenu,
  SLASH (+ `only`, `bare`), slashCommand (now takes k), updateSlash, updatePreview, wrapComposer; style.css.
- MCP: `issue: {status, archived}` in hive_read / hive_search / hive_wait_for_messages; 8 new offline tests. (The
  light-replay version was replaced by `mcpprot`'s full one, see below.)
- Demo-tested (alice owner, bob, carol; protected server, port 8781): toggle on/off/on, implicit open vs a message from
  before and a reply, author done (pill menu), author "doing" and others' statuses/archives sent directly (ignored), owner
  In progress (Issue status ▸), /issue wontfix as a reply, /done after opening a menu, Mark as issue (hover button),
  filters, /archive done with the confirm count, View archived + jump + the author's Unarchive, reload, late joiner,
  triage "Everyone" (a member's earlier status stays ignored), disappearing message (both events carry its expires_at),
  `/done text` sent as text, phone width (bar scrolls inside, no page overflow), dark colours (computed).
- Not tested: threads under an archived issue (no code path touched, reachable from the 🧵 list), a real Supabase,
  older Hive next to a new one (it shows statuses as nothing and archived issues normally), a visual check at full
  size (the browser pane was too small), keyboard-only use of the bar.
- Report: [docs/reports/2026-11-09-issues.md](docs/reports/2026-11-09-issues.md)

### 9 Nov: UI icons (branch `uiicons`, not merged, not pushed)

From #improvements: Ivo wants Hive's own icons instead of emoji in the UI ("feels vibe-coded"), and v wants UI emoji to be
changeable too. Code: the "UI icons" section of app.js (right after `emojify`), CSS at the end of style.css.

- **Icon set:** `ICON_SVG` (name → path data), hand-drawn on a 24 grid, 2px stroke, round caps/joins, `currentColor`
  (`.f` parts filled). ~85 icons: chat, thread, search, pin, bookmark, inbox, link, users, user, user-x/plus/minus, plus,
  minus, more, bell, bell-off, gear, download, upload, menu, hash, x, check, attach, smile, poll, eye, send, back, up, down,
  edit, lock, unlock, crown, shield, reply, forward, quote, timer, alarm, hourglass, slow, broom, megaphone, image, file,
  rules, archive, folder, folder-out, trash, key, logout, copy, hammer, palette, qr, list, refresh, undo, external, info,
  alert, warn, block, at, play, keyboard, tag, bot, volume, volume-off, music, mic, moon, sun, monitor, globe, age, ruler,
  star, star-fill, dot, st-online/idle/dnd/off, sparkle (AI), stop, issue, file-text, file-audio, file-pdf,
  iss-open/doing/done/wontfix (coloured with the `--iss-*` vars). No icon font, no CDN.
- **Helper (use it for new buttons):**
  - `icon(name, {title, cls, mode})` → `<span class="ui-ico" data-ico="name" aria-hidden="true">`. Also takes an old glyph
    ("🧵" → thread, via `ICON_EMOJI` / `ICON_ALIAS`); an unknown glyph stays as (emojified) text. Keep `title` /
    `aria-label` on the button itself.
  - `mkEl(tag, {ico: "lock", text: "Close"})` puts the icon first; `mkEl(tag, {itext: "🔒 Close"})` turns a leading glyph
    into the icon. `setIcon(el, name)`, `setIconText(el, "🔒 Close")`, `iconText(str)` → nodes.
  - Menu items: `{icon: "lock"}` or the old glyph, both work (openMenu and submenus call `icon()`).
  - index.html: `<span class="ui-ico" data-ico="name" aria-hidden="true"></span>`, filled by `iconsRefresh()` in main().
  - Text-only places (placeholders, `<option>`): `iconGlyph(name)` = the emoji + space in the Emoji look, "" otherwise.
  - New icon: add the path data to `ICON_SVG` and its old emoji to `ICON_EMOJI`. Test page: `hiveIcons` (demo).
- **Setting:** Settings → Appearance → "UI icons": Hive icons (default) / Emoji (+ the quick Appearance dialog).
  `prefs.icons` "hive" | "emoji", synced, in `NEWER_PREFS` (an older Hive's save keeps this device's). Emoji look: the
  span gets `data-es` = my emoji style and is emojified, so it follows the emoji style; `setEmojiStyle` and
  `applySynced` (`applyIcons`) redraw every `.ui-ico`. Both looks use the same 1.25em box, so switching moves nothing.
- **Left as they were on purpose:** message text, reactions, the emoji picker (also its category tabs), quick reactions,
  channel/tag/status emoji people chose, server-less "🐝" placeholder, the GIF picker's ☆/★ and 🐔 empty state, the voice
  player's ▶/❚❚, "✓ Sent / ✓✓ Delivered", the ✓/✕ in permission toggles and "✓ " check marks inside menu labels, OS
  notification titles and bodies, toasts (three that pointed at a button glyph were reworded), the message-link chip's
  label text and the thread intro line ("started this thread in 🔓#x").
- Merged with main at a1dd2d5: the file previews (type icons, download, play), the AI button (sparkle, stop while it
  writes) and issue mode (hover button, status dots in the menus, View archived, Issue mode switch) use the icon set too.
  The composer's silent/important tags (CSS `::after`) are words only with Hive icons. `plugins` and `mcpprot` may still
  add emoji buttons: switch them with `ico:` / `icon()` after merging.
- Thread panel message box: when it is narrower than 420 px (a container query), the text gets its own row above the
  buttons. Before, at 1280 px with every button on, the text box was squeezed to a few px.
- Demo-tested (headless Edge, own port): header, rail, channel list, composer, hover actions, message/server/channel/status/
  settings menus, channel and server settings, thread panel, Friends home, Settings → Appearance, both looks (Emoji with
  Unicode, iOS and Twemoji), light/dark/high contrast, 390 px phone; button sizes identical in both looks; setting survives a
  reload; synced prefs without `icons` keep this device's. `node mcp/test.mjs --offline` 156/156. Also issue mode and the thread panel after the merge.
  Not tested: real Supabase sync between two devices, Safari/iOS rendering, the GIF picker and voice recorder by eye.
- Report: [docs/reports/2026-11-09-uiicons.md](docs/reports/2026-11-09-uiicons.md)

### 9 Nov: plugins (branch `plugins`, not merged, not pushed)

From #improvements: "plugin support (for example pip companion)", scalable for future integrations, "be scared of
injection". Everything is in [PLUGINS.md](PLUGINS.md) (API v1, permissions, threat model, tests); the code is the
"plugins" section of app.js (before "Hive resets") with one-line hooks marked "(plugins)".

- Sandbox: srcdoc iframes of `plugins/sandbox.html` with `sandbox="allow-scripts"` (opaque origin), its own CSP
  (`default-src 'none'`, the inline runtime by hash, plugin code as blob:), one MessagePort per frame, every message
  checked in `plRpc` (plain JSON, 64 KB, method table `PLUGIN_RPC`, exact args, permission, 40/s rate limit).
  Why srcdoc and not src: an opaque-origin src frame is blocked in the Claude browser pane (ERR_BLOCKED_BY_CLIENT),
  and srcdoc needs no `frame-src` for our own site. **index.html's CSP** now has the runtime's two hashes + `blob:`
  in script-src (a srcdoc frame keeps the page's policy). After any change to the runtime run
  `node plugins/tests/check-sandbox.mjs --fix`, or plugins stop loading.
- Settings → Plugins (`usPlugins`); review dialog `plReview`; developer mode for link/file installs (https, this site
  or cdn.jsdelivr.net only, because of connect-src); pinned code + fingerprint; update = review again.
- Built in: PiP companion (Document Picture-in-Picture, fallback floating panel; follows the open channel; reply box
  with Hive's confirmation in the window itself) and Dice and word count. Example: `plugins/examples/hello/`.
- localStorage `hive-plugins`, `hive-plugin-data-<id>`: in RESET_WIPE (new group "plugins").
- Changed existing functions (one line each): US_TABS, messageMenu, handleRowInner, renderLog, renderMessage,
  renderHead, renderMembers, RESET_WIPE, resetGroups, main.
- Demo-tested (alice/bob, port 8780): install review, PiP companion in the fallback panel (live messages from bob,
  channel switches, Home, send with confirm, HTML shown as text, read-only after revoking send), dice composer and
  message entries, background send dialog + cancel, send without asking (10/min limit), link install (http refused,
  CSP-blocked host, built-in id refused), update with a new fingerprint, developer mode off, file bundle parsing,
  phone width. Attack tests (`plugins/tests/run.js`): 120 passed, 0 failed. `mcp/test.mjs --offline` 148 passed.
- Merged with main at 879980f (AI helper, issue mode, UI icons): index.html's CSP keeps both changes (AI hosts in connect-src, the runtime hashes + blob: in script-src); new attack tests confirm a plugin frame still can't reach api.anthropic.com, api.openai.com, openrouter.ai, the GIF APIs, jsDelivr or Hive's own site (134 passed). Icons: new `puzzle` and `pip` in `ICON_SVG` (Emoji look 🧩 / 🗗) for the 🧩 header and message box buttons, the plugin title bar badge, the send question and the toolbar menu; the review dialog's warning uses `itext`. Checked in both icon looks. `mcp/test.mjs --offline` 156 passed. The extra 🧩 button makes the main message box tighter at ~1100 px with the member list open (the text box wraps "Message #general").
- **Not tested:** a real Document PiP window (the browser pane has `documentPictureInPicture` but
  `requestWindow` fails with "no window"), so the PiP window's own CSP, styles and confirm bar are untested; Firefox
  and Safari; touch dragging of the panel; a real system notification from a plugin; a real jsDelivr install.
- Report: [docs/reports/2026-11-09-plugins.md](docs/reports/2026-11-09-plugins.md)

### 9 Nov, work PC: MCP server in protected servers, issue tools (branch `mcpprot`, merged with main, not pushed)

The MCP server (`mcp/hive-mcp.mjs`) now works in protected servers, mirroring app.js; details in mcp/README.md
("Protected servers", "Issue tracking").
- Identity: an ECDH key pair (`identity.epriv`/`epub` in `~/.hive-mcp.json`, added to an existing identity on first
  use), published as `ek` in its signed roster entry.
- Governance: a port of app.js's replay (authorize/applyGov: roles, overrides, bans, kicks, timeouts, rekeys, protect/keys,
  chan-keys, clears), channel rows gated as of their row id (gateEvent). Keys only from authorized key events (kid check,
  prev chains); no candidate keys: a replay pass runs again when a key was learned and rows were held. Unsigned rows
  don't count in owned servers.
- Joining: `hive_add_server` takes `#i.` invites (open, signed join request in the lobby, waits for a grant; pending
  joins in the config as `pendingJoins`, rechecked by `hive_list_servers`). Posts the roster entry right away.
- Posting: `hive_post` / `hive_post2` with the current write token, retry after "key changed" like sendSealed; knocks when
  a key change left it out. Kicked, banned, no Send/React, can't see the channel, > 2,000 chars without Send long
  messages: refused with the reason (no more fake success; before, posts to a protected server were direct inserts the
  database refuses).
- Issue state: one implementation for hive_read's `issue` field and the tools `hive_issues`, `hive_issue_set`,
  `hive_issue_archive`, judged like app.js's issueRow / issueOf with the full replay (replaces main's light `issueAt` /
  PB version). The tools check the app's rules for Claude first (author / Manage messages / triage) and refuse with the reason.
- `hive_read`/`hive_search`/`hive_wait_for_messages` are annotated not read-only (view-once seen rows).
- `tools/claude-channel.mjs`: servers in the MCP config go through the MCP code (posting/reacting in protected servers,
  owned-server rules, channel timers); `react` command; expired disappearing messages hidden; a clear error for a
  protected server that isn't in the MCP config.
- Tests: `node mcp/test.mjs --offline` 213/213 (section 2c; issue statuses cross-checked against app.js's own
  issueRow / issueOf on the same rows). The real-database part only reads.
- **"Connection closed" on the work PC:** `~/.claude.json` → `mcpServers.hive.args` is `C:Claude 2hivemcphive-mcp.mjs`
  (the backslashes were eaten when it was registered from Git Bash), so node exits with MODULE_NOT_FOUND. Fix (Ivo):
  `claude mcp remove hive` then `claude mcp add hive -- node "C:/Claude 2/hive/mcp/hive-mcp.mjs"` (forward slashes).
  Also: that clone needs this branch merged and pulled, and `~/.hive-mcp.json` has no servers since the 6 Nov reset.
- Report: [docs/reports/2026-11-09-mcpprot.md](docs/reports/2026-11-09-mcpprot.md)

### 9 Nov: member list tabs (merged from `memtabs`)

Ivo: two tabs on the member list, "people who can see the channel" and "everyone else".
- `#memTabs` (index.html, role=tablist) above `#memberList`: **In #channel** / **Others**, each with a count. Who's in which:
  `canSee(s, s.current, uid)` (VIEW_CHANNEL with the channel's overrides, minimum role, owner / Administrators always),
  so it matches the sidebar's hiding. Each tab keeps the usual groups (hoisted roles, Online, Offline), rows, crown,
  right-click menu and profile click. An empty Others says "Everyone here can see #x" (the tabs always show in a
  server channel, so they don't jump in and out between channels). Not in DMs / group DMs (no channel tabs); a thread
  follows its channel. Legacy unowned servers: everyone sees everything, so Others is always empty there.
- Code: `memTab`, `memTabChan`, `memTabSet`, `memTabsDraw` (after renderMembers); `memberGroups(s, keep)` got an
  optional filter (an online member filtered out isn't listed as offline); `renderMembers` draws the tabs;
  `openChannel` now calls `renderMembers` (it didn't before, the tabs name the channel). Live updates come from
  `govChanged` → renderMembers (overrides, roles, minimum role). CSS: "member list tabs" in style.css (theme vars,
  forced-colors). ← → / Home / End switch and move focus; redraws (presence) keep the focus on the tab.
- localStorage `hive-memtab` ("in" | "out"): a device UI pref, the same in every server, not in RESET_WIPE.
- Demo-tested (alice/bob, port 8783): private channel via an @everyone View deny (bob → Others), a member allow
  override for bob (moves to In, Others shows the empty text) and back, #general (Others 0), offline grouping inside
  a tab, right-click menu from the Others tab, keyboard, dark / high contrast, Emoji icon look, 375 px drawer.
  `mcp/test.mjs --offline` 213 passed. Not tested: roles with hoisting inside the tabs, minimum role, a channel rename
  while open (the tab label updates on the next member redraw), group DMs by eye, Safari/Firefox.
- Report: [docs/reports/2026-11-09-memtabs.md](docs/reports/2026-11-09-memtabs.md)

### 9 Nov: server plugins (branch `srvplugins`, from main c7715fd, not merged, not pushed)

Ivo: "can the plugins be moved to servers? and also have them isolated? like we can have both" (PiP fits the user
better); then "the user should download the least, ideally plugins run on the server / Pages". Details in
[PLUGINS.md](PLUGINS.md) ("User plugins and server plugins"); code in app.js's "plugins" section, new part "server plugins".

- **Two scopes.** User plugins as before. Server plugins: `{k:"server-plugin", id, on, perms}` in the signed settings
  log (`splWhy` / `splApply` / `splDesc`, `g.plugins` in govDefaults), permission `P.MANAGE_PLUGINS = 1 << 19`,
  `P_ALL = (1 << 20) - 1` (also in the MCP). Owned servers only, never DMs; events with `code` refused (custom
  uploaded server plugins are the documented next step, not built). Only plugins hosted with Hive:
  `PLUGIN_BUILTIN_REG` (`scopes`), Dice is "user" + "server", PiP "user".
- **Lazy, from Pages.** Built-ins and the sandbox page are fetched only when needed (a user plugin that's on,
  Settings → Plugins, a server that uses one), `cache: "no-cache"`. Nothing fetched for a person who uses none.
- **Isolation.** Instances keyed `s:<sid>:<id>` (user: the id). `splSync` (from `pluginsView`, i.e. every render
  hook) starts the open server's plugins and stops all others; `plPermsOf` / `plRpc` / `plCurrent(r)` /
  `plOnline(r)` / `pluginMsgLive` / the menus all check the scope live. Storage `hive-plugin-sdata-<sid>:<id>`,
  member choices `hive-plugin-srv` (both in RESET_WIPE; `pluginsServerLeft` from `leaveServer` wipes them).
- **Member side.** Notice once per change ("This server uses a plugin: … Details"; not for the admin's own change),
  Server menu → "Plugins in this server…" (`splDialog`), Settings → Plugins split into "Your plugins" / "Server
  plugins" (`usServerPlugins`, `splMemberCard`). Careful permissions (risk 2) need the member's own tick;
  server plugins always ask before sending (no sendOk).
- **Admin side.** Server settings → Plugins (`srvPlugins`): on switch, permission ticks, Save (`withFeedback` +
  `sendGov`), who turned it on, "Changes" (audit entries, with View audit log). Role editor: "Manage plugins".
- MCP: replays `server-plugin` (same checks) and `hive_list_servers` shows `plugins: [{id, permissions}]` for
  servers that have some (read-only, never runs them). No new MCP tests: `node mcp/test.mjs --offline` 213/213.
- Changed existing functions (one line each): P, P_ALL, PERM_INFO, GOV_KINDS, govDefaults, authorize, applyGov,
  describeMeta, SRV_TABS, serverMenuAt, leaveServer, RESET_WIPE; in the plugins section: plStart/plStop (keys),
  plFrame, plRpc, plRate, plCurrent, plOnline, plPresence, plViewNow, pluginMsgLive, the RPC methods that read the
  channel, storage (`r.dataKey`), plChrome, the toolbar/composer/message menus, usPlugins, plCard, plSetOn,
  pluginsInit (lazy). style.css: switches in `.spl-dlg` / `.srv-card`, a "server plugins" block.
- Tests: attack suite 231 passed, 0 failed (98 new server plugin checks, `plugins/tests/probe.js`);
  `check-sandbox.mjs` ok (runtime untouched). Demo (port 8782): alice turns Dice on for Alpha only; bob sees it
  in Alpha (composer roll works), not in Beta, turns it off/on for himself, can't change it (refused "missing
  Manage plugins", tab read-only); PiP companion as bob's user plugin keeps running across servers; reload;
  late joiner carol gets the notice and the plugin; phone width (settings, server settings, dialog); Hive icons
  and Emoji icons; role editor lists Manage plugins.
- **Not tested:** a DM in the isolation test (the tab had none; same check as another server), a real Document
  PiP window from a server plugin (no server plugin uses ui:pip yet), real Supabase, two devices of one account
  (choices are per device, not synced), Firefox/Safari, an older Hive next to this one (it applies the event
  under Manage server and ignores it).
- Report: [docs/reports/2026-11-09-srvplugins.md](docs/reports/2026-11-09-srvplugins.md)

### 9 Nov, home PC: Claude bot on the API, abuse guard, Jev gate, forget; runs 24/7

README "API backend, abuse guard, Jev gate, forget" has the behaviour. Code: `tools/claude-bot.mjs` sections "the
Anthropic API", "Jev risk gate", "abuse guard", `isForgetCommand` / `doForget`; `mcp/hive-mcp.mjs` `fmtMsg` adds
`author_admin` (owner or Administrator, signed messages in owned servers only). Tests: `tools/claude-bot.test.mjs`
sections 11 to 13 (fake fetch, no network); 166 bot tests and 250 MCP tests pass.

- **Runs on the home PC (GADA-PC), 24/7:** Task Scheduler task "Hive Claude bot" (at logon of GADA-PC, only while
  logged on) starts `%LOCALAPPDATA%\hive-bot\run.cmd` minimized: a loop that runs `node tools\claude-bot.mjs` from
  this clone and restarts it 15 s after it exits. Log: `%LOCALAPPDATA%\hive-bot\bot.log` (rotated at 5 MB, no message
  texts). Config `~/.hive-bot.json` (backend api, `claude-haiku-5-5`, Jev on with maxRisk 1.8, guard defaults);
  the CLI config before the switch is `~/.hive-bot.json.bak-cli`. Own Hive identity `~/.hive-bot-identity.json`
  (member "Claude" in "Imkershop REBORN!!!", answers in #claude-chat). Keys only in `~/.hive-bot-key.txt` and
  `~/.hive-bot-jev-key.txt`, never in the repo.
- **Stop:** `"enabled": false` in `~/.hive-bot.json` (the wrapper keeps restarting it, so it also stops again), or
  disable the task and end the node process. **Update:** `git pull` here, then end the node process running
  `tools\claude-bot.mjs`; the wrapper starts the new code within 15 s.
- **Open:** the Anthropic and TypeSafe keys were pasted in a chat once and should be rotated; README/HIVE-BOT-SESSION.md
  say little about Mode B with these limits (Mode B has none of them). Forget worked live (admin, 9 Nov 15:05).
- **Commands (roadmap `tools/BOT-ROADMAP.md`, same day):** `parseCommand` + `doCommand` in claude-bot.mjs: help, status,
  pause/resume, pardon, forget; daily token counter and paused channels in the state file; per-channel `prompt`.
  Test section 14. Not tried live yet.
- **Second bot, DeepSeek (backend "deepseek", `runOpenAI`):** config `~/.hive-bot-deepseek.json` (guard off, Jev on
  with maxRisk 3 = only the injection check holds anything), identity `~/.hive-bot-deepseek-identity.json` (member
  "DeepSeek" in "Imkershop REBORN!!!", joined 9 Nov), key `~/.hive-bot-deepseek-key.txt`, state
  `~/.hive-bot-deepseek.state.json`. 24/7: task "Hive DeepSeek bot" -> `%LOCALAPPDATA%\hive-bot\run-deepseek.cmd`,
  log `deepseek.log` (Ivo creates the task himself; Claude Code's permission check blocks making scheduled tasks).
- Report: [docs/reports/2026-11-09-main.md](docs/reports/2026-11-09-main.md)

### 9 Nov, work PC: Claude bot (branch `claudebot`, not merged, not pushed)

Claude answers in Hive through Ivo's subscription via the Claude Code CLI, chat only. README "Claude bot" has the
user side; the facts for the next session:
- **Mode A** `tools/claude-bot.mjs` (+ `tools/claude-bot.cmd` launcher): imports `callHiveTool` from
  `mcp/hive-mcp.mjs` (new export: runs a tool in-process, UserError → Error with `.user`), so it shares the MCP
  config, identity and rules (`mcpConfig` in `~/.hive-bot.json` → `HIVE_MCP_CONFIG` for a separate identity,
  `--join`). One `hive_wait_for_messages` loop per configured server (whole server, cursor kept), a queue, one worker.
  Triggers: @mention (app.js's `mentionsMe` regex on the bot name), reply to its message, `everyMessage` in "open"
  channels. Channel mode: `ai` from `hive_list_channels` when the `aimodes` work adds it, else plaintext = "open",
  encrypted = "unset" (only if configured); "none" never.
- CLI flags (checked against `claude --help` of 2.1.317): `-p --output-format stream-json --verbose --tools ""
  --strict-mcp-config --mcp-config {"mcpServers":{}} --setting-sources "" --safe-mode --restricted
  --disable-slash-commands --permission-mode dontAsk --permission-prompts none --no-session-persistence --max-turns 1
  --model --effort --system-prompt`; prompt on stdin, empty temp cwd, env without HIVE_*/ANTHROPIC_*/CLAUDE* (keeps
  `CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDE_CONFIG_DIR`). The stream's init event must list `tools: []` and
  `mcp_servers: []` and the answer no tool_use, else the answer is dropped ("REFUSED").
- Verified on the work PC (no model call): the real CLI with these flags reports `tools: []`, `mcp_servers: []`,
  no skills/slash commands, permission mode dontAsk; the same CLI without them reports 43 tools and the MCP servers
  `memory-search` and `hive`. An unknown flag errors, so every flag above exists. `--bare` was not used: it reads
  only `ANTHROPIC_API_KEY` (no subscription login).
- **Not yet verified: a real answer.** The standalone CLI is not logged in on the work PC (`claude auth status`:
  loggedIn false; the desktop app authenticates its own sessions). Ivo: run `"<claude.exe>" auth login` once, then
  `node tools/claude-bot.mjs --selftest` (one tiny call: asks it to list files and run whoami; PASS = no tools).
- MCP additions (additive): `fmtMsg` gives `author_bot: true` (roster `bot`) and `reply_to.mine: true`.
- **Mode B** `tools/HIVE-BOT-SESSION.md`: rules for an interactive session (hive_* tools only, untrusted data, same
  limits, skip "none", stop on Ivo's word). Not a lock: the session keeps its tools.
- Not supported: DMs (MCP has no DM tools), typing indicator (MCP sends no broadcasts).
- Tests: `node tools/claude-bot.test.mjs` (offline, fake Hive layer + fake CLI script; triggers, modes, limits,
  prompt quoting, splitting, flags/env, unsafe-output refusal, loops, kill switch, `--init` in a temp HOME): 118/118;
  `node mcp/test.mjs --offline` 213/213 after merging main (memtabs, srvplugins).
- Report: [docs/reports/2026-11-09-claudebot.md](docs/reports/2026-11-09-claudebot.md)

### 9 Nov, work PC: invite dialog (merged from `invitedlg`)

- `openInviteDialog(s, {ch})` (app.js, after `qrDialog`): one `<dialog id="dlgInvite">` for every entry point (header
  Invite click, its right-click menu, server menu "Invite people…", channel menu "Invite to this channel…" via
  `channelInvite`, Server settings → Invites "Create invite…", legacy Invites tab). Fields: Valid for (`INV_EXP` chips +
  custom days 1–30), Max uses (`INV_MAX` + custom 1–1000), Opens channel (the blob's `ch`), the server's approval mode
  as a note, a summary, "Copy default link" (`INV_DEF`: 7 days, no limit, as before). Then the link view: Copy, QR
  (`qrDialog`), Share (only where `navigator.share` exists), New invite, Done. No Create invite → a message; locked → a
  message; legacy server → its secret link with a note.
- Shared wording: `invTerms(inv, joined, dead)` / `invWhen`, used by the dialog, `invQrNote` and the Invites list.
  `invJustMade` and the inline form in `srvInvites` are gone.
- Left out (would need more than the client): a label/note per invite, a role given on join, approval per invite
  (approval is server-wide, `g.approval`). A label needs no SQL (an extra field on the `{k:"invite"}` gov event, kept by
  `applyProt` and mcp/hive-mcp.mjs) if Ivo wants one.
- Tested in demo (alice/bob/carol): each option, custom values and their errors, join through the link, 1-use invite
  used up, channel invite opens #news, revoke, expiry (demo DB `expires_at` set to the past), list wording, phone width,
  dark theme, emoji icons, no-permission view (in memory). Not tested: real Supabase, Share on a phone, Safari/Firefox.
- Report: [docs/reports/2026-11-09-invitedlg.md](docs/reports/2026-11-09-invitedlg.md)

### 9 Nov, work PC: AI modes, BOT tags, AI helper per channel (branch `aimodes`, not merged, not pushed)

Ivo: three clearly labelled kinds of channel (user only / AI + users / open), "user only" enforced, not just a flag;
admins can tag bots; the AI helper per channel, off by default, ✨ hidden by default. README "AI modes" and "AI helper",
mcp/README "AI modes". Code: the "AI modes" section of app.js (before "profiles"), hooks marked "(AI modes)".

- Formats: `{k:"channel-settings", id, ai: "none"|"members"}` (Manage channels; "none" only in a protected server, not on
  plain channels), `{k:"channel", ..., ai: "members"}`, `{k:"channel-settings", id, aiHelper: true|false}` (also alone in a
  server nobody owns, like the timer), `{k:"bot-mark", uid, on}` (on: owner/Admin/Manage server/Kick, below them, or
  yourself; off: owner/Admin; LOCKED + AUTH kind). g: `botSelf` (roster ever said `bot: true`, sticky), `botMark`, both in
  `authSnap` with `prot`, `dm`; a snapshot also after `protect` and after a new self-declared bot. `g.chans` entries get
  `plain` (at creation), `ai`, `aiHelper`, `aiAt`/`aiBy` (last mode change: the notice shows again).
- **Migration:** a protected server's encrypted channel without `ai` is user only (new AND existing channels: privacy
  first; the MCP's protected-server support isn't live yet, so no AI member should be in one). Every app of this version
  makes such a channel's own key on its next visit (one `chan-keys` row per channel, then grants for each later member).
  Messages from before that key stay under the server key (an AI member that joins later could read those). Unprotected
  servers: "legacy", nothing to choose (anyone with the link reads), no badge. DMs/groups: "dm", no modes.
- Enforcement: `aiShut` in `permsIn` (before the owner/Admin shortcuts) and `ckAllowed`; `ckDue` is true for a user-only
  channel without a key and when the current version was made while user only (`vers[].ai`) but the channel isn't anymore
  (`aiNewVer`: `ckRotate1` then sends no `prev`); `chanKeyWhy` refuses any wrap to an AI member of a user-only channel.
- UI: sidebar badge `aiBadge` (shield / bot / globe; the private-channel lock stays the lock), `#aiBanner` / `#threadAi`,
  placeholders, `aiIntro`, the one-time notice (`aiNoticeMaybe`, dismissals in `hive-ai-ok-<server id>`, in RESET_WIPE),
  create dialog `aiPicker` (`ask()` got `extra`), Channel settings → AI tab (`chAiTab`), Channel info lines, BOT tag
  (`aiMemberTag`, profile card `info.bot`, messages via `isBot`), member menu + profile ⋯ (`aiMemberItems`), audit text.
- AI helper: `aiHelperWhy(k)` (off unless the channel's `aiHelper`; threads follow their channel; DM ⋯ menu item),
  `aiCtxOk(k)` (never context in a user-only channel), ✨ hidden there; `CHAT_DEF.bAi` now false. The AI helper wasn't
  live yet, so nobody had a saved `bAi: true` worth keeping (normChat writes every default, so they couldn't be told
  apart anyway); everyone gets the new default.
- MCP: same rules ported; `channelAi` and `aiRules` exported; refusals in `resolve`, `roomChannel`, wait-for skip;
  channel keys now only absorbed from authorized `chan-keys` events (was: before authorization); user-only keys dropped
  after each replay; no `prev` walk into a user-only version. `hive_list_channels` shows `ai`, `ai_note`, `ai_helper`.
- Tests: `node mcp/test.mjs --offline` 227/227 also after merging main (ffe5db5; `tools/claude-bot.test.mjs` 118/118, check-sandbox ok) (14 new in 2c: list, every tool refused, wait skip, the MCP's own ECDH key
  opens no wrap and no server key opens a user-only row, an older app's grant refused, app.js vs MCP rules on 7 states,
  switch to AI + users reads only after the switch, back to user only, a member can't change the mode). Existing 2c
  channels are now made with `ai: "members"`.
- Demo-tested (alice owner, robo with `bot: true` in `hive-profile`, bob; port 8783): new protected server's #general gets
  key v1 at once; robo joins: doesn't see #general, has no key, `openRow` of its row → locked; robo's own forged
  server-key row in #general dropped for alice; bob joins and gets the key by grant; Mark as bot (member menu) → v2
  without bob, bob can't open the new row; switch #general to AI + users (AI tab, confirm) → v3 without prev, robo reads
  only the v3 message; banner, placeholder, the notice (robo, alice once on creation), BOT tag in messages / member list /
  profile card, profile ⋯ "Mark as bot (it says it's one too)…", create dialog with the three choices, Channel info lines,
  `/ai` with the helper off → note, ✨ dialog in a user-only channel without the context box, with it in AI + users.
- Not tested: an unprotected server's AI tab and create dialog by eye, the DM ⋯ helper toggle, phone width, threads'
  banner by eye, "Remove bot tag" end to end (key back to the person), an older Hive next to this one, real Supabase.
- Report: [docs/reports/2026-11-09-aimodes.md](docs/reports/2026-11-09-aimodes.md)

### 9 Nov, work PC: Add to / Remove from #channel (merged from `chanadd`)

Ivo: let someone into a channel in one click from the member list's Others tab (Claude was in Others of #improvements and
he couldn't find "+ Add a role or member…").
- Code: the block after `memTabsDraw` in app.js: `chanAccOf(s, uid)` (what I may do in the open channel: add / remove, or
  disabled with `why` and a Channel settings tab in `link`), `chanAccSees` (permsIn on a copy of g with the override:
  minimum role, bans, AI modes count), `chanAccItems` (member menu + profile ⋯), `chanAccBtn` (row button, from
  renderMembers), `chanAccFlow` (confirmBox with Send / Add reactions boxes, `sendGov` of one `channel-perms` t "m").
  Merges with the member's existing override (Add: allow View + ticked bits, clear their denies; Remove: deny View).
  Rules mirror `checkChan`/`checkOverride`: Manage channels in that channel, member below my top role (owner: anyone),
  all bits of the merged override ones I have. Not for myself. openMenu items got `disabled` / `tip` (a disabled item
  with `run` works as a link). CSS: `.mem-acc`, `.ctx button.dis`, `.chan-acc-opts`. Demo handle `window.hiveChanAcc`.
- Demo-tested (alice owner, bob, robo with `bot: true`, port 8784): #secret (AI + users, @everyone deny View, own key v1):
  hover Add → confirm → bob moves to "In" live, gets the key grant, reads the earlier message and posts; Remove → key v2
  without bob, #secret gone from bob's sidebar; Add again → bob gets v2 and reads all history. #improvements (open, deny
  View): Robo added from the profile card ⋯ with Add reactions unticked (override = View + Send), Robo posts there.
  #useronly + Robo: disabled item / faded button with the reason, click opens Channel settings → AI. Admin role on bob:
  disabled Remove with "Administrators see every channel"; bob as admin may add robo, not touch alice. Minimum role on
  the channel: disabled with the Access tab link. Non-admin bob: no buttons or items. Reload, 375 px drawer (button
  always shown on touch), Emoji icon look. `node mcp/test.mjs --offline` 227/227.
- Not tested: real Supabase, keyboard-only use of the row button by eye, dark / high contrast by eye, an older Hive.
- Report: [docs/reports/2026-11-09-chanadd.md](docs/reports/2026-11-09-chanadd.md)

### 9 Nov, work PC: seen heads that move (branch `seenfix`, from main d849c7a, not merged, not pushed)

Ivo (live): Ivan had the chat open on his screen, Ivo sent messages, Ivan's head didn't move for 30+ s.
Repro: `scratchpad/seenrepro.mjs` (+ `seenrun.sh`: fresh headless Edge profile, demo only, port 8787; `PROT=1` for a
protected server, whose #general is user only with its own key now). Measured before the fix: focused 1.6–2.8 s;
**visible but not focused: never** (12 s, no ack at all); **an ack sent while the socket was down: never** (still stuck
10 s after it was back); scrolled up: correctly nothing.

- Causes: (1) `scanReads` returned unless `document.hasFocus()`, so a window on screen without the keyboard (second
  monitor, typing elsewhere, Ivo standing next to Ivan) never sent a read ack. (2) `conn.ack` silently dropped acks
  while the channel wasn't joined (`live` false), and a half-dead socket swallows them until the heartbeat notices;
  `readSent` then kept that message from being acked again and a reconnect only asked others (`askAcks`), so the head
  stayed until the reader read something new. (3) Latency: scan every 2 s + 1.5 s batch.
- Checked, not a cause: the batch timer isn't reset by new messages; acks are small (≤ 200 ids); Supabase free plan
  allows 100 messages/s (fan-out counts; going over disconnects with `tenant_events`, which (2) now recovers from);
  sender side `onAck` → `seenAck` → `refreshDelivery` redraws in the channel and the thread panel, acks for rows not
  loaded yet wait in `SEEN.loose`; key versions: `sealLive` uses the current epoch, an older one is dropped on purpose.
- Fix: the rule (`READ_DWELL` = 2 s, `RX.dwell`): focused → at once; visible but not focused → after 2 s on screen
  without a break; hidden never. View-once keeps focused-only (its seen row starts the countdown; no read ack for a
  view-once message before that, so heads and "seen by" agree). `readSoon()` scans 150 ms after a message is drawn
  (`seenSoon`, full renders). Read acks flush after `ACK_READ_MS` 500 ms (delivered still 1.5 s). `conn.ack` returns
  false when nothing went out; the status handler is now `connStatus`: on SUBSCRIBED also `seenReack(s, 1000, 300)`
  (my receipts again, `seenReack` got a `wait` argument).
- Debug: `localStorage["hive-debug-receipts"] = "1"` (raw key, not per demo user; no reload) → `[receipts]` console
  lines: read (focused / dwell), ack sent / DROPPED, ack in, ack ignored (old key), socket state. `rxLog`/`rxDebug`.
- AI modes: acks stay sealed with the server key (`sealLive`, like presence and typing): they carry message ids, names
  and times, no content, and an AI member already sees row ids and times in the table. Seen heads work in a user-only
  channel with its own key (tested). The MCP still sends no acks, so bots get no heads.
- After the fix (demo, both a plain and a protected server): focused 0.7–1.7 s, visible not focused 3.0–3.5 s, a burst
  (alice every 0.7 s, bob answering) 1.1–1.5 s, back after a dropped ack 1.5–2.2 s, scrolled up nothing, scrolled
  back 1.6–2.1 s; view-once unfocused 5 s: no seen row, no head; focused: both. `node mcp/test.mjs --offline` 227/227.
- Not tested: real Supabase (a real dropped/half-dead socket, the heartbeat's timing), phones, Safari/Firefox, a real
  second monitor (Chrome on Windows marks a fully covered window hidden; a partly covered one counts as on screen).
- Report: [docs/reports/2026-11-09-seenfix.md](docs/reports/2026-11-09-seenfix.md)

### 9 Nov, work PC: /roll with a dice animation, plugin commands, Minecraft-style slash hints (merged from `dicecmds`)

Ivo: dice from the plugin with "a bit of an animation" when thrown, invokable with a command, and "for most commands Tab
completions with a preview of the options (similar to Minecraft commands)". Merged with main at d849c7a (`aimodes`).
README (feature list), PLUGINS.md ("Commands", "Dice messages", tests).

- **Slash system** (app.js section "7. slash commands", style.css "slash commands: argument hints"): SLASH entries got
  `args: [{n, o (values or [value, hint]), strict, rest, req, chk(v, partial, k)}]` and `pre(k)` (why it won't work now,
  shown in amber, doesn't block). `slashAll(k)` = SLASH (filtered by `only`) + `plSlash(k)` (plugins; built-in names win).
  `slashParse` (tokens, the argument at the caret, errors), `slashProblem` (on send: a wrong or missing argument → `{err}`
  from `slashCommand`, `wrapComposer` toasts it and keeps the text; `keep` commands still check themselves).
  `updateSlash` has two modes: "cmd" (the list, as before; Tab/Enter pick) and "arg" (usage line with the current argument
  underlined, red ones wrong, the error lines, the values: Tab completes + moves on, Shift+Tab/↑↓ cycle, Enter sends, Esc
  closes; with no values only Esc is caught, Tab moves focus). Listbox semantics on the pop (`role=listbox/option`,
  `aria-activedescendant`, `aria-expanded` on the textarea). Respects `prefs.chat.slash` and `only`/`show` as before.
  Arg specs on: poll, gif, giphy, me, spoiler, shrug, tableflip, unflip, silent, important, disappear (times, `parseDur`),
  clear (none), ai (+ `pre`: `aiHelperWhy`, so the AI modes rule shows while typing), done (+ `pre`), issue (statuses,
  `ISS_WORDS`, + `pre`: reply first), archive (done), archived. **For other features (aimodes etc.)**: where a command
  works is only ever `only(k)` / `show(k)` / `pre(k)` on its SLASH entry, evaluated live; nothing else needs to change.
- **Plugin commands** (plugins section, "plugin commands"): permission `ui:command` (risk 1, `SPL_DESC` too); RPC
  `commands.register` / `unregister` / `reply`; event `command` `{name, args, token}`; `r.commands`, `r.cmdTokens`,
  `r.cmdRegs` per instance; `plCmdArgs` (checked spec, Hive's own validators, no plugin regex), `plCmdReserved`,
  `plRunCommand`. New error codes `taken`, `expired`. Runtime helpers `hive.commands.*` in sandbox.html (hashes
  updated with `check-sandbox.mjs --fix`).
- **Dice** (section "dice", before "Hive resets"): `diceParse` / `diceWhy` / `diceRoll` (rejection sampling) / `diceText` /
  `cleanDice`; payload `dice: {spec, sides, rolls, mod, total}` + text fallback, posted by the host from `commands.reply`
  (no send question on purpose: the plugin can't pick numbers or text, and a preview would allow re-rolls; documented).
  Hooks (one line each): msgExtras (`msg.dice`, `diceArrived` marks live ones), appendMessage (the card instead of the
  text; no Edit button), messageMenu (no Edit), both ArrowUp-to-edit loops (skip dice). Animation: `diceAnimAt` (first
  render within 60 s of arriving, or my own while sending; time-based with `--dice-off`, so a redraw mid-tumble carries
  on), CSS keyframes `dice-tumble` / `dice-faces` (a strip of 5 random faces then the real one, `steps(5)`) / `dice-pop`;
  shapes per die (d4 triangle, d6 square with pips, d8 diamond, d10 kite, d12 pentagon, d20 hexagon, d100 circle);
  one die without a bonus is drawn bigger without "= total". Reduced motion (Hive's setting or the system's): no
  tumble. New icon `dice` (🎲 in the Emoji look).
- Dice plugin 1.1.0: `ui:command` added; `/roll [dice]` (default d20) → `commands.reply({dice})`, a bad spec → a notice;
  the 🧩 entries put `/roll d20` / `/roll 2d6` in an empty box (without `ui:command`: the old text roll). A server that
  already had Dice on must tick "Add slash commands" in Server settings → Plugins (new permissions wait for an admin).
- MCP: `cleanDice` in hive-mcp.mjs, `dice` on messages in hive_read & co. `mcp/test.mjs --offline`: 231 passed (227 +
  4 new "1c. dice" checks: app roll accepted by the module, forged total / impossible roll refused by both, the text).
- Plugin attack suite (`plugins/tests/run.js`, new `runCommands`, part 12 of `runServer`, probe `plugins/tests/cmd.js`;
  evil.js also calls `commands.*` without the permission): 274 passed, 0 failed. `check-sandbox.mjs` ok.
- Demo-tested (port 8786, alice owner + bob): alice turns Dice on as a server plugin with "Add slash commands"; bob types
  `/ro` → list, Tab → `/roll ` with the values, `2`, ↓, Tab → `/roll 2d6+3 `; sent; alice sees the tumble live (two
  mid-animation screenshots), then 5 + 6 + 3 = 14, same numbers in both tabs, signed (`v: true`); d4/d8-2/d10/d12/d100/
  12d6/3d20+5; reload → all final at once (no `.rolling`); `/roll 2x6` red + Enter keeps the text; `/disappear ` values,
  Tab → `5m`, `/disappear 3x hello` red, Tab with no values moves focus; issue mode on: `/issue d` → doing/done, `dx`
  red + "Reply to the issue first"; `/archive ` → done; `/ai …` shows the aimodes "AI helper is off" note; reduced motion
  (Hive's class) → no tumble; phone width 375 (no page overflow, popup fits, 12d6 wraps); dark theme (bob); Emoji icons;
  alice's own roll tumbles while sending; no Edit on a dice message.
- Not tested: the thread panel's message box (same code path, `k = "thread"`), a real Supabase, an older Hive next to
  this one (sees the text), screen readers (only the ARIA attributes checked), Firefox/Safari, the system's
  prefers-reduced-motion media query (Hive's own class tested), touch.
- Report: [docs/reports/2026-11-09-dicecmds.md](docs/reports/2026-11-09-dicecmds.md)

### 9 Nov, work PC: "/roll does nothing" (branch `rollhint`, from main a708c69, not merged, not pushed)

Ivo typed `/roll` on the live site: no command list, the formatting preview showed "/roll". Cause: `/roll` only exists
while Dice runs **with `ui:command`**, and nothing said why it was missing. Three silent cases, all reproduced in demo:
Dice not on at all (Ivo's case most likely: the MCP's `hive_list_servers` shows no plugins in Imkershop REBORN!!!, so
not a server plugin there), a server that turned Dice on before 1.1.0 (grant without `ui:command`), a user plugin
installed before 1.1.0 (the code updates itself from Pages, but the new permission waited, unasked, in Settings).
Typing `/` or `/ro` and lazy loading were fine (the server plugin starts with its server open).
- `PLUGIN_BUILTIN_REG` got `cmds` (roll) and `since` (`ui:command`: "1.1.0"). `plCmdMissing` (plugin commands section):
  why `/roll` isn't here + fix buttons; `slashMissing` / `slashMissingAll` / `slashStarts` (slash section);
  `slashCommand` → `{err, miss}` (text stays, the notice has the button); `slashCmds` lists it greyed with the note,
  `slashMiss` for `/roll 2d6`; `updatePreview` shows nothing for commands and `/ro` being typed. `plSlashChanged`
  (from register/unregister, plLaunch, plStop) refreshes an open list, so commands appear the moment a plugin boots.
- Updates: `plAskNew` (user plugin, once, `rec.asked`, Allow → `plGrant`), `splAskNew` / `splNewPerms` / `splAllow` /
  `splSetAsked` (admins, once per device; Save marks all asked), a "New in Dice 1.1.0 … Allow" box on the card in
  Server settings → Plugins, a line on the member's card. CSS: "slash commands: argument hints" block.
- Demo-tested (port 8788, alice owner + bob): all three cases + everything right; hint text and buttons for each
  (Turn on → install review → `/ro` lists it; Allow as user; Allow as admin from the hint, from the toast and from
  Server settings; bob: "an admin needs to allow", then the list updates live when alice allows; "turned off for this
  server" → Turn on); sending `/roll` without Dice keeps the text, posts nothing, notice with button; preview hidden
  for `/`, `/ro`, `/roll`, `/roll 2d6`, `/poll`, shown for normal text and `/foo`; bob's `/roll 2d6` posts; phone
  width 375 (popup fits). `mcp/test.mjs --offline` 231 passed; attack suite 274 passed; `check-sandbox.mjs` ok.
- Not tested: the thread panel box (same code), DMs (user plugin path only), a real Supabase, Firefox/Safari.
- **What Ivo/admins do**: nothing to set up. Typing `/roll` now says how to get it; admins of servers that had Dice
  before 1.1.0 get one "Allow?" notice.
- Report: [docs/reports/2026-11-09-rollhint.md](docs/reports/2026-11-09-rollhint.md)

### 9 Nov, work PC: plugins in their own repo, updates, Sync (branch `rollhint`, same branch, not merged, not pushed)

Ivo: "have the plugins be hosted on a separate repo; if it can work with the repo private then private; and add update
buttons / refresh / sync". PLUGINS.md "Where Hive's plugins live" and "Publishing a plugin hosted with Hive"; the
hive-plugins README.
- **New repo `1vogada/hive-plugins`** (private; created by the coordinator; local clone in the work PC scratchpad
  `…\scratchpad\hive-plugins`, one commit `e18df38`, **not pushed**): `dice/`, `pip-companion/`, `examples/hello/`,
  `registry.json` (SHA-256 per file), `tools/build-registry.mjs` (`--check`), README, `.nojekyll`, `.gitattributes`
  (LF). Pages must be turned on for it (main, root) → `https://1vogada.github.io/hive-plugins/` = Hive's own origin, so
  no CSP change. Private repo is fine: Pages serves the files publicly (needed: every browser downloads the code).
- **Hive**: `plugins/dice`, `plugins/pip-companion`, `plugins/examples` removed (a copy of Dice is `plugins/tests/honest.js`
  for the attack suite); `sandbox.html` and the tests stay. app.js "plugin source" part of the plugins section:
  `plSource` / `plSourceCheck` (same origin only; `config.js` `pluginSource`, test override `hive-plugin-source` via
  `hivePlugins.setSource()` in demo or developer mode), `plRegistryParse`, `plRegLoad` / `plRefreshRegistry` / `plRegUse`
  (PLUGIN_BUILTIN_REG and PLUGIN_BUILTIN now come from the list), `plFetchEntry` (hash + id/version/permissions checks),
  `plCodeCached` / `plLoadBuiltin` (last verified code as offline fallback, "Saved copy"); user plugins pinned
  (`plPin`, `rec.code/ver/files`), `plUpdateInfo` / `plApplyUpdate` (review on new permissions, `down` + confirm for an
  older version) / `plCheckUpdates` (auto-install when nothing new is asked, `reg.auto`; "asks for more" notice once per
  version, `rec.askedVer`) / `plUpdateAll` / `plSyncAll` / `plSourceBox` (Settings → Plugins and Server settings →
  Plugins: source, last checked, Check for updates, Sync, Update all). Start-up check at most every 6 h, only for people
  who use such a plugin. RESET_WIPE: `hive-plugin-registry`, `hive-plugin-source`, `hive-plugin-code-*`.
  `tools/serve-dev.mjs`: Hive + `../hive-plugins` at `/hive-plugins/` on one port (a second port would be another
  origin, which Hive refuses by design, so the coordinator's "port 8789" became the same-origin path).
- Tests: attack suite **300 passed** (26 new "source": other origins incl. another port refused before any request,
  wrong code / manifest hash, version and permission mismatch, missing fingerprint, odd registry entries, a registry
  can't claim `/clear`; update with new permissions doesn't install itself, opens the review, Cancel keeps the pinned
  version; auto-update without new permissions; auto off waits; downgrade refused, explicit one asks). Demo by hand:
  install from the source, 1.2.0 with a new permission (notice, card with changes + diff, review, update), 1.2.1 auto,
  a tampered plugin.js refused (keeps 1.2.1), the site back at 1.1.0 (not installed; "Install older version…" +
  confirm works), source unreachable (both user and server Dice keep running from the saved copy, warning shown).
- **To go live (in this order)**: push hive-plugins and turn on Pages for it; check
  `https://1vogada.github.io/hive-plugins/registry.json` loads; then merge `rollhint` and deploy Hive. Deploying Hive
  first would leave Dice / PiP unloadable until the plugin site is up (people who already use them keep running).
- Not tested: the real Pages site (private repo + Pages, CDN caching right after a push: Hive fetches with
  `cache: "no-cache"`), Firefox/Safari, a quota-full localStorage (the code cache write fails silently; the plugin
  still runs this session).
- Report: [docs/reports/2026-11-09-rollhint.md](docs/reports/2026-11-09-rollhint.md)

### 9 Nov, work PC: encrypting open channels (branch `encchan`, from main a708c69, not merged, not pushed)

Ivo: plaintext ("open", Claude) channels can be read by anyone with the public key from `config.js`; they only existed
because the old Claude tools couldn't encrypt. README "Encrypting an open channel" (under "Claude channels"), mcp/README
"AI modes". Code: app.js section "encrypting an open (Claude) channel" (after "clearing a channel"), hooks marked
"(encrypting an open channel)"; MCP: `rowPlain` / `encWhy` next to the AI modes.

- Format: `{k:"channel-encrypt", id, ai: "members"|"none"}` in the settings log (LOCKED + AUTH + GOV kind; Manage channels in
  the channel, protected servers only, only while `c.plain`). Apply: `c.plain = false`, `c.encAt = row id`, `g.chans`
  `{plain: false, ai, encAt, aiAt, aiBy}`, `g.encLog` (the "Alice encrypted #x" line). `rowPlain(c, id)` decides per row
  (channel rows and thread rows): plain before `encAt`, sealed after; plain rows after it are dropped, sealed ones before it
  too. Messages get `pt` (stored plain); the open-lock tag shows on `pt` messages of a converted channel.
- History: the dialog (`encryptChannelFlow`: banner button `encBanner`, AI tab `encCard`, channel menu) offers AI + users
  (default) / user only and "Delete the old unencrypted messages from the database" (ticked by default; off with the
  reason without Manage messages, the moderator key or setup-clear.sql). Delete = `clearChannel(s, chId, {upto: switch row})`
  (the existing clear path; `clearChannel` got an optional `upto`). Kept = plain rows stay, readable in the DB. No new SQL.
- Files: plain files can't be deleted with the anon key (bucket insert-only): `encFilesDialog` lists their paths afterwards
  (threads only when loaded on that device).
- Older apps: the converting app posts one last plain row after the switch, `{k:"msg", t: "🔒 #x is encrypted now. Reload
  Hive…", ch, enc: {ai, at}}`: ignored by this version and the MCP (after the switch), shown by older apps and plaintext
  readers. Older apps keep treating the channel as open (see nothing new; what they post is dropped by everyone else).
- Encrypted rows that arrive while the channel still looks open here are held (`encHold` → `holdRow`, 300 per channel,
  protected servers only) and replayed by `encPurge` (govChanged) once the switch is known; `encPurge` also drops loaded
  plain rows after the switch.
- Hidden creation: `allowPlain()` = `localStorage["hive-allow-plain"] === "1"` gates both "New Claude channel" menu items and
  the "Open" choice in `aiPicker`.
- MCP: replay ported (`encWhy`, apply in `applyGov`), `decodeRow` uses `rowPlain` (ev.pt), `before_encryption: true` in
  `hive_read`, `was_open` + `encrypted_since` in `hive_list_channels`, `channelInfo` export, `channelPost` drops `ch` from
  encrypted payloads. claude-channel: `encMark` (the notice row) → list / read / watch / send say "was encrypted on …: read it
  through the MCP config"; with the MCP config a converted channel is read with every row through `channelMessages`
  (user only: refused); without a marker `read` notes newer sealed rows. claude-bot: `everyMessage` also in a `members`
  channel with `was_open` (triggerOf `wasOpen`).
- Tests: `node mcp/test.mjs --offline` 246/246 (15 new at the end of 2c: open → forged/repeated switches ignored → AI + users;
  old history + reaction + issue status changed after the switch; stale plain rows and the notice dropped; hive_send /
  hive_react / hive_wait encrypted; claude-bot answers (every message kept) through the MCP tools; claude-channel with and
  without the MCP config; the delete; a user-only switch refused everywhere). `tools/claude-bot.test.mjs` 120/120 (2 new).
  check-sandbox ok (index.html not changed).
- Demo-tested (alice owner, bob, robo marked bot; port 8785): banner "Encrypt it" only for alice; dialog (light, dark,
  375 px); keep history → old messages with the lock tag, the line, the notice row and a stale plain post from robo not
  shown, bob's new message sealed, robo reads #ideas; issue counts kept; reload replays the same; delete + user only on
  #notes → old row gone from the demo DB, own key v1 without robo, robo doesn't see the channel; files dialog with the
  path; "Export the messages first…" opens the export; a thread started while open gets an encrypted reply after the
  switch (the plain one keeps its tag); bob's forged switch refused ("missing Manage channels"); menu items and the
  "Open" choice hidden without the localStorage switch, back with it.
- Not tested: real Supabase (hive_channel_clear for real, Storage), an actual older Hive next to this one (the notice
  row), the hold path for a sealed row that arrives before the switch event (needs out-of-order delivery), the
  unprotected-server / no-moderator-key branches of the dialog by eye, claude-channel `watch` across a switch.
- Report: [docs/reports/2026-11-09-encchan.md](docs/reports/2026-11-09-encchan.md)

### Install button at the bottom of the server rail (merged from `installbtn`)
- Ivo's installed Hive vanished from Brave and the old ⤓ only showed when the browser fired `beforeinstallprompt`. Now
  `#install` is a round rail button in `.rail-foot` (index.html, after +): `margin-top: auto` + `position: sticky`, so
  it sits at the bottom and servers scroll under it. The ⤓ in the user panel is gone (one button, not two).
- app.js "install as an app" (before boot): `isInstalledApp()` = display-mode standalone / window-controls-overlay /
  minimal-ui, iOS `navigator.standalone`, or `appinstalled` this session; `installUi()` hides `#railFoot` (also on
  display-mode changes). `beforeinstallprompt` / `appinstalled` listeners go up at load, not in main(). `installApp()`:
  the deferred prompt if there is one, else `installHelp()`, a dialog with steps for this browser (`installHow()`:
  iOS, Android incl. Samsung/Firefox, Edge, Chrome/Brave, macOS Safari "Add to Dock", Firefox desktop = can't) plus the
  "data is per site, not per app" note (Apple: the app has its own storage, sign in there) and "remove the old shortcut,
  install again". The quick settings menu item and Settings → Data's Install row use installApp and show whenever not
  installed. Test hook: `?demo=alice&standalone` acts as the installed app.
- Demo-tested: desktop light, 375 px dark (drawer), Emoji icons, keyboard focus + Enter, 20 extra rail buttons (stays
  pinned), standalone hook hides it, a dispatched `appinstalled` hides it, manifest + icons load. Not tested: a real
  install prompt (the test browser pane can't register the service worker either; sw.js and manifest.json unchanged).
- Report: [docs/reports/2026-11-09-installbtn.md](docs/reports/2026-11-09-installbtn.md)

### 9 Nov, work PC: invite links ask before joining (merged from `invitesafe`)

Audit item "opening an invite link joins with no question". A link (`#<secret>` or `#i.<…>`) from the address bar, a
`hashchange` (a link clicked in a message or on a page), the setup wizard and the invite cards' Join button now go
through `inviteAsk` (next to `joinDialog` in `app.js`): already a member → just open the server (a protected invite counts
as mine when its `i` is in one of my servers' `g.invites`, so no use is spent); a pending join with that invite → the
waiting dialog; else `inviteConfirm` ("Join a server?": "a (protected) server you're not in", the warning that joining
shares name, profile and public keys, Not now focused) and only Join calls `joinInvite` / `joinSecret`.
- Before joining nothing about the server can be shown: a secret link can't be read without joining, and
  `hive_invite_open` counts a use, so a protected invite is only opened after Join (Not now on a 1-use invite leaves it
  unused). The name shows in "Joining <name>" afterwards; a channel invite's toast now says "You're in X, in #channel!".
- `main()` takes the link out of the address bar first (`inviteTake`, before the reset check and the wizard) and keeps it
  in memory plus `sessionStorage["hive-invite-ask(-as-<demo>)"]` (this tab only, 1 hour) so a reload before answering
  (guest tab from the wizard, reset notice) asks again; any answer drops it. A same-link second ask while the dialog is
  open is ignored; a different link replaces the question.
- Setup wizard: step 4 with an invite says Hive will ask and has Finish (no own Join button); Finish, Skip setup, Esc and
  Sign in all end in `inviteAsk` (`finish("invite")`). A link pasted in step 4's box (or in "Join a server") still joins
  directly, that is the answer. The "That invite link is incomplete" toast and `#msg=` links are unchanged.
- MCP / claude-channel / claude-bot untouched (they join only via `hive_add_server` / `--join`).
- Tested in demo (`?demo=alice/bob/carol/dave`): secret link by hashchange and by page load, Not now, back button, reload
  after Not now (no question, no join), reload before answering (asks again), Join; protected 1-use channel invite: Not
  now (uses stayed 0/1), then Join → grant → "You're in Alice Prot, in #general!"; already-member secret link and a
  different invite of a joined protected server (opened, no dialog, uses unchanged); `#msg=` link on load; first visit
  via link (wizard open, no dialog, Skip setup → one question, Not now → nothing); guest from wizard step 1 (reload kept
  it, step 4 Finish → question with the guest name → Join → in); after a demo reset (notice → wizard → Skip → one
  question). `node mcp/test.mjs --offline` 246/246. Not tested: real Supabase, the invite card's Join by click (same
  `inviteAsk`), phones.
- **Shared origin (checked 9 Nov, read-only `gh api`, nothing changed):** Pages sites under `1vogada.github.io`: the user
  site `1vogada.github.io` (root, static blog, no JS, no `sw.js`), `apiTest` (Riot API viewer, puts API data into
  `innerHTML`: champion names/numbers, low risk), `gridburst` (game, own `sw.js` scoped to `/gridburst/`), `max68he-web`
  (built by a workflow from npm packages: a supply-chain hole there would run on this origin), `porch` (has `sw.js`,
  scoped to `/porch/`), `testzavalkata` (static site, Google Maps iframe), `purrwood` (private repo, public Pages game),
  `hive`, `hive-plugins` (only `plugin.js` files, no pages; Hive runs them sandboxed). Only 1vogada can push to them,
  plus Vanishonko (write) on `hive`. None takes user-supplied scripts, so today the exposure is "a bug or a compromised
  dependency in any of them can read Hive's localStorage". A service worker in the ROOT repo would control `/hive/` too:
  keep the user site without one. Real fix: a custom domain (or its own user/org Pages origin) for Hive.
- Report: [docs/reports/2026-11-09-invitesafe.md](docs/reports/2026-11-09-invitesafe.md)

### 9 Nov: UI polish (branch `uipolish`, not merged, not pushed)

- **Composer ⋯ More**: replaced by the message box feature drawer (branch `cbdrawer`, report
  [docs/reports/2026-11-16-cbdrawer.md](docs/reports/2026-11-16-cbdrawer.md)). The ⋯ menu, `cb-ovf` and `CB_OVF` are
  gone; app.js "composer drawer" has a ^ button with a Windows-tray-style drawer, and the layout (which buttons sit in
  the bar, which in the drawer) is `prefs.chat.cbLay`. `cbFit` now places every button in the bar or the drawer and,
  on a narrow box, spills the bar's last buttons into the drawer's top row while the text keeps `CB_TA_MIN` (240 px,
  thread 170); a button that is on (⏱ set, preview on) spills last and ^ gets a dot. Menus those buttons open start at
  ^ (`cbAnchor`). Chat box toggles and `[hidden]` still hide a button completely. Empty-box placeholder stays on one line.
- **Escape closes only the top dialog** (`wireDialogEsc`, `DLG_STACK`): Chrome's close watchers close a whole group,
  and dialogs opened without a click in between share one (repro: open Server settings, then a confirm from code →
  one Esc closed both). Now keydown Esc on an open modal is cancelled and the top one gets a synthetic `cancel`
  (its oncancel / preventDefault work as before). Skipped while a menu/picker (`.ctx`) or the image viewer is open.
- **Issue filter bar**: chips scroll in their own strip (`.iss-chips`, no scrollbar, faded edges, wheel scrolls
  sideways); View archived sits outside it, so it no longer covers "Won't fix". Scroll position and focus survive redraws.
- **Header**: a channel-name squeeze fix: on phones (≤ 420 px) and when the chat column is narrow (container query on
  the header, e.g. 1100 px with the thread panel open: name was 8 px wide) the buttons get tighter and "Invite"/topic hide.
- Demo-tested (built-in browser, port 8792, dice plugin + AI helper on): 1100/1400/375, light/dark/high contrast, both
  icon looks, thread panel, keyboard (Enter/↑ opens ⋯, arrows, Esc returns focus to ⋯), ⏱ via ⋯, skin-tone pop-up Esc.
  `node mcp/test.mjs --offline` 246/246. Not tested: Safari/Firefox, touch, a real voice recording from ⋯.
- Report: [docs/reports/2026-11-09-uipolish.md](docs/reports/2026-11-09-uipolish.md)

### 9 Nov, work PC: Bots page: what each bot may do, its commands (branch `botopts`, from main 8952566, not merged, not pushed)

Ivo: "a page for bot options for commands they can use, with a list there with toggles and what they do". README "Bots" has
the behaviour; code: app.js section "bot settings" (after "AI modes", before "profiles"), hooks marked "(bot settings)".

- **Format**: `{k:"bot-config", uid, on, abilities: {11 names}, commands: {9 names: {on, channels: [ids] | null}}, channels:
  [ids] | null, rate: 1–60, word?}` in the settings log, LOCKED + AUTH + GOV kind (authSnap carries `botCfg`, so rows are
  judged as of their row id), one per bot uid (two Claude identities are two entries). Who: Manage server, the bot below
  the actor's top role (owner: any), never a bot (`bots can't change bot settings`), never in DMs. Unknown names ignored,
  missing ones default (`BOT_ABL`, `BOT_CMD`). No event = "not set up" = nothing restricted (compatible with before).
  g.botCfg follows a rekey. Audit line `botCfgDesc`.
- **Rules** between the markers `// >>> bot settings rules` / `// <<< bot settings rules` in app.js (botCfgWhy, botCfgNorm,
  botWhy, botCmdWhy, botWordOf); mcp/hive-mcp.mjs has a byte-identical copy (re-copy it after changing them; mcp/test.mjs
  cross-checks 6 states). No new permission bit.
- **App enforcement**: `gateEvent` → `botWhy` (the state as of the row): non-message kinds dropped, messages get
  `gate.bot` → `msg.botOff` (`botMsgMark`, also the per-channel rate over loaded rows) → `botFold` in appendMessage
  ("N messages from X hidden · Show", then a "not allowed" tag), no unread/notification; `gate.ev` false without
  "everyone". Threads: same path (handleThreadRow).
- **UI**: SRV_TABS "bots" (`srvBots`, `botCard`; drafts in `BD` survive redraws; filter box; per-bot Save/Reset with
  withFeedback + sendGov; "same name as another bot" + #id; word clash warning). CSS block "bot settings" at the end of
  style.css. Composer: `botSlash` in `slashAll` (only the main box, active bots that can see the channel, commands on
  there; `tf` sends the text as typed), `botCmdMissing` / `botWords` in `slashMissing` / `slashMissingAll`
  (`miss.who`, `miss.ico` added to the slash UI). Demo handle `window.hiveBots`.
- **MCP**: `bot_config` in hive_list_channels and every hive_wait_for_messages result, `bot_off` per channel,
  `botRefuse` / `botRateRefuse` in every tool (see mcp/README "Bot settings"), other bots' disallowed rows dropped in
  gateRow, export `botRules`.
- **claude-bot.mjs** (additive; answer() changed in 3 lines): `parseCommand`, `COMMANDS` (ask, summarize, tldr,
  translate, issues, help), `cmdOn`, `abilityOn`, `botOffWhy`, `helpText`, `issuesText`, `buildTaskPrompt`,
  `commandWork` (help/issues without a Claude call), `botCfgs` per server (from list_channels, refreshed by each wait:
  `noteBotCfg` logs changes), `plan()` gets `local`/`listed`/`botOff`/`cmds`, Limiter `check(ck, uk, perMinute)`,
  `checkLines` / `botCfgLine` = the `--check` output (per server "server bot settings: …", per channel "answering (…;
  commands: …)" / "NOT answering (server bot settings: …)"). triggerOf got `word`. **Both bot processes (work PC, home PC)
  and the MCP server need a restart after this lands** (tools/HIVE-BOT-SESSION.md says so).
- **Merged with main ad49305** (DeepSeek backend, help/status/pause/resume/pardon, tokens, persona). Their `parseCommand`
  / in-bot `helpText` keep their names; mine became `parseWordCommand` / `slashHelpText`. Both forms reach one handler
  (`doCommand`): `/claude status|pause|resume|forget|pardon` = the @mention form; one help (theirs + the /<word> commands on in
  that channel), for "@Claude help" and "/claude help", switchable as "help" on the Bots page. Admin commands aren't Bots-page
  switches; the app offers them in the /<word> hints to owner/Administrators only (`BOT_ADMIN_CMDS`). Server pause (Bots page)
  wins over the bot's local per-channel /pause (status shows both). Tests: bot 213/213 (their 14, mine 15 with 7 merge checks).
- **Merged with main 6745086** (API backend, abuse guard, Jev gate, /forget). Order for an incoming message in
  claude-bot: the server's bot settings (paused / channel / command off: ignored, no strike) → the abuse guard (access,
  slur filter with strikes, per-person rate) → forget or the queue; in answer(): the command's own work (help / issues:
  no model, so no Jev call) → Jev gate → the model. Material a command sends (summarize's messages, the tldr / translate
  target) goes through the same slur filter (left out / "I won't work on that message.", no strike) and respects /forget.
  `node tools/claude-bot.test.mjs` 187/187 (their sections 11–13, ours 14 incl. 3 merge checks).
- Dropped on Ivo's word mid-task (another session builds them): API-key backend, who-may-use lists, request log, abuse
  filter/strikes. Nothing of it is in this branch.
- Tests: `node mcp/test.mjs --offline` 263/263 (17 new at the end of 2c: not set up, forged/malformed ignored, another
  bot paused, list_channels output, 7 refusals, the rate, read off, claude-bot on the MCP tools with plan/--check/help,
  paused, resumed, app.js vs MCP rules). `node tools/claude-bot.test.mjs` 136/136 (16 new in section 11, incl. the
  `--check` lines). check-sandbox ok. Plugin attack suite 298/300 here; the 2 failures ("the honest plugin's frame is
  still running" / "…actions are still there") fail the same way on an unchanged main checkout in this browser pane.
- Demo-tested (alice owner, robo + robo2 = two bots named "Robo", port 8790): the page (light, dark, 375 px, no overflow),
  details + channel pickers, Save → audit line, Robo active in #ai-chat / #improvements only: its #news post folded (Show →
  "not allowed" tag), no unread for it; its issue status ignored, reaction shown, @everyone not pinging; pause from the
  card → later post folded, earlier one kept; robo's own bot-config refused ("bots can't change bot settings"); `/ro` →
  `/robo` with its subcommands, ↓ Tab → `/robo summarize 20` sent as text; `/robo help` in #news → "Robo isn't active
  in this channel" + Bot settings button; two same-named bots both warned (name + word); filter box.
- Not tested: the real bot against the live site (by design), Emoji icon look of the page by eye, keyboard-only use of the
  page, the thread box hint ("can't answer in threads") by eye, an older Hive next to this one (it treats `bot-config` as an unknown
  setting: Manage server, changes nothing, and it shows bot posts unfolded), Safari/Firefox.
- Report: [docs/reports/2026-11-09-botopts.md](docs/reports/2026-11-09-botopts.md)

### 9 Nov, work PC: issue board (branch `issueboard`, from main 6745086, not merged, not pushed)

Ivo: a Kanban "Board" view for issue-mode channels. README "Issue mode" → "Board view". Code: the "issue board" section
of app.js (right after "issue mode", before "dice"); CSS "issue board" at the end of style.css.

- No format changed: a move sends the same signed `{k:"issue", ref, st}` through `sendEvent`; MCP untouched.
- View per channel and device: localStorage `hive-board-<server id>` = [channel ids shown as a board] (deleted when
  empty), in RESET_WIPE ("servers" prefixes). In memory: `BOARD.views`, `BOARD.pend` (optimistic moves, "<sv>|<id>" →
  status), the drag, the focused card, the board's sideways scroll per channel.
- Hooks (one line each, marked "(issue board)"): renderLog (first line `boardHold()`: no redraw while a card is in the
  air, redrawn on the drop; then `renderIssueBoard` after the forum check), renderMessage (board → scheduleRender),
  jumpToMessage (`boardJumpTo`: flash the card, a message without one switches to the List), jumpState (no "Jump to
  present" on a board), issueHead (the toggle first in the bar, as its own `.iss-view` element; sig includes the
  view). Icon `board` in ICON_SVG / ICON_EMOJI (📋).
- Cards: `fillText` on the first 3 non-empty lines (≤ 300 chars) with `msgFmt`, invite cards replaced by "invite link",
  links not draggable, emojify + `cemoMsg`; reply count (box rows with `re`), thread count (`threadOf`, loads it), top 3
  reactions. Blocked senders: "Message from someone you blocked". Newest first per column.
- Moves: `boardWhyNot` (issueMay + the reason) → refused with a toast (drag: the ghost shows the reason over a red
  dashed column, the card stays); else `BOARD.pend` + redraw, `withFeedback(null, sendEvent…)` ("Moved to X" /
  "Not moved: <why>"), pend cleared, redraw. Drag = pointer events with window listeners while armed (mouse/pen: 6 px;
  touch: hold 450 ms, more than 10 px before that is a scroll; touchmove prevented once picked up; held and let go =
  menu), pointer capture, a fixed-position ghost, auto-scroll near the log's / board's edges, Esc cancels. Card menu
  (⋯, right-click, Enter / Space / Shift+F10 / menu key): Move to (greyed with the reason as tip), Not an issue,
  Archive, Open thread, Jump to message; sets `ISS.last` so /done works after it.
- Layout: a grid of 4 columns (stretched, so the whole column takes a drop; sticky column heads); a container query on
  `.iss-board-wrap` (≤ 760 px) turns it into sideways scroll-snap columns (min(82%, 300px)), so a narrow chat (member
  list + thread open) also swipes. The issue filter shows one column (the phone's column picker).
- Demo-tested (alice owner, bob member, port 8794): toggle + reload keeps it; owner drag Open → In progress; bob's own
  issue → In progress refused with the reason, → Done (menu, keyboard) and → Won't fix (→ key), focus follows the card;
  bob dragging alice's issue refused (ghost reason, red column, snaps back); live in the other tab (move, new issue,
  status from the other side); send failure (sign rejected) rolls back with "Not moved: couldn't reach the server…";
  210 bulk messages → "covers the 200 loaded", Load older → all 217; Jump → List + flash, key removed when no board
  left; 375 px phone (swipe, peeking next column, filter = one column, touch hint), synthetic touch long-press → menu,
  quick swipe doesn't pick up, hold + drag moves; dark, high contrast, Emoji icon look. `mcp/test.mjs --offline` 246/246.
- Not tested: a real finger on a real phone (only synthetic touch pointer events; iOS Safari's long-press callout),
  a real Supabase, screen readers, the board while a thread panel is open on a phone. Read receipts (scanReads) only
  look at `.msg` rows, so the board doesn't send "read" acks (the List does).
- Merge note: `uipolish` changes the issue bar's CSS; the toggle is its own element (`.iss-view`), first in the bar.
- Report: [docs/reports/2026-11-09-issueboard.md](docs/reports/2026-11-09-issueboard.md)

### 9 Nov, work PC: send later / scheduled messages (branch `sendlater`, from main 6745086, not merged, not pushed)

Ivo: "Send later" that works without the sender being online. README "Send later (scheduled messages)", mcp/README
"Send later". Code: app.js section "send later (scheduled messages)" (just before "view-once mode"), hooks marked
"(send later)"; MCP: `laterOf` / `laterSaw` / `laterDue` next to `expField` and `loadHistory`.

- Format: `{k:"msg", ..., at}` (epoch ms, database clock, inside the signed + sealed payload). The signed `ts` stays the
  posting time, so `verifyRow`'s TS_SKEW window is untouched. Receivers take `at` only if created_at < at ≤ created_at +
  30 days + TS_SKEW (`laterOf`), else the field is ignored and the message shows at once. Senders: 1 min – 30 days (demo:
  10 s, plus "In 20 seconds (demo)" in the ⏰ menu). Older apps show it right away (documented).
- Receivers: `laterHold` (in `handleRowInner` / `handleThreadRow` after `msgExtras`, before plugins/adoptLocal/insert):
  not due → `box.later` + `box.byId` (so the sender's edit/del land), not in `box.rows` → nothing renders, counts,
  notifies, searches, pins, inboxes, acks. Due → `msg.at` = at, `msg.lat` = at, `box.last` moved (read marker), goes on as
  usual. One timer for the earliest at (`laterTrack` / `laterTick`, plus a re-check on visibilitychange); `laterLand`
  repeats the live path (unread, mention, `shouldNotify` → `alertFor`, delivered ack, `pluginMsgLive`, thread unread /
  bar). Dropped at landing if deleted (cancelled), cleared, disappeared, or its thread is gone.
- Timers: `laterBase(body)` = at or now; `outExp` (channel ttl, vo max), `rowExp` (base = max(created_at, at)), the
  composers' ⏱ and `/disappear`, `sendCheckView` all count from it. `laterCheck` refuses view-once servers, new forum/media
  posts, < min / > 30 days, and at + timer > 30 days (the DB's expires_at limit).
- Sender: ⏰ button (`laterBtn` / `tLaterBtn`, a plain `.icon-btn.later-btn` before the formatting-preview button, so the
  uipolish overflow menu can take it), `LATER.next[k]` like `DIS.next`. `/later <when> <message>` is a `keep` slash command
  with `LATER_OPTS` + `laterWhy` (`laterParse`: 10m / 3h / 20:00 / 8pm / tonight / tomorrow [9:00] / mon [9:00] /
  2026-12-24 [18:00]; local time). `sendOptimistic` hands at-messages to `laterSend` (no "sending" copy; toast with
  "Scheduled…"). "⏰ N messages scheduled here · Show" line above each composer (`laterChip` / `tLaterChip`, refreshed every
  1.5 s) → `laterList` dialog: Edit time / Send now = `laterRepost` (post again from `msg.lp`, then delete the old; a
  failed delete leaves two, never zero), Cancel = `laterCancel` (del + `realDelete` for moderators in protected servers).
- Seen heads: `seenPlaces` skips rows with `lat` (ids are out of order there; without it a reader's older head would land on
  the delivered message). The main composer's error toast regex got `send later`.
- MCP: `toMsg` sets `lat` / `at`; `buildChannel` drops others' not-due ones (`laterSaw` remembers them per process, ≤ 500)
  and flags mine `sched` → `scheduled_for`; `fetchMessage` refuses others' not-due ids; `msgExp` from at; `hive_send send_at`
  (ISO); `hive_wait_for_messages` returns remembered ones when due (`laterDue`: re-reads the channel from that row's
  created_at, so edits/cancels apply). `node mcp/test.mjs --offline` 256/256 (10 new, after the disappearing tests in 2);
  `tools/claude-bot.test.mjs` 168/168.
- Demo-tested (alice + bob, port 8795, bob's tab unfocused): `/later 25s` hidden for bob (no row, unread, title, inbox,
  notification), appeared at its second with notification + unread, placed by time after a later-posted message, still
  there after reload; cancel (never shows), Edit time (moved to +20 s, landed), Send now (shows at once), `/later 20s
  /disappear 30s` (exp = at + 30 s, gone after), thread message with preview before sending ("Schedule this message?",
  "Scheduled for …"), thread unread + notification for a participant; refusals: 5 s, 31 d, 25 d with a 7-day channel timer,
  view-once on; the ⏰ menu, the custom date/time dialog (time zone shown), the list dialog, reload keeps my list.
- Not tested: real Supabase; DMs and group DMs by eye (same code path); forum-post threads; a real older app next to it; the
  200-row history limit; a phone; hidden-tab timer delays (Chrome throttles to ~1 min; visibilitychange re-checks);
  claude-channel's no-config path (doesn't know `at`).
- Report: [docs/reports/2026-11-09-sendlater.md](docs/reports/2026-11-09-sendlater.md)

### 9 Nov, work PC: Catch up, summarize what I missed (branch `catchup`, from main 75196c7, not merged, not pushed)

Ivo: "✨ Catch up (N new)" with the user's own AI key, with the AI helper's privacy rules. README "Catch up". Code: app.js
section "catch up: summarize what I missed" (right after the AI helper, before "issue mode"), hooks marked "(catch up)".
No SQL, no new synced data except `prefs.chat.cu`.

- When: `cuPillN(k)` ≥ `CU_MIN` (15) eligible unread, `prefs.chat.cu` (new CHAT_DEF key, default true), a key + model
  (`cuHasKey`), `cuWhy(s, chId)` null (= the channel's `aiHelper === true` and `chanAi` ≠ "none"; same wording as
  `aiHelperWhy`, which only knows the open box). Channel unread = `S.marker` rows after the read marker, not mine, not
  thread rows (`cuUnread`); a channel never read on this device has no marker, so no pill (like the "new" line). Threads
  have no marker: `cuThreadOpen` (openThread, before `t.unread = 0`) keeps `CU.th = {id, n, at}`; the thread's pill is a
  bar `#tCuBar` above its log.
- Eligible (`cuOk`): not deleted, local, view-once (`vo`), disappearing (`exp`), folded bot (`botOff`), not-yet-due
  (`lat` > now; those aren't in `box.rows` anyway), blocked sender (like aiContext), and has text or files.
- Request (`cuRun` → `aiGenerate`, unchanged): system prompt `cuSystem(me)`; user content "[n] Name, HH:MM (replying to X):
  text" lines inside `<messages>`, numbered 1..n (never message ids), newest first until `CU_MAX` 200 / `CU_CHARS` 30,000
  (`CU_ONE` 1,500 per message), then reversed. `cuParse` takes any "[…]" group: numbers 1..n become refs (ranges
  "11-12", "#4", "4; 9" ok, max 8 per bullet), groups of only out-of-range numbers are dropped, anything else stays text.
  Everything goes into the DOM with textContent (mkEl text).
- Panel `#cuPanel` / `#tCuPanel` (made on first use before the `.log-wrap`): head, the "Sent to <provider>…" note (+ cut /
  not-loaded notes), the bullets with `.cu-jump` buttons (`jumpTo(id, log)`), Stop / Copy / AI settings (on an error) /
  Mark as read (not for `/catchup n`) / ✕. One summary at a time (`CU.view`); `cuSync` (renderLog, renderThread,
  closeThread) closes it and aborts the request when its channel/thread isn't open anymore. Mark as read = markRead +
  markSeen + `S.marker = null` (thread: `t.unread = 0`, `CU.th = null`).
- `/catchup [unread|n]` in SLASH (`CU_OPTS` sits next to ISS_OPTS: SLASH is built at load time, before this section's
  consts), `show` only with a key and the toggle, `pre: cuPre`, `chk: cuNWhy`. Channel menu: `cuMenuItem` (also without a
  key → `cuNoKey` toast with Settings; never in user-only channels; hidden with a key and the toggle off). `aiSave` calls
  `cuRefresh`. Chat box → "Show Catch up". Test handle `window.hiveCu`.
- Tests: `node mcp/test.mjs --offline` 273/273, `tools/claude-bot.test.mjs` 213/213, check-sandbox ok (no MCP change).
- Demo-tested (alice + bob, port 8797, mocked `fetch` only, fake key, no real API call): no pill and nothing listed without
  a key; pill "Catch up (19 new)" after adding the key; streamed bullets; the request (headers, Haiku, numbered lines,
  the disappearing message left out); `<img onerror>` in the answer stays text; refs 99/0/abc dropped, "[this]" kept;
  jump link marks the right message (flash); Copy; Mark as read (line, pill, unread gone; nothing in localStorage /
  sessionStorage, nothing posted); `/catchup` with nothing unread, `/catchup 500` / `0` / two args refused, `/catchup 10`
  ("the last 10", no Mark as read), Stop mid-stream; 401 / 429 / empty answer; channel switch closes and aborts; user-only
  channel with `aiHelper` forced on: no menu item, cuStart refused, 0 requests; helper off: refused with the reason;
  channel menu "Catch up…" from another channel opens it and starts; the thread bar (16 new), its panel, jump and Mark as
  read; the toggle hides pill and menu item; no key: menu item explains, pill gone; caps (300 short → 200, 120 × 2,000
  chars → 19 lines, 28.7k).
- Not tested: a real provider with a real key, OpenAI/OpenRouter streaming here (same `aiGenerate` path as the AI helper),
  the cut / not-loaded notes on screen (checked through `cuLines` only), phone width and the smooth scroll of a jump by eye
  (the browser pane was hidden for the later checks), DMs and groups (same code path), real Supabase.
- Report: [docs/reports/2026-11-09-catchup.md](docs/reports/2026-11-09-catchup.md)

### 9 Nov, work PC: plugin gallery (branch `plgallery`, from main 75196c7, not merged, not pushed)

Ivo: a "Browse plugins" page listing every plugin on the registry as cards, with one-click on/off. PLUGINS.md "The
plugin gallery" (cards, actions, the new registry fields and how pictures are checked); README feature list + Plugins.
Code: app.js plugins section, new parts "the gallery's pictures" (after `plFetchEntry`) and "the plugin gallery"
(after `usServerPlugins`); `plGalleryFields` next to `plRegistryParse`. CSS: "plugin gallery" block at the end of style.css.

- **Registry fields** (optional, backward compatible): `icon`, `screenshots` (pictures listed in `files`, so pinned by
  SHA-256), `author`, `homepage` (https), `changelog` ({version: text}), `tags`. `plGalleryFields` drops odd ones
  without dropping the entry. Pictures: `plAsset` (download, `plFetchBytes`, cache per file + hash) → `plAssetCheck`
  (size: icon 64 KB, screenshot 512 KB; kind by magic bytes / `<svg`, no DOCTYPE/entities; SHA-256; Blob type from the
  kind) → `<img src=blob:>` via `plIconEl` (puzzle icon until then or when refused). Never inline SVG.
- **Gallery** `plGallery({s, list})`: dialog `.pl-gallery` (full screen under 560 px), search + scope select + "No
  permissions" + "Installed" (`PLG`, kept per session), `plgCard` per entry (risk words from `PL_RISK`, what's new from
  the changelog, state pills, actions with aria-labels naming plugin and scope). Actions: `plSetOn` (review),
  `plgUpdate` → `plApplyUpdate`, `plgOpenUser` (Settings → Plugins scrolled to `[data-pl]`, flash), `splTurnOnFlow`
  (`splReview`, then `sendGov` server-plugin + `splMarkSeen` / `splSetAsked` like Save), `splTurnOffFlow` (confirm).
- Buttons: Settings → Plugins "Browse plugins" (top), Server settings → Plugins "Browse plugins" (Manage plugins only).
  Icons also on the Settings cards, the Server settings cards and the member cards.
- **hive-plugins** (local commit, **not pushed**): `dice/icon.svg`, `pip-companion/icon.svg` (48 px amber tile, dark
  2px-style strokes like Hive's `dice` / `pip` icons), manifests with `icon`, `tags`, `changelog` (no `changes`: the
  builder writes it, same text as before), `tools/build-registry.mjs` (checks + hashes pictures, `changes` from the
  changelog), `.gitattributes` (`*.png` etc. binary), README. Versions unchanged on purpose: the code and `plHash` are
  the same, so nobody gets an update; only the manifest hash and the new icon hash in `files` change.
- Tests: attack suite **330 passed, 0 failed** (30 new "gallery": bad / missing icon hash, oversized icon (download and
  matching-hash), oversized screenshot, PNG named .svg, SVG named .png, HTML named .svg, DOCTYPE/entities, other file
  kinds, Blob type, odd fields dropped (javascript:/http:/credential links, icon not in files, `..`), HTML in name /
  description / author / tags / changelog / commands shown as text with no element created, only https links, refused
  icon and screenshot not shown, the real gallery's icons, what's new, careful marker, search (/roll, tags), filters,
  Turn on for me → review → Cancel installs nothing, Turn on for this server → review → Cancel posts nothing).
  In a brand-new demo tab where no plugin has run yet, the two older "honest plugin" checks fail on the first run (the
  sandbox page isn't fetched yet when `testInstall` returns); a second run, or a tab with a plugin on, passes. Not from
  this branch. `node mcp/test.mjs --offline` 273/273, `check-sandbox.mjs` ok (runtime untouched).
- Demo-tested (port 8798, alice, two protected servers): Settings → Browse, Turn on for me → review → Install →
  Installed + Open settings / Turn off; Turn on for this server → review → on (toast, audit), Turn off → confirm → "Off in
  this server"; Open settings → Settings → Plugins on the Dice card; Update to 1.1.0 from a faked older pin; light,
  dark + Emoji icons, high contrast at 375 px from Server settings → Browse (no page overflow).
- Not tested: a real PNG icon or screenshots (none published yet; the checks are unit-tested), the real Pages site,
  Firefox/Safari, a member without Manage plugins by eye (Details button), screen readers.
- **To go live (in this order)**: push hive-plugins `main` first (the icons and the new registry; any Hive keeps working
  with it, older ones ignore the new fields), check `https://1vogada.github.io/hive-plugins/registry.json` and
  `.../dice/icon.svg` load; then merge `plgallery` and deploy Hive.
- Report: [docs/reports/2026-11-09-plgallery.md](docs/reports/2026-11-09-plgallery.md)

### 9 Nov, work PC: role picker / self-assignable roles (branch `rolepick`, from main 75196c7, not merged, not pushed)

Discord-style reaction roles + onboarding. README "Role picker", mcp/README "Role picker". No SQL.
- **Events** (governance, both in LOCKED_KINDS + GOV_KINDS; `role-self` in AUTH_KINDS):
  `{k:"role-pick", groups:[{id (RP_GID), name, one, roles:[rid]}]}` (Manage roles, whole list, ≤ 10 groups × 25 roles,
  a role in one group at most, roles that join/leave below the sender unless owner) → `g.pick`, `g.pickSince` (row of
  the first non-empty list); `{k:"role-self", add:[rid], rm:[rid]}` signed by the member → `rsApply` (pick-one: the
  group's other pick-safe roles go). Not in DMs. Audit lines in `describeMeta`.
- **Safety**: `rpSafe(g, rid)` = perms ⊆ `SELF_SAFE` (Send/React/Attach/Create invite/View channel) AND no channel
  override allowing more (Manage messages/threads). Checked on role-pick (refused) and on every role-self (a listed role
  that later gets a dangerous bit is just unpickable). `selfable`/`checkWelcome` (the older welcome list) use `rpSafe` now too.
  role-self refuses: not in roster/left, timed out (row time), banned (authorize), any role not pickable *now* (also for
  `rm`, so nobody can drop e.g. a "Muted" role), two adds in one pick-one group, empty, same role in add and rm.
- **Code**: app.js "role picker: self-assignable roles (rules)" (pure `rpSafe/rpGroups/rpWhy/rpNorm/rsWhy/rsApply`,
  ends at the marker "role picker rules end": mcp/test.mjs slices that block) and "role picker (UI)" after the welcome
  section: `rpLive` (pickable groups now), `rpChips`, `rpSend` (diff → one role-self), `openRolePicker` (server menu
  "Pick your roles…", `rpOffered`), `rpOfferStep` (composerExtras: newcomers who joined after `pickSince`, hold none,
  once per browser via `hive-rolepick-seen-<sid>` in RESET_WIPE), welcome screen uses `rpChips`/`rpSend` (and sets the
  seen key), role picker messages `{k:"msg", t, rp:{g: gid|"*"}}` (`cleanRp` in msgExtras, only if the signed sender had
  Manage roles at the row; `rpCard` replaces the text in appendMessage, buttons `rpToggle` with withFeedback key
  `rp:<msg>:<rid>`; no Edit for them), `/rolepicker [group]` (SLASH, `rpGroupWhy` red hint), `rpPostDialog`, role editor
  section `rpEditorSection` (draft `d.pk`, saved by `rpEditSave` after the role in `saveRole`), `rpSummary` under the
  role list. The welcome screen's older `welcome.roles` count as an implicit group id "welcome" while it is on (rpGroups);
  the Welcome tab now points to Roles and folds the older list. CSS "role picker" at the end of style.css.
  Demo handle `window.hiveRolePick` (`gov(ev)` sends a settings event in the open server, `state()`).
- **MCP**: same rules (exported `rpSafe/rpGroups/rpWhy/rsWhy/rsApply`, `govReplay(entries)` for tests), role names kept
  in `normRole`, `hive_read` → `role_picker` + text from the current groups. No `hive_pick_role`.
- **Tests**: `node mcp/test.mjs --offline` 286/286 (13 new: section 1d replay rules + app.js parity on every
  role-pick/role-self of a scripted log, every bit beyond SELF_SAFE unpickable; hive_read card vs a forged one from
  Mallory). claude-bot 213/213, check-sandbox ok.
- Demo-tested (alice owner, bob, carol on mobile 375 px, port 8796): role-pick with a Kick role refused; bob's join step
  (Games pick any / Pronouns pick one, swap inside the dialog), private #minecraft (VIEW_CHANNEL override for the role)
  appeared at once with the @Minecraft mention highlighted, dropping Minecraft from the server menu hid it at once,
  name colour followed; `/rolepicker zzz` red hint, `/rolepicker` card, clicks with "✓ You have Valorant now", pick-one
  swap on the card; role editor tick + group "Notifications" saved, card and summary updated live; Mods (Kick) greyed
  out with the reason; Post a role picker dialog; carol gated by a welcome screen got the groups there, no second step.
- Not tested: real Supabase; an older app next to it (it ignores both kinds: picked roles don't exist there); protected
  server key hand-out for a private channel when no manager is online (same path as member-roles); threads (the card
  works there, `/rolepicker` refuses in threads); the post dialog's actual post (same `rpPost` as the slash command).
- Report: [docs/reports/2026-11-09-rolepick.md](docs/reports/2026-11-09-rolepick.md)

### 9 Nov, work PC: pretty, themeable scrollbars (merged from `scrollbars`)

- Report: [docs/reports/2026-11-09-scrollbars.md](docs/reports/2026-11-09-scrollbars.md)

Ivo: the chat log's grey Windows scrollbar with arrow buttons looked out of place on a pink theme. README line under
Themes. No SQL, no app.js logic outside Appearance.
- **CSS** (style.css "scrollbars", at the end): `::-webkit-scrollbar*` for Chrome/Edge/Brave/Safari (thin, rounded
  thumb inset by a 3 px transparent border, no buttons, transparent track, stronger + wider on hover/drag);
  `scrollbar-width`/`scrollbar-color` only inside `@supports not selector(::-webkit-scrollbar)` (Firefox), because
  in Chromium ≥ 121 those switch the webkit pseudo-elements off (and keep Windows' arrow buttons). All inside
  `@media (forced-colors: none)`: Windows high-contrast keeps system scrollbars. `prefers-contrast: more`: the
  hover colour all the time + a track. Areas with `scrollbar-width: none` (issue chips, picker tabs) stay hidden.
- **Tokens** (theme.js VARS): `--scroll-thumb`, `--scroll-thumb-hover`, `--scroll-track`, `--scroll-size` (10/14 px),
  `--scroll-radius` (99px/2px), `--scroll-fx` (Firefox keyword). `derive(b, over, scroll)`: thumb = bg→text 30 %,
  pushed to ≥ 2:1 on bg; hover ≥ 3:1; or the theme's own `c.sb` (hover = 35 % toward text). style.css :root and
  dark blocks hold the same values for light/dark/system. High contrast preset: #bdbdbd / white, visible track,
  normal width (`PRESETS.contrast.scroll`). `checks()` lists "Scrollbar against the background" (aim 2:1).
- **Custom themes**: `c.sb` (optional colour, "" = automatic) and `scroll: {size: thin|normal, shape: round|square,
  show: always|scrolling}` (`normScroll`, `SCROLL_DEFAULT`, `scrollOf`). Editor: "Scrollbars" block (Thumb with
  "Automatic", Width, Style, Show); `usMini` draws a scrollbar in the preview (striped = only while scrolling).
  Saved in the theme, not in prefs.look: it belongs to the look and travels with the share code. Presets use the
  defaults (start a custom theme from one to change them).
- **Only while scrolling**: `html.sb-auto` (theme.js `apply`); a capture `scroll` listener in theme.js puts
  `.sb-on` on the scrolling element for 1 s; the thumb shows on `:hover`, `:focus-within`, `.sb-on`. Webkit can't
  fade a scrollbar, so it appears/disappears; Firefox fades (.25 s, off with reduced motion).
- **Share codes**: flag 8 = thumb colour (3 bytes after the box colours), flag 16 = one options byte (1 normal,
  2 square, 4 only while scrolling; 0 refused) before the name; CODE_RE up to 116 characters. Default scrollbars →
  exactly the old code (older Hive imports it); with flags 8/16 an older Hive says "isn't a Hive theme code".
- **Sync**: an older Hive's normThemes drops `c.sb` and `scroll`. `applySynced` (NEWER_PREFS idea, per theme): a
  synced theme without a `scroll` key keeps this device's `c.sb`/`scroll` for the same id (the new Hive always
  writes `scroll`).
- Tests: `node mcp/test.mjs --offline` 286/286, check-sandbox ok; a node script (not committed) on theme.js:
  old codes → new decode, default-scroll code == main's code, main refuses 8/16, every option + 60-byte name round
  trip, 20 000 random codes never throw. Demo (alice, port 8800, Chromium pane): before/after on Light, Blossom,
  Dark, Ocean (emoji picker, code block sideways bar), High contrast, Paper, Midnight, Grape, a custom pink theme
  (thumb colour, normal width, saved, reload keeps it), only-while-scrolling (hidden → shows on scroll → hides),
  phone 375 px (log + editor, no overflow), emoji icons.
- Not tested: Firefox and Safari (by reading only), Windows high-contrast mode, a real older Hive syncing,
  plugin frames' own content (sandbox.html is the plugins agent's; their host panels are styled).

### 16 Nov, work PC: plugin store, AI as a plugin (merged from `plstore`)


- Report: [docs/reports/2026-11-16-plstore.md](docs/reports/2026-11-16-plstore.md) (formats, code map, tests, push order)

Ivo: "have the built-in plugins be in the store instead" and "make the AI a plugin as well".
- **Store:** Settings → Plugins lists only installed plugins (a "Browse plugins" card on top, "No plugins yet" empty
  state); Server settings → Plugins only the ones that are on. Migration in `plReg` (`v: 2`): built-in records never turned
  on are dropped. `/roll` & co. point at Browse plugins.
- **AI helper plugin** (hive-plugins `ai-helper/` 1.0.0): ✨ (a pinned composer button), `/ai`, the Write with AI panel,
  the Catch up bar (`ui:banner`), `/catchup`, "Catch up…" in the channel menu, the summary panel. The old core AI UI
  (aiRun/aiDialog/✨ buttons, the whole "catch up" section, SLASH ai/catchup, `prefs.chat.bAi`/`cu`) is gone.
- **Core keeps** "AI provider (your own API key), for plugins": Settings → **AI keys** (`hive-ai`), `aiGenerate`,
  `aiHelperWhyAt`, and permission `ai:generate` (RPC `ai.status/generate/stop/settings`, events `ai.chunk`, `ai`;
  `plAiGenerate` enforces key, place, user plugins only, busy, 6/min + 60/h, 48k chars). New API v1 bits: `ui:banner`
  (`ui.banner.*`, `ui.addAction` where "channel"), `ui.addAction` `pin`, `ui.post`, `messages.jump`, `channel.markRead`,
  `messages.list` `unread` + limit 200, `commands.reply` `done`, error `msg` sentences; `composer.insert` windows (command,
  bar, panel click, extended while an `ai.generate` runs). Runtime changed: check-sandbox `--fix` done.
- One-time note on devices with a key (`hive-ai-moved`): "The AI helper is now a plugin: Browse plugins to turn it on".
- **Push order:** hive-plugins first (registry with `ai-helper`), check `/hive-plugins/registry.json` lists it, then Hive.

### 16 Nov, work PC: Android-style plugin permissions (merged from `plperms`)

- Report: [docs/reports/2026-11-16-plperms.md](docs/reports/2026-11-16-plperms.md)

Ivo: "turning permissions on and off for the plugins, like an Android phone with camera, contacts, GPS ... and also
have some that are mandatory". PLUGINS.md "Required and optional permissions" (model, states, Android table, Hive's
question, manager, privacy dot, server plugins, never available, older Hives); README "Plugins". Code: app.js plugins
section, new part "permissions, Android-style" (before "updates of the plugins hosted with Hive"), marked "(permissions)".

- **Model:** manifest `permissions` = required, new `optionalPermissions` + `reasons` (API 1, `plManifest`, `plHash`
  only changes when a manifest has them, registry `optionalPermissions` / `reasons` via `plRegOptional`, `plFetchEntry`
  compares them). States per optional permission: allow / open (only while its panel or PiP is open) / ask / deny
  (`PL_STATES`, `PL_PERM_UI`); `plCfg(r)` → `plPermsOf` is the one place that decides (live: `r.once`, `plOpenNow`).
  User records: `rec.granted` (still = Allowed, what old Hives read), `rec.states`, `rec.denials`; legacy required
  unticked = "off" (kept).
- **Runtime:** RPC `permissions.query` / `permissions.request` (`plQuery`, `plRequest`, `plAskPerm`: Hive-drawn question,
  `plGesture` = its entry/bar within 30 s or a click in that very frame, one at a time, 5 s / 10 per hour, 2 Denys →
  deny, Don't ask again); error `permission` (+ `perm`, `state`) for optional ones only; event `permissions`
  `{granted}` (`plPermsChanged`). Runtime (`sandbox.html`): `hive.permissions` live, `.query` / `.request`; check-sandbox
  `--fix` done (new hashes in sandbox.html, app.js, index.html).
- **UI:** review (required locked, optional with a state), Permission manager (`plPermManager`: By plugin / By permission
  / Recent use / Never available), plugin card "Permissions", member card "Permissions" + Start again, privacy dot
  (`plPrivacyDraw`, `#plPrivacyBtn` before the 🧩 header button, menu with Stop), recent use (`plUse`,
  `hive-plugin-use`, in RESET_WIPE; methods that only hold a permission have `use: false`).
- **Server plugins:** `splCfg` (admins' grant = ceiling, `req` "required for this server" in the `server-plugin` event,
  sanitized in `splApply`, MCP keeps it and lists `required`), careful ones always need the member's OK; Server
  settings → Plugins has "Required for this server" per optional permission.
- **hive-plugins** (local commits, not pushed): AI helper 1.1.0 (`messages:read:current` optional; Catch up / context ask
  for it), Dice 1.2.0 (`ui:message` optional), PiP companion 1.1.0 (`messages:send` optional), reasons, changelog,
  `build-registry.mjs` checks/copies the new fields, registry rebuilt.
- Tests: attack suite **462 passed, 0 failed** (71 new `runPerms`, probe `plugins/tests/perm.js`), `mcp/test.mjs
  --offline` 286, `claude-bot.test.mjs` 213, check-sandbox ok.
- **Push order:** Hive first (merge `plperms`, deploy), then hive-plugins. An older Hive ignores `optionalPermissions`
  and never grants them, so the other order is safe too, but tabs still on the old Hive would lose the AI helper's
  Catch up / PiP's reply box / Dice's Count words until they reload.
- Not tested: a real click inside a plugin frame starting the question (the browser pane's clicks don't reach sandboxed
  frames; tested with the entry/bar path), a real Document PiP window, Firefox/Safari, real Supabase.

### 16 Nov, work PC: Pip, Ivan's pixel companion, as a native overlay plugin (merged from `pippet`)

- Report: [docs/reports/2026-11-16-pippet.md](docs/reports/2026-11-16-pippet.md)
- Pip = `dsh-works/dsh-plugin-pip` (MIT, Ivan Iliev), ported as plugin `pip` in hive-plugins (`pip/build.mjs --from <checkout>` copies the generated blocks from his client.js). Earlier "PiP companion" (the floating mini chat) was a misreading of Ivan's request; it is now "Mini chat window" (id `pip-companion` kept).
- New user-only permissions: `ui:overlay` (Hive draws the plugin's frames itself from a capped list of drawing steps inside `#main`, under every menu/dialog; clicks only on up to 4 reported hit areas; ≤30 fps; nothing while hidden) and `activity:read` (coarse events; Hive matches the plugin's thinking words in the message box itself, no draft text reaches the sandbox). OffscreenCanvas transfer into the sandboxed frame stopped the frame after its first draw in Chromium 152, hence host-side drawing.
- Where to find it: Settings → Plugins → Browse plugins → Pip → Turn on for me → Install; it stands on the message box after every reload. Hide: its right-click menu → Hide Pip, Settings → Plugins → Pip → Show on the chat, or 🧩 in the channel header. Not shown on Home/welcome, while hidden, in a background tab, or when the message area is under 160×120 px.

### 16 Nov, work PC: bots show online when they're available (merged from `botpresence`)

- Report: [docs/reports/2026-11-16-botpresence.md](docs/reports/2026-11-16-botpresence.md)

Ivo: the member list had "OFFLINE: Claude BOT, DeepSeek BOT" while both bots were answering. Cause: presence only came
from apps joining the Realtime presence channel; the bot and the MCP server only poll over REST. README "Bots online"
has the behaviour and the status table; tools/HIVE-BOT-SESSION.md "Presence" the bot side.

- **tools/bot-presence.mjs** (new): `presenceStatus(info, {backendDown})` (the status table), `RealtimeChannel` (minimal
  Phoenix client on Node's built-in WebSocket: `<url>/realtime/v1/websocket?apikey=…&vsn=1.0.0`, `phx_join` on
  `realtime:hive:<id[0:24]>` with `config.presence.key` = a random per-run key, `access_token` = the publishable key, like
  realtime-js with no session; `presence` track/untrack; heartbeat on `phoenix` every 25 s, an unanswered one = dead
  socket; reconnect backoff 1, 2, 5, 10, 30, 60 s; `stop()` = untrack + `phx_leave` + close), `createBotPresence`
  (one channel per server, re-seals on a status change (15 s tick, plus nudges) and every 10 min).
- **mcp/hive-mcp.mjs** (additive, section "presence, for tools/claude-bot.mjs"): `sealPresence` (payload `{n, idle, st,
  cs?}` signed with `signEvent(…, "presence", …)`, sealed with the current key version, AAD `presence:<server id>`),
  `presenceFor(server, {st, cs})` → `{url, apikey, topic, epoch, iv, ct}` or `{skip}` (banned, left/kicked, no current
  key). The stdio MCP server opens no socket: Mode B sessions don't show online (on purpose, documented).
- **tools/claude-bot.mjs** (additive, every hunk marked "(bot presence)"; the other session's lines untouched except the
  `return {…}` of createBot, which got `presenceInfo, setPresenceHook, health` appended): `health` (`model` / `gate`: last
  failure `{at, why, code}`, set by wrapping `ask` / `gate` at the top of createBot, cleared by a call that works; unsafe
  refusals don't count), `loopErr` (wait failures per server, shown from the 2nd), `presenceInfo(server)`, nudges on
  /pause, /resume, Bots page changes, health changes. `cfg.presence` (`"presence": false` = off). main(): after the
  channel check, `createBotPresence` with `presenceFor` (not in `--dry-run` / `--check`), an extra SIGINT/SIGTERM
  listener that leaves, `await leave()` after the loops end.
- **app.js** (signed presence, block `// >>> presence signatures` after verifyEvent): `presenceSigOk(serverId, p, now,
  cache)` (v 2, uid = hash(pk), ECDSA over `canon(payload without sig) + "|" + server id + "|presence"`, |now − ts| ≤
  `PRES_FRESH` 40 min; `PRES_CACHE` by sig). trackMe signs (`signEvent(s, "presence", …)`, `s.trackedAt`); refreshStatus
  (30 s timer) re-tracks after `PRES_RESIGN` 10 min. onPresence: decrypts and checks all entries first, drops bad/stale
  ones, signed first; an unsigned entry is dropped for a bot (`isBotIn`) or a uid seen signed before (`s.presSigned`);
  `s.presSeq` lets the newest sync win. Member list, BOT tags and the online count needed no change (they never dropped
  bots; the bots simply weren't in presence).
- **Compatibility:** older apps show the bot's presence (they read `n/st/cs`, ignore the rest) but don't check
  signatures. Presence from older apps still shows for people (unsigned), never for bots.
- **Restart needed:** every bot process after this lands (both PCs, Claude and DeepSeek); the MCP server doesn't need it
  for this. Steps in the report.
- Tests: `node mcp/test.mjs --offline` 300 (14 new: 1e app.js vs module, presenceFor against the fake Supabase, protected
  server e2:, kicked → skip), `node tools/claude-bot.test.mjs` 252 (39 new in section 16: statuses, presenceInfo, nudges, a throwing status,
  a hand-written in-process WebSocket/Phoenix server: join format, track after join, heartbeats, reconnect after a silent
  heartbeat / dropped socket / refused join, untrack, clean leave, a SIGKILLed child process), check-sandbox ok.
  Demo (alice + bob tabs, port 8796): the bot's own payloads from `sealPresence` injected into the demo presence channel:
  Claude Online "Answering @mentions" + BOT, DeepSeek Do not disturb "Backend unavailable" + BOT, "Members · 3 online";
  Claude Idle "Paused by an admin"; payloads stopped → both back to Offline within 20 s; an unsigned and a forged
  (Mallory-signed) presence for the bot's uid ignored; unsigned presence of an "older app" person shown, an unsigned one
  claiming Bob (signed before) ignored; alice and bob see each other (signed app presence both ways).
- Not tested: the real Supabase Realtime server (by design: no test connects to the real database), Realtime's own
  timeout for a dead connection, Firefox/Safari, phones.
- Report: [docs/reports/2026-11-16-botpresence.md](docs/reports/2026-11-16-botpresence.md)

### 16 Nov, work PC: nickname permissions (merged from `nickperms`)

Ivo: admins change and clear nicknames of lower roles, a role toggle for changing your own, and drop-downs for the
same role and higher roles. README "Nicknames" has the behaviour and the clicks.

- **`P.CHANGE_NICKNAME = 1 << 20`**, `P_ALL = (1 << 21) - 1` (app.js and mcp/hive-mcp.mjs), in `P_DEFAULT` (@everyone on)
  and in `SELF_SAFE` (a role carrying it can still be self-assignable). PERM_INFO "Change nickname" sits above Manage nicknames.
- **Role fields** `nickSame` / `nickHigher` and marker `pn: 1` on `{k:"role"}`: `normRole` keeps bit 20 and both scopes from
  the old role when `pn` is missing (an older app), like `pv` for View channels; scopes are forced off without Manage
  nicknames or Administrator. The role editor sends `pn: 1` (saveRole, createRoleFlow).
- **Rule** `nickWhy(g, actor, uid, at)` (checkNick in the replay, `nickWhyMe` / `mayNick` in the UI, `nickWhy` exported from
  the MCP): own = Change nickname; others = owner always, never the owner's, else Manage nicknames + below, or same top
  position with `nickScope().same`, or above with `.higher` (from a role with Manage nicknames or Administrator).
  Administrator alone doesn't widen it. Granting: `nickScopeWhy` in checkRoles (role edit and member-roles).
- **UI**: `nickItems(s, uid)` in the three member menus (memberActions, profileModItems, memberMenu): Change… / Reset (only
  while a nickname exists, `nickReset` sends `nick: null` through withFeedback), greyed with `refusalText` when not
  allowed; others' items are left out without Manage nicknames. `nickScopeEditor` (role editor, `.perm-sub` in style.css),
  Edit profile nickname field greyed with `[data-nick-why]`. REFUSALS has the new reasons. Audit: "reset … nickname",
  role updates list nickname-right changes.
- Tests: `node mcp/test.mjs --offline` 325 (25 new in 1f: every rule, forged/unsigned/stale, old roles, app vs module on
  61 entries and nickWhy on every pair), `node tools/claude-bot.test.mjs` 252, check-sandbox ok. Demo (alice owner, bob +
  dave Mods, carol Seniors, erin no role, port 8801): menus, reasons, set/reset with toast and audit, role editor
  drop-downs (also at 375 px), granting refused, @everyone toggle, Edit profile field.
- Report: [docs/reports/2026-11-16-nickperms.md](docs/reports/2026-11-16-nickperms.md)

### 16 Nov, work PC: edit history (merged from `edithist`)

Ivo dislikes this feature on privacy grounds, so it is gated hard: a server setting, off by default.

- **Event** `{k:"server-setting", key:"edithist", value:"on"|"off"}`: Manage server, signed, audit-logged; owned servers
  only, never DMs/groups. `s.eh` (latest wins), `s.ehLog` (every change with its settings row id).
- **Rule**: only while on NOW; an edit shows what it replaced only if its row came after a change to "on" (`ehAt`).
  Edits made while off never show. Deleted messages show nothing. It changes what Hive SHOWS, not what is stored.
- **UI**: Server settings → Edit history (warning, confirm with a required tick box), "(edited)" becomes a button
  (`ehTag` / `ehOpen`), message menu "Edit history", header chip "✎ Edit history visible" (`ehHead`).
- MCP shows no earlier versions (unchanged). Not tested: a second member's view, unowned servers.
- Report: [docs/reports/2026-11-16-edithist.md](docs/reports/2026-11-16-edithist.md)

### 16 Nov, work PC: anonymous polls (merged from `pollanon`)

- **Create a poll → Anonymous poll** (off by default, not in 1:1 DMs). Card shows "🔒 Anonymous poll" and what is and
  isn't hidden (names hidden; arrival time visible; one vote per person relies on normal apps).
- **Design**: a one-off P-256 key per voter and poll, derived from the voter's identity key + server + poll id (same on
  every device of that identity, so a changed vote replaces the old one; unlinkable across polls). Vote
  `{k:"vote", ref, answers, an:1}` signed with that key, no name. `gateEvent` accepts it on its signature alone.
  Anonymous polls count only anonymous votes, normal polls only named ones.
- **Limits**: a modified app can vote many times; roles, bans and timeouts can't be checked for an anonymous vote.
  Older apps show a plain poll and list anonymous voters as "someone"; totals can differ between versions.
- **MCP** `hive_read` gains a `poll` field (counts, %; names only for normal polls). Tests 330 (6 new poll checks).
- Report: [docs/reports/2026-11-16-pollanon.md](docs/reports/2026-11-16-pollanon.md)

### 16 Nov, work PC: checklist messages (merged from `checklist`)

- **Where**: ☑ after the Poll button (⋯ → Checklist when narrow; Settings → Chat box → "Checklist button"), thread
  panel too, `/checklist [title]` with Tab completion. Search `has:checklist`.
- **Format**: the message carries `cl` (title, items, "others can add"); `{k:"check", ...}` events tick, untick, add and
  remove items, signed, replayed in row order (`onCheck`, `clState`). Ticking needs Send messages; removing: author or
  Manage messages; added items are keyed by their add event's row id. Older apps see plain text "☑️ title / ☐ item".
- **MCP** `hive_read`: `checklist: {title, others_can_add, done, total, items[...]}`, text = the list as it is now.
  Read-only. Tests: section 1g compares app.js's rules and the module's on the same events.
- Report: [docs/reports/2026-11-16-checklist.md](docs/reports/2026-11-16-checklist.md)

### 16 Nov, work PC: view-once attachments (merged from `vofile`)

- **Where**: attach a picture, video or text file → first tray tile "1 View once" (off by default, resets after each
  message; greyed with the reason in open channels and for other file types; Send later refuses it).
- **Format**: files go in `vf` instead of `f` (no existing file code sees them; older apps show only the text).
  Opening posts a signed `{k:"seen", ids, exp, o:1}`; this browser also keeps `hive-vof-opened`. Gone 30 s after the
  last member who can see the channel opened it (bots not counted), at the latest 7 days; reuses view-once mode
  (voState, voCheck, voAsk, `hive_expire_early*`) and `expires_at`. No new SQL.
- **Storage**: the encrypted file stays in the bucket (the public key can't delete; would need an Edge Function).
- **Permission gap closed**: `vf` needs Attach files (app and MCP, `anyFiles`). MCP never fetches or marks them.
- Report: [docs/reports/2026-11-16-vofile.md](docs/reports/2026-11-16-vofile.md)

### 16 Nov, work PC: inline translate (merged from `aitranslate`; hive-plugins AI helper 1.2.0)

- **Where**: needs AI helper 1.2.0 (Settings → Plugins → AI helper → Update, reload). Right-click a message (or ⋯) →
  "Translate · AI helper"; greyed with the reason where the channel's AI helper switch is off, user-only channels,
  disappearing / view-once messages. AI helper settings: Translate to, Auto-translate (off by default).
- **Host pieces** (PLUGINS.md "Translate and notes under messages"): message entries with `ai: true` (Hive decides where
  they are offered, same check as `ai:generate`; a greyed click gives the plugin nothing) and the new permission
  `ui:note` (plain-text note under a message, memory only, marked with the plugin's name; the original is never hidden).
- Demo-only fake AI provider (Settings → AI keys, `?demo` only).
- Report: [docs/reports/2026-11-16-aitranslate.md](docs/reports/2026-11-16-aitranslate.md)

### 16 Nov, work PC: voice message transcripts (merged from `voicetx`; hive-plugins Voice transcripts 1.0.0)

- **Where**: Browse plugins → "Voice transcripts" → Turn on for me. Then a Transcript button under each voice message;
  panel via channel header → 🧩. Optional "Send transcripts" (Ask every time by default) adds an editable card after
  recording.
- **Engine**: the browser's Web Speech API with `processLocally = true` only (Chrome 139+ on a computer); Hive never
  starts it without on-device mode, asks before the browser downloads a speech pack, plays clips silently into it.
  Nothing leaves the device, so the AI switch doesn't apply. Other browsers: the button explains why not.
- **Format**: a sent transcript is `voice: {d, w, tx}` (max 4,000 chars, encrypted with the message), shown folded to
  everyone. Permissions `voice:transcribe` (required), `voice:attach` (optional).
- **Decided 16 Nov**: sent transcripts show for everyone (as built).
- **Open for Ivo**: Whisper for other browsers (CSP + model
  hosting); an off-device engine gated by the AI switch.
- Report: [docs/reports/2026-11-16-voicetx.md](docs/reports/2026-11-16-voicetx.md)

### 16 Nov, work PC: Jira and Confluence bot (merged from `jirabot`)

A bot program, not a plugin: it runs 24/7 on an always-on PC and posts as its own "Jira" member (BOT tag, presence,
Server settings → Bots apply). Plugins can't do this (sandboxed, no network, only while someone has Hive open).

- **`tools/jira-bot.mjs`** (+ `jira-bot.cmd`, `jira-bot.test.mjs` 104 checks): polls every 60 s, read-only. Jira/JSM via
  `POST /rest/api/3/search/jql` (relative windows `updated >= "-15m"`, changelog/comments fetched when cut short),
  Confluence via CQL `GET /wiki/rest/api/search`. Events: created, status, comment (snippet, `"snippets": false`),
  assigned; Confluence created/updated. Bursts over 5 per channel per poll become one grouped message.
- **Config** `~/.hive-jira-bot.json` (or `--config` / `HIVE_JIRA_BOT_CONFIG`; token or `tokenFile`, never in the repo),
  state in `<config>.state.json` (no re-posts after a restart, catch-up capped at 3 h, first run starts from now).
- **Modes**: `--init`, `--check` (`--atlassian` to test login and queries), `--dry-run`, `--once`, `--since 2h`, `--join`.
  Optional read-only `/jira KEY` (`"lookup": true`). Back-off on 401/403, 429, 5xx.
- **Not tested**: a real Atlassian site and a real Hive server. Setup steps: README "Jira and Confluence bot".
- Report: [docs/reports/2026-11-16-jirabot.md](docs/reports/2026-11-16-jirabot.md)

### 16 Nov, work PC: MCP server management with approvals (merged from `mcpmanage`)

The MCP can manage a server now, but every change waits for a person unless the bot's "Apply without approval" is on.

- **15 new MCP tools** (29 in all): `hive_manage_info`, `hive_channel_create` / `_edit` / `_delete`, `hive_category`,
  `hive_channel_permissions`, `hive_role_create` / `_edit` / `_delete`, `hive_member_roles`, `hive_moderate`,
  `hive_invite_create` / `_revoke`, `hive_proposals`, `hive_proposal_withdraw`. Each posts
  `{k:"bot-proposal", acts:[<the app's own events>], why}` and returns `pending`; `hive_wait_for_messages` returns
  early with `proposals_decided`.
- **Approval**: Server settings → Bot approvals (Waiting / History, 7-day expiry, red number on the server name and
  the entry for people who can approve). Approve = the approver's app posts the real events signed by them, plus
  `{k:"bot-proposal-done", ref, ok, note?, rows?}`. Reject takes an optional note.
- **Bots page**: "Management (risky)" abilities (Manage channels, Manage roles, Moderate members, Create invites),
  all off by default, and "Apply without approval" (`direct: true` in bot-config), off by default with a warning.
  Always approval-only: protected-server kicks/bans, AI mode changes, open channels, the bot's own roles.
- **Behaviour change**: without the bypass, apps of this version ignore a bot's own settings events (`botGovWhy` in
  `authorize`, same block of code in app.js and mcp/hive-mcp.mjs). Older apps still accept them, so only a modified
  bot could use that gap until everyone updates.
- Any member with Create invite (@everyone by default) can approve an invite request.
- Tests: `node mcp/test.mjs --offline` 376 (28 new, 1h), claude-bot 252, jira-bot 104, check-sandbox ok. Restart the
  Hive MCP server after pulling to get the new tools.
- Report: [docs/reports/2026-11-16-mcpmanage.md](docs/reports/2026-11-16-mcpmanage.md)

### 16 Nov, work PC: MCP tools for every user action (merged from `mcptools`)

- **39 tools** (10 new): `hive_channel_settings` (issue mode, AI mode, notifications, disappearing timer, slowmode,
  type, AI helper, minimum role, private to roles), `hive_order`, `hive_server_settings` (edit history always waits
  for a person and carries the privacy warning), `hive_role_picker`, `hive_nickname`, `hive_pin`, `hive_poll`,
  `hive_checklist`, `hive_layout_export` / `hive_layout_apply` (dry run, idempotent by name, split into parts).
- **User-only channels**: `chanMgrPerms` (app + MCP) judges a bot's Manage channels there as if the channel weren't
  user only, for settings and overrides only; AI mode / AI helper changes stay with people; keys untouched.
- **Apply without approval** applies what the bot may do and puts the rest into ONE proposal (max 30 steps).
- **No self-raise** (`selfRaiseWhy`, app + MCP, checked by the MCP, by every app on replay and again at Approve).
- New Bots ability "Manage server settings" (off by default). Restart the Hive MCP server after pulling.
- Not done: thread tools, moderator deletes of others' messages, icon/banner/emoji.
- Report: [docs/reports/2026-11-16-mcptools.md](docs/reports/2026-11-16-mcptools.md)

### 16 Nov, work PC: demo people for test servers (merged from `demousers`)

- `tools/demo-users.mjs` (`join`, `post`, `status`, `leave`) + `tools/demo-users.json` (the conversation) +
  `tools/demo-users.test.mjs` (offline, 41). README "Demo people for a test server" has the commands.
- Five made-up people, names ending "(demo)", not bots, bio "Demo account for testing. Not a real person.";
  identities in `~/.hive-demo-users/` (never in the repo). The invite comes from `--invite` / `HIVE_DEMO_INVITE`, never saved or logged.
- Reuses the MCP module's exports but does its own join (the MCP's join always posts `bot: true`) and unwraps
  user-only channel keys itself. Reads some internal fields of the module's server state: if those are renamed,
  its test fails and shows where.
- Their identity files can read the whole server while they're members: kick them afterwards (a leave alone
  doesn't change the key).
- Used on 16 Nov in Imkershop Test: 85 messages, 19 reactions in all user-only channels.
- Report: [docs/reports/2026-11-16-demousers.md](docs/reports/2026-11-16-demousers.md)

### 16 Nov, home PC: message box feature drawer (merged from `cbdrawer`, built on the work PC)

- A ^ button in the message box (right of the text, left of 🎤 GIF 😊) opens a small drawer of the rarer buttons
  (poll, checklist, ⏱, ⏰, 👁 preview, 🧩 and plugins' pinned buttons). Drag icons between bar and drawer, or
  right-click / Shift+F10 an icon → Move…; Ctrl+Shift+arrows. Layout in `prefs.chat.cbLay` (synced, "" = default).
- Settings → Chat box → Message box → "Buttons: the bar and the drawer": tiles for both rows, Reset to default.
  Tiles are `touch-action: pan-y` (home PC fix): a swipe on them scrolls, a 350 ms hold picks one up.
- Replaces the old "⋯ More" overflow (`CB_OVF` is gone; `cbFit` now spills to the drawer's top row on narrow boxes).
- Not tested: a real finger on a phone (only synthetic touch events), screen readers.
- Report: [docs/reports/2026-11-16-cbdrawer.md](docs/reports/2026-11-16-cbdrawer.md)

### 16 Nov, home PC: grouped context menus (merged from `ctxgroups`)

- Settings → Appearance → Menus → "Group long menus" (also right-click ⚙ → Appearance…). Off by default (old
  prefs: off). On: right-click menus with 6+ entries in 2+ groups become collapsible sections (Actions,
  Notifications, Organise, Edit & settings, Copy & share, Plugins, Danger zone last and closed). Open sections are
  remembered per menu kind and synced (`prefs.menus = {grouped, open}`, `normMenus`); "Reset open sections".
- All in `openMenu` (5th argument = kind: channel, category, message, member, server, dm, friend, plugin);
  an item's group comes from its `group`, its danger flag, then `MENU_RULES` label patterns. Menus without a kind,
  short ones and ones with their own headings stay flat. Off = the same flat menus as before.
- Not tested: a real screen reader, a real phone, two signed-in devices syncing.
- Report: [docs/reports/2026-11-16-ctxgroups.md](docs/reports/2026-11-16-ctxgroups.md)

### 17 Nov, work PC: effect themes (merged from `fxthemes`)

- **Five built-in effect themes** (✨ effects badge, third row of theme cards): Neon Hive, Star Apiary, Honey Glow,
  Clover Haze (light), Electric Drone (high contrast). Own designs.
- **Theme effects: Full / Calm (no motion) / Off** in Settings → Appearance and the quick Appearance dialog
  (`prefs.fx`, in `NEWER_PREFS`). Reduced motion, Animations off and Windows high contrast switch motion/effects off.
- **Theme editor → Effects ✨**: glow (colour, strength, which text), background and accent gradients (2–5 stops,
  angle, linear/radial/conic, drift/rotate, speed), glass blur, backdrop pattern (stars, honeycomb, pollen),
  shimmer, pulsing dots, hover glow. Stored as `fx` on custom themes (`normFx`), share code flag 32 (older Hives
  refuse a code with effects; codes without effects are byte-identical). `applySynced` keeps this device's `fx`
  when an older Hive syncs a theme without it.
- Readability: backdrop veil to 4.5:1, gradient text pushed to 4.5:1, message-text glow at half strength, never on
  code/spoilers. Motion only on transform/opacity/background-position, cycles ≥ 1.5 s, paused in hidden tabs.
- Merged on top of the home PC's drawer + grouped menus: Appearance has both "Theme effects" and "Group long menus".
- Report: [docs/reports/2026-11-17-fxthemes.md](docs/reports/2026-11-17-fxthemes.md)

### 17 Nov, work PC: save buttons always visible (merged from `stickysave`)

- One helper `saveBar(save, {before, dirty, discard, root, track})` + CSS `.save-bar`: Save / Apply / Create / Post /
  Install sit in a bar that sticks to the bottom of the scroll area, with "Unsaved changes" (dot, accent line, ring on
  Save) and Discard on pages that keep a draft (replaces the role editor's and channel Permissions' old Reset).
- Used on: server settings Overview, role editor, Welcome, Bots cards, Plugins cards; channel settings Overview,
  Permissions, Access, Options, AI; user settings Profile, Status, Notifications; dialogs Edit profile, poll,
  checklist, invite, role picker, welcome preview, custom status, notifications, plugin Install/Update and server
  "Turn on for everyone" reviews. Pages that apply at once have no bar. Theme editor: done in `fxmore`.
- Known limit: on a phone the role editor's bar wraps to two lines while something is unsaved.
- Report: [docs/reports/2026-11-17-stickysave.md](docs/reports/2026-11-17-stickysave.md)

### 17 Nov, work PC: more gradients, backdrops and text effects (merged from `fxmore`)

- **Gradients** (background, accent, new message-text gradient): up to 10 colours with positions (handles, % fields,
  arrows), add between, reorder by the ⠿ grip, Reverse, Even spacing, 10 presets.
- **14 new backdrop patterns** from preview tiles (grid, synthwave horizon, dots, stripes, waves, bubbles, fireflies,
  rain, snow, circuit, contour lines, confetti, petals, bees); every pattern has colour, size, density, strength,
  still/moving; colours capped so text keeps 4.5:1.
- **Text**: gradient names/headings flow with the accent gradient; message text can have its own gradient and glow
  (not on code, spoilers, links, mentions, emoji, greentext); animations shine sweep + ✦ sparkle, spotlight, glint
  (every 4–20 s, staggered); "pop" while typing (aria-hidden copy over the box); new messages can glow once.
  Budget: flow on the newest 40 rows, shine on the newest 12 and the first 30 channels, message text on the newest 8.
- **Editor**: resizable / floating preview with keyboard alternatives, a column divider, folding sections (per
  device), sticky save bar with an unsaved hint, preview 12 px from the top when sticky; switches keep their values
  while off (saved with the theme). New themes Night Drive and Bee Meadow.
- **Formats**: `fx` keeps the 17 Nov format (≤ 5 colours, nearest old pattern), `fx2` holds the rest; share code flag
  64 only when needed, older codes byte-identical; `applySynced` keeps `fx2` when an older Hive syncs.
- Tests: `node tools/theme-codes.test.mjs` (83 533 checks). Not tested: Firefox, Safari, real phones, weak GPUs.
- Report: [docs/reports/2026-11-17-fxmore.md](docs/reports/2026-11-17-fxmore.md)

### 17 Nov, work PC: settings audit and regrouping (merged from `setaudit`)

- **User settings sidebar**: User (My Account, Profile, Status, Privacy & Safety, Devices & Data), App (Appearance,
  Accessibility (new), Messages (new), Chat box, Notifications & Sounds, Language & Time, Keybinds), Plugins & AI.
  Page descriptions and section headings everywhere.
- **Settings search** at the top of the sidebar (`US_FIND` index; Ctrl+, opens; ↓/Enter pick; scroll + 2 s highlight +
  focus), also finds the open server's and channel's settings; server and channel settings have their own search.
- **Server settings grouped**: Server, People, Moderation, Privacy (Read receipts (new page), View-once mode, Edit
  history), Bots & plugins. **Channel settings grouped**: Channel (Overview, Type & options), Who can see and post, AI.
- **Moved** (keys and setters unchanged): Theme effects / Animations → Accessibility → Motion and effects; chat font size
  and message-box text size → Accessibility → Text size; compact mode, group gap, reset → Messages → Layout;
  formatting, big emoji, video embeds, file previews, greentext → Messages; Sounds → Notifications & Sounds; Clear
  local data → Devices & Data → Danger zone. Aliases: `sounds`, `a11y`/`access`, `display`.
- Not fixed: channel slowmode still split between Overview and Type & options (two Save forms).
- Report (old → new table): [docs/reports/2026-11-17-setaudit.md](docs/reports/2026-11-17-setaudit.md)

### 17 Nov, work PC: message bubbles and text options (merged from `msgstyle`)

- **Theme editor → Messages 💬** (folding "Bubbles" and "Message text style"): bubbles on/off, mine on the right, my
  name on my bubbles, fill for mine/others (theme, colour, still gradient), opacity, glass blur, corners, padding,
  widest bubble, tail, border, stacked runs, name inside/above, time next to the name or at the end; message text
  font (system fonts), size 80–140 %, weight, line height, letter spacing, shadow/outline, italic, uppercase, colours
  for mine/others, link colour. Every text colour pushed to 4.5:1 against what's behind the bubble.
- **Personal override**: Settings → Messages → Layout "Message bubbles" (Theme default / Always / Never) + "My messages
  on the right"; Accessibility → Text size "The theme's message font and colours" (Use / Ignore); quick Appearance
  dialog has Message bubbles. `prefs.chat.bub`, `bubR`, `msTxt`; `US_FIND` entries.
- **Format**: `ms` on custom themes (always written; `applySynced` keeps it when an older Hive syncs); share code flag
  128 only when the style shows; codes up to 481 chars (import takes 500); older codes byte-identical.
- Clover Haze and Night Drive have bubbles by default. Compact + bubbles: small bubbles, name on the text line, no tail.
- Known limits: role-coloured names in bubbles skip the 4.5:1 push; a tail has no border.
- Tests: `node tools/theme-codes.test.mjs` 158 988.
- Report: [docs/reports/2026-11-17-msgstyle.md](docs/reports/2026-11-17-msgstyle.md)

### 17 Nov, work PC: effects and animations only when needed (merged from `perfaudit`)

- **Plain themes cost nothing extra**: bubble/message-text rules and row colour properties only apply under
  `html.ms` / `.mb`; the typing "pop" key listener exists only while the theme has pop and may move
  (`hive-fx` event from theme.js); one time formatter per clock format instead of one per call.
- **Effect themes pause** (`fxWatch` in theme.js): tab hidden, 15 s after the window goes to the background
  (no mouse over it), 2 min without input; any input resumes. Listeners and timer exist only while something
  has `fx-move`. Settings previews pause out of view (IntersectionObserver).
- **Cheaper animations**: background-position flows and custom-property animations move in steps (120/240),
  spotlight as 4 eased segments; names flow budget 24 rows; rows far from the newest (`.fx-away`) or away from
  the intro (`.fx-deep`) stop moving. Glass blur only on see-through bubbles with something behind them,
  newest 40 rows.
- **Listeners**: save-bar scroll listener only for scrollers holding a save bar, once a frame; `stickyWatch`
  once a frame, no double attach, disconnects; one window resize listener for the theme editor.
- Code-reading audit, no browser runs (they overloaded the PC). Not measured: real FPS on a low-end machine.
- Report: [docs/reports/2026-11-17-perfaudit.md](docs/reports/2026-11-17-perfaudit.md)

### 17 Nov, work PC: cheaper glass and backdrop for weak GPUs (merged from `glassopt`)

- **Smaller backdrop layer**: the layer box is only what can come into view (window; window + drift reach;
  a square of the window's diagonal while turning, `hypot()` with a 150vmax fallback); the gradient keeps its
  150vmax layout through `background-size`.
- **One layer instead of two** when the veil is plain: theme.js builds `--fx-bgv` (gradient pre-mixed with the
  veil), class `fx-bg1`, `body::after` not drawn. Same pixels as the contrast `samples`.
- **Stepped motion**: turn `steps(1080)`, drift 480 steps each way, pattern slide one step per pixel, pollen,
  twinkle and pulse stepped. The shine sweep stays smooth.
- **Glass only where it shows** (`fx-detail`): panel and bubble `backdrop-filter` only with a pattern behind or
  a hard gradient edge; no blur on an opaque rail.
- **Lighter effects** `fx-lite` (a switch, never decided for you; Ivo 17 Nov: no auto-detection): first-time setup
  ("Pick a look" step) and Settings → Accessibility → Motion and effects. Per device (localStorage `hive-fx-lite`
  "1"), off by default. Glass over a pattern gets a tint instead of blur, bubbles over the backdrop lose the blur.
- Checked in one browser tab (Night Drive with and without lite, Neon Hive, Clover Haze turning layer covers
  the window); not measured on a weak machine. Tests: `node tools/theme-codes.test.mjs` 175 018.
- Report: [docs/reports/2026-11-17-glassopt.md](docs/reports/2026-11-17-glassopt.md)

### 18 Nov, work PC: far fewer Supabase requests (merged from `egress`)

- **Why**: 18 Nov the Supabase project was restricted (402 `exceed_egress_quota`): egress 17.8 GB of 5 GB and log
  ingestion 12.9 GB of 1 GB in the billing cycle, with a 30 MB database. Many small repeated requests, mostly from
  always-on pollers (bot / Claude `hive_wait_for_messages` every 3 s plus settings-log refetches), a stuck join
  request polling 200 lobby rows every 15 s, full settings-log reads on every load / MCP start, catch-ups on every
  window switch.
- **MCP**: wait polls every 3 s while active, backing off to 30 s when quiet (`HIVE_MCP_POLL_MAX_MS`); settings log
  re-read at most every 15 s and only for the named server; settings logs cached in `.hive-mcp-cache/` next to the
  config (sealed rows only).
- **Pause on 402 / 429 / 503 / refused API key** (`netFetch` in app.js, the same in the MCP and bots): no requests
  for a while, one clear message ("The Hive database is over its plan's limits (egress quota). Hive stops asking it
  until …"). Expired session tokens and row-level refusals do not pause (main session fix after the merge).
- **App**: settings logs cached in IndexedDB "hive-meta" (a reset deletes it); join polling with a cursor and backoff;
  catch-ups at most once per 2 min per server unless hidden 20 s+, back online or the socket dropped; presence on
  show only after 20 s hidden; realtime reconnect backoff to 60 s.
- **Tools**: bot presence reconnect up to 5 min; `claude-channel watch` with a limit and adaptive polling;
  `demo-users` lobby reads with a cursor.
- Trade-offs: a bot can see an @mention up to 30 s late after a quiet stretch; settings changes reach bots up to 15 s
  late.
- Not tested against the real database (restricted). Checked: demo mode loads clean; the real mode shows the pause
  message. Tests: MCP offline, claude-bot 252, jira-bot 104, demo-users 41, theme-codes 175 018.
- Report: [docs/reports/2026-11-18-egress.md](docs/reports/2026-11-18-egress.md)

### 18 Nov, work PC: bots and MCP react to realtime events instead of polling (merged from `botpush`)

- **Rule (Ivo, 18 Nov)**: bots only react to changes; no timer polling of the database. Waits are promises that a
  realtime event resolves.
- **One realtime socket per process** (`mcp/realtime.mjs`, test double `mcp/fake-realtime.mjs`), topics
  `hive-rows:<server>` (INSERT on `public.messages`, `server=eq.<id>` / `<pid>`), `hive:<id24>` (presence),
  `hive-lobby:<room>`, `hive-watch:<room>` (claude-channel), `demo-join:<id>`.
- **`hive_wait_for_messages`**: parks a resolver (`feed.waiters`, `feedNext()`); settled by the INSERT handler, the
  subscription going live/down, one timer for the deadline or a known send-later due time, or the AbortSignal. One
  catch-up read per (re)connect. Idle: 0 REST requests. Settings log only re-read on a meta event (or
  `HIVE_MCP_META_FRESH_MS` for servers without a live subscription). `hive_reset_info` once per process / after a
  reconnect. Realtime 402: back off (2 s doubling to 5 min, 15 min on a limit), never fall back to polling.
- **Bots**: claude-bot, jira-bot (Hive side; Jira/Confluence still checked every `interval` s, default 60, that's
  Atlassian), claude-channel watch, demo-users all await events. claude-bot's own job queue also waits on a promise
  that `queue.push` resolves (main session, after the merge).
- Removed env vars: `HIVE_MCP_POLL_MS`, `HIVE_MCP_POLL_MAX_MS`, `HIVE_DEMO_POLL_MS`. Needs Node 22+ (built-in
  WebSocket).
- Tests: MCP offline 426, claude-bot 252, jira-bot 104, demo-users 42. Not tested live (project restricted). Live
  checks to do: messages in the `supabase_realtime` publication, publishable key accepted for postgres changes,
  INSERT payload carries the full row, `hive_post` inserts reach realtime, an idle bot shows 0 `node` requests.
- Report: [docs/reports/2026-11-18-botpush.md](docs/reports/2026-11-18-botpush.md)

### 18 Nov, home PC: channel list cards and glass card (merged from `cardfx`)

- **Theme editor → Effects ✨ → Channel list** (needs "Glow, gradients and motion" on; off by default; own themes
  only): "Channel cards that knock and shed chips on hover" (slide 8 px Right/Left, stop short of the edge, a knock
  and 4-8 chips, one burst per 0.45 s), "See-through channel list", "Floating glass card that leans toward the
  mouse" (max 2.5°/5°, flat at rest). Channel names pushed to 4.5:1. Settings search: "channel cards", "glass".
- Calm/Animations off/reduced motion: looks stay, nothing moves; Off: none; Lighter effects: no knock/chips, tint
  instead of blur; touch: no motion; under 681 px the drawer stays; high contrast: no chips, no lean.
- **Format**: `fx3` on custom themes (`applySynced` keeps it from older Hives); share code bits 8/16/32/64 of the
  third v2 byte only when on. Import limit raised to 470 chars (long gradients + message style gave a code Hive
  refused). Tests: `node tools/theme-codes.test.mjs` 291 202.
- Not tested: Firefox, Safari, real touch devices, weak PC, Windows high contrast.
- Merged on the work PC 18 Nov (pushed from the home PC as `cardfx-home`). Polished with Apple-style glass: rim
  highlight, saturate(1.35) under the blur, solid panel on prefers-reduced-transparency, strong edge and no lean on
  prefers-contrast: more.
- Report: [docs/reports/2026-11-18-cardfx.md](docs/reports/2026-11-18-cardfx.md)

### 18 Nov, work PC: theme editor and settings redesigned with the Apple design skill (merged from `redesign`)

- Design review against Apple's Human Interface Guidelines (apple-design-skill references; full review with
  citations in the report). Critical fixes: Light and Dark text contrast (Light accent #b7791f → #966216, Light red
  #c03c3c, Light green #1f7a45, Dark red #ea6a6a with dark text on red), switch state and the open settings page
  visible in Windows high contrast, field edges 3:1.
- **Theme editor**: four parts (Name, Colours, Effects ✨, Messages), rounded panels with hairlines, label left /
  control right, helpers under the label; sections start folded (remembered) and show a summary when folded;
  dependent settings stay dimmed with the reason; preview first on screens ≤ 860 px; floating preview gives the
  settings the full width. Fixed: Text animation's empty choice / "undefined s".
- **Settings everywhere**: sentence-case headings in the text colour, grouped rows, one control family (32 px
  selects/fields/colour wells, slider value readouts), switches beside their text on phones, server/channel nav like
  the user nav (fixed the squeezed server name). Menus: items ≥ 32 px; dialogs: soft shadow, 18 px title.
- Plain themes: no new blur, glow or motion. Main session after the merge: folded-row titles no longer run into
  their summary; sliders in nested option groups go under their label.
- Follow-ups: uppercase CHANNELS / category / member list headers; the Light/Dark setting itself.
- Report: [docs/reports/2026-11-18-redesign.md](docs/reports/2026-11-18-redesign.md)

### 18 Nov, work PC: Glasswing theme and more channel-list options (merged from `cardplus`)

- **Theme editor → Effects ✨ → Channel list**: each switch has a folding options group, shown while it's on.
  Cards: slide direction, distance 0–24 px, speed, knock strength 0–200 %, chips on/off + number + size, corners,
  room inside, spacing, accent tint. See-through: amount 0–100 % (also sets how clear the glass card is). Glass card:
  **tilt intensity 0–200 %** (100 % = 2.5°/5°), blur 0–40 px, opacity, accent tint, corners, margin, rim highlight.
  "Reset the channel list options". New readability row "Text in the channel list".
- **Glasswing** (`fxwing`): built-in theme using every effect, last theme card and last card in setup's "Pick a look".
  Aurora + rising bubbles backdrop; glass only on the floating channel list (~70 % fill, 24 px blur, brighter rim,
  60 % lean); accent kept for the open channel, buttons and own bubbles.
- **Format**: `fx.cl` saved as `prefs.themes[i].fx4` (only non-defaults; `applySynced` keeps it from older Hives);
  share code bit 128 of the v2 third byte + 3 flag bytes + one byte per shown value; import limit 495 (box takes
  500). Old codes byte-identical. Tests: `node tools/theme-codes.test.mjs` 394 212.
- Report: [docs/reports/2026-11-18-cardplus.md](docs/reports/2026-11-18-cardplus.md)

### 18 Nov, work PC: member list cards, see-through and glass card (merged from `cardplus`, second round)

- **Theme editor → Effects ✨ → Member list**: the channel list's three switches for the member list (cards sliding
  Left by default, see-through with amount, floating glass card with tilt intensity and the glass sliders), reset
  button, settings search "Member cards…". See-through/glass/lean only at ≥ 1001 px (the member list is a drawer
  below that). Thread pane unchanged.
- **Glasswing**: both side panels glass; only the channel list leans (member glass tilt 0, a little more opaque,
  quieter cards).
- **Look for every theme**: "Channels" / "Members · N online" sentence case in the text colour; tabs ≥ 32 px, member
  rows ≥ 42 px; offline members: only the picture fades, the name uses the muted colour (4.5:1).
- **Format**: `fx5` (older Hive drops it, `applySynced` restores); share code bit 23 of the channel-list flags + a
  switch byte + values; code limit 522, import box 540. Tests: `node tools/theme-codes.test.mjs` 492 931.
- The agent stopped before committing (drive C: full); the main session fixed an over-strict test and committed.
  Not checked in a browser (disk). Report: [docs/reports/2026-11-18-memberfx.md](docs/reports/2026-11-18-memberfx.md)

### 18 Nov, work PC: quick reactions, most used or your own picks (merged from `quickreact`)

- **Settings → Messages → Quick reactions** ("Emoji to offer", also in settings search): Hive's default (👍 ❤️ 😂 😭 🔥
  💀, the default), My most used (reactions you add, older ones count a little less each time; defaults fill gaps;
  "Forget"), My own picks (six slots: click → emoji picker, drag or Alt+←/→ to reorder, Reset; server emoji only in
  their server).
- Used by every message menu (right-click, long-press, ⋯, threads); "…" stays last; the picker's "Frequently used"
  and :emoji: suggestions put the row first. The emoji picker now opens inside the top open dialog.
- Stored: `prefs.qr = {mode, picks}` (synced, in `NEWER_PREFS`); counts per device in localStorage
  `hive-react-counts` (≤ 24 entries). No timers.
- Checked: agent in a demo tab (all modes, reorder, reload); main session: counts written on reacting. Not tested:
  real phone, screen reader, server emoji in a slot, two-device sync, Firefox/Safari.
- Report: [docs/reports/2026-11-18-quickreact.md](docs/reports/2026-11-18-quickreact.md)

### 20 Nov, work PC: six calm card themes (merged from `litecards`)

- **Settings → Appearance → Theme** (also first-time setup and the small Appearance dialog), after Blossom, each with
  a "cards" badge: Daylight (light grey/blue), Linen (warm light/honey), Graphite (dark grey/honey), Onyx (true black,
  OLED), Harbor (navy/sky blue), Moss (dark green/sage). Ids `cardday`, `cardlinen`, `cardgraph`, `cardonyx`,
  `cardharbor`, `cardmoss`.
- Solid colours like the stock themes; channel list and member list as cards (light accent tint, thin border, 8 px
  corners, 3 px gap, 3 px hover slide, no knock, no chips, so no extra listeners). No glass, pattern, glow, shimmer,
  moving background or bubbles.
- Effect levels: Full = cards + slide; Calm, Lighter effects, reduced motion = cards, nothing moves; Off = plain lists
  (Off removes every theme effect; nobody's setting changed). The cards are plain CSS, no gating workaround needed.
- Readability: all six pass the editor's contrast list; muted text a bit stronger so offline names stay ≥ 4.86:1 even
  on a hovered/open card. Picker swatches now draw two small cards in their sidebar (Glasswing's swatch too).
- Limit: card border strength is fixed by existing code, so on light themes it reads as a clear outline; softer would
  need a new fine-tuning value and a share-code change.
- Tests: `node tools/theme-codes.test.mjs` 493 106 (new block for card themes). Not tested: member list with 2+
  people by eye, Calm/Off/Lighter in a browser, phone width.
- **Round 2 (merge `2aab522`, Ivo: "lacking the sidebars as cards, and the tilt")**: both side panels float as solid
  cards (14 px corners, 10 px from the edges, opaque panel fill, no blur, no see-through) and lean toward the pointer
  (channel list like Glasswing, member list ~60 % of that). Daylight/Linen got near-white panels, Onyx a slightly
  lighter panel. Full = float + lean; Calm, reduced motion, touch, high contrast = float, no lean; Off = plain.
  **Changed for every theme:** Lighter effects now also stops the lean (Glasswing too); its description says so.
  Picker swatches show floating panels (the "cards" badge slightly covers the small member panel: cosmetic).
  Tests 493 142. Checked in a demo tab: Daylight lean, Lighter/Calm/Off, Graphite, picker. Not tested: member list
  with 2+ people, leaning the member list by hand, phone width.
- Report: [docs/reports/2026-11-20-litecards.md](docs/reports/2026-11-20-litecards.md)

### 20 Nov, work PC: message cards, optional frosted (merged from `msgcards`)

- **Own choice:** Settings → Messages → Layout → "Message cards" (Theme default / Always / Never), also in the quick
  Appearance dialog; settings search "cards", "frosted". **In a theme:** theme editor → Messages 💬 → "Message
  cards": one card per group (default, Ivo's sketch) or per message; colour, fill 30-100 %, accent on my cards,
  frosted blur, corners, padding, gap; rim, soft shadow, hover lift (per-message only).
- Full-width rounded card per group; picture, name, reply line, attachments, link previews, reactions and
  "Delivered" inside. Cards replace bubbles; own bubbles "Always" beats theme-only cards, own cards "Always" beats all.
- **No built-in theme has cards on.** The report suggests values for Glasswing (frosted) and the six card themes
  (solid).
- Readability: text/times/links ≥ 4.5:1 on every card colour incl. moving backdrops (fill thickens first); three new
  rows in the editor's readability list.
- Format: stored next to the message style like `fx5` (older Hive drops only the cards, `applySynced` restores);
  share code bit 4 of the message style's parts byte + 7-10 bytes; codes without cards unchanged; code limit 522 → 535.
- Cost: fill is free; blur CSS only, only over a pattern or own background picture, none with Lighter effects, only the
  newest 30 rows (12 while the backdrop moves); no per-message JS.
- Tests: `node tools/theme-codes.test.mjs` 606 435 (round trips, storage, readability, live-version compatibility).
  Agent: not checked in a browser (disk). Main session, demo tab: one card per group on Light (fill, 12 px corners, no blur over a plain background) and frosted on Glasswing (blur 12 px over the bubbles); Settings → Messages → Message cards options Theme default / Always / Never. Possible faint seams between rows of a frosted group or
  at the blur limit; not seen yet.
- Report: [docs/reports/2026-11-20-msgcards.md](docs/reports/2026-11-20-msgcards.md)

### 22 Nov, desktop PC: admin tools and Change username (merged from `admintools`)

- **Change username** (every user): Settings → My Account → Username → Change username (also the account menu;
  settings search "username", "rename"). New name + current password; the browser re-derives auth from the new
  name, makes a **new recovery code** (same "I saved it" step), re-seals the same vault key; one atomic RPC; other
  devices signed out; wrong passwords count like sign-in. Old name held for its owner 30 days; at most 5 renames per
  30 days. Friend-directory card moves to the new name. Reserved names (admin, hive, root, support…) for new
  accounts and renames.
- **Admin page**: Settings → My Account → Admin → Open admin page (settings search "admin"), lazy part
  `parts/admin.js`. Accounts (search, 25 per page, created / last sign-in / sessions / former names), Lock / Unlock
  (signs out, refused at sign-in, recovery and every session check), Sign out everywhere, Delete (type the username),
  admin tokens (Revoke), audit log. No polling.
- **Admin token**: made in the browser; only its SHA-256 goes into the DB, via the one SQL line the page shows (paste
  in the Supabase SQL editor). No RPC adds tokens. Kept **per tab** (sessionStorage) by default; "Remember the admin
  token on this device" (off by default) also keeps it in localStorage, which other 1vogada.github.io sites can read.
  Wrong tokens are counted (`hive_admin_guard`) but lock nothing (23 Nov: a global lockout let anyone keep the
  owner out; tokens are 256-bit, and setup-hardening-2.sql rate-limits hive_admin_* per IP).
- Demo mode has the whole thing (button "Add it to the demo database" instead of the SQL editor).
- Main session after the merge: admin.js used app.js helpers as globals but app.js is one IIFE ("mkEl is not
  defined" on open); fixed by making it a lazy part (`f83dae8`), and `tools/parts.test.mjs` now checks every free
  name a part uses. Checked by eye in a demo tab: reserved name refused, rename with new code, token, account list,
  lock/unlock, phone width.
- Tests: `node tools/admin.test.mjs` 171. Not tested: the SQL against a real database (never run), two devices.
  Small: the Unlock confirm button is red like a danger action.
- Report: [docs/reports/2026-11-22-admintools.md](docs/reports/2026-11-22-admintools.md)

### 22 Nov, desktop PC: startup speed pass and loading screen (merged from `speedload`)

- **Loading screen**: a small honeycomb whose cells fill with honey, theme colours (Hive's dark ones before a theme
  is known); fades in only after 0.2 s, out as soon as the first screen is up; "taking longer than usual" + Reload
  after 12 s; "Hive couldn't start" + Reload at once if a script fails or app.js throws. Reduced motion: still;
  high contrast: system colours. Static in index.html (no new inline script).
- **Lazy parts** (`parts/*.js`, loaded on first use with `hiveLoad(name)`; each wraps moved code in
  `hivePart(name, id, (H) => …)` and takes app.js names from `H` / `partScope`): `settings` (all of Settings except
  My Account), `plugins` (plugin pages, gallery, permission manager), `server-settings` (server + channel settings),
  `dialogs` (invite, GIFs, polls, checklists, new post, export, clone, quick Appearance), `admin`. "Loading…" after
  0.3 s on first open, Try again / Close on failure, "Hive was updated → Reload" when an older cached app meets a
  newer part (content hash in the URL). supabase-js no longer blocks first paint.
- **Measured** (as served before the first screen): app.js 1913 → 1593 KB (599 → 508 KB gzipped); all first-screen
  files 2393 → 2080 KB (717 → 629 KB gzipped); parts 346 KB, fetched when used.
- Proposals, not done: a minifier (needs an install + deploy build step; ~750-850 KB app.js); service-worker cache by
  content hash; settings-only CSS (~60-70 KB) out of style.css.
- Tests: `node tools/parts.test.mjs` (parse, ids, free names). Checked by eye in a demo tab: loading screen,
  Appearance, Plugins, settings search, server settings, invite dialog, admin page; no console errors. Not tested:
  real phone, slow network, light/custom theme loading screen, the browser plugin attack suite.
- Report: [docs/reports/2026-11-22-speedload.md](docs/reports/2026-11-22-speedload.md)

## 4. Branches

- `origin/longmsg` (one WIP commit `2b77875`): superseded. Long messages were ported onto main as bit 17
  (`ed8775e`, `2a26fa6`). **Safe to delete.**
- `origin/feedback` (`cbe9aa7…3f80e76`): its four commits were re-applied to main with new hashes (`718471d`,
  `c72125f`, `7aeb3ab`, `35bc816`, plus `d78a1b8` for later screens). **Safe to delete.**
- Work PC local branches `chatbox`, `dmbubbles`, `dms`, `purge`, `rxseen`, `seenheads` and the two
  `worktree-agent-*` branches are fully merged (safe to delete, with their scratchpad worktrees).
- Work PC, 9 Nov: local worktree branches `embedsai`, `issues`, `mcpprot`, `plugins`, `uiicons` were created at
  `c8768e0` for parallel work and had no commits when this was written. Check `git log main..<branch>`.
- 16-17 Nov work PC: every local agent branch (`aitranslate` … `glassopt`, `perfaudit`, `msgstyle`, `setaudit`,
  `fxmore`, `stickysave`, `fxthemes`, `cbdrawer`, `demousers`, `mcptools` etc.) is merged into main, never pushed
  on its own; safe to delete with its scratchpad worktree. Their reports are in `docs/reports/`.
- 18 Nov work PC: `cardplus` (Glasswing + member list) and `quickreact` are merged into main, never pushed on
  their own; safe to delete with their scratchpad worktrees (`wt-cardplus`, `wt-quickreact`).
- 22 Nov desktop PC: `admintools` and `speedload` are merged into local main (not pushed); safe to delete with
  their worktrees under `.claude/worktrees/`.
- Nothing was deleted.

## 5. Next / still open (in order)

1. ~~MCP server and `tools/claude-channel.mjs` in protected servers.~~ Built on `mcpprot` (9 Nov, above); merge,
   then on the work PC re-register the MCP server (see the "Connection closed" note) and add servers with invites.
2. ~~**Admin tools**~~ built 22 Nov (`admintools`, section 3); Ivo runs `setup-admin.sql`. Was: admin-only DB functions (delete or lock an account, sign out its sessions, list accounts) gated
   by an admin token whose hash is in the DB, plus an admin page. And a user-facing **Change username**: the username
   salts the password and recovery-code keys, so a rename must re-derive both in the browser (like a password change,
   new recovery code). A plain SQL rename locks the account out.
3. **Real-database test with a second person** (ask Ivo first; it writes to the real DB): protect → invite → join →
   kick; DMs, blocking (also mutual), receipts and seen heads, clear channel (its SQL has never run for real),
   view-once, voice messages.
4. **Automatic end-of-session handoff tool**: export the chat + subagent chats into `docs/sessions/` with secrets
   scrubbed, push all branches, update this file.
5. **Audit findings still open** (medium/low; the worst three, state 9 Nov):
   - ~~one malformed link (`%E0` in a video URL) blanks a channel~~: fixed on main in `5e5068c` (`try` around
     `decodeURIComponent` in the video embed);
   - ~~opening an invite link joins with no question~~: fixed on `invitesafe` (section 3, not merged);
   - Hive shares the `1vogada.github.io` origin (and so its localStorage: identity keys, server secrets) with every
     other Pages site of 1vogada. Still open, see the `invitesafe` section for the list checked on 9 Nov.
6. **No global size cap** on the database or the bucket: set a usage alert or spend cap in Supabase. A real fix
   needs an Edge Function with per-IP limits; a MIME allow-list would break plain-channel uploads.

7. **17 Nov, Ivo to do**: phone test of the message-box drawer; after the demo kick the demo crew from the Imkershop
   Test server and take Claude's admin role off (the demo identity files in `~/.hive-demo-users/` can read the server
   while they are members); rotate the bot API keys; try Hive on a weak laptop (effects, bubbles, Lighter effects on
   and off) since no real frame rates were measured.
8. **Perf follow-ups** (docs/reports/2026-11-17-perfaudit.md, -glassopt.md): shine sweep over a glass channel list,
   horizon pattern layer 3x the window width, text glow drop-shadow, `nth-last-child` budgets. Check the stepped
   gradients and sliding patterns (Rain, Snow, Bees, Horizon) look smooth.

9. **18 Nov, Ivo to do (new Supabase project)**: make a new account and servers in Hive, invite the bots again;
   restart the Claude sessions so the MCP drops the old project; if the code pasted in a chat on 18 Nov was a
   recovery code, make a new one. After a day with the bots on, check Supabase → Usage: log ingestion and egress
   should stay near 0 for idle bots (18 Nov baseline: egress 0.001 GB, log ingestion 0.002 GB, 141 realtime
   messages, 3 peak connections). "Log Query" (3 GB) comes from searching the Logs Explorer, not from app traffic.
10. ~~**Startup speed pass**~~ first round done 22 Nov (`speedload`, section 3); next: minifier (needs Ivo's OK to
   install), service-worker cache, settings CSS split, virtual scrolling. Was (suggested 18 Nov). Ivo asked about Rust/WebAssembly; answer: no gain for
   Hive, its time goes into DOM/CSS/GPU and network. What would help: minify and split `app.js` (1.9 MB parsed before
   start), load the theme editor, plugins and settings pages lazily, virtual scrolling for long channels. Code only,
   no perf runs on Ivo's PC.
11. **Disk on the work PC** (18 Nov): C: ran full. Measured per process (`Win32_Process.WriteTransferCount` before
   and after 20-30 s): no Hive tab made free space drop, and Hive wrote 0 bytes to its storage with the theme editor
   open. A Brave tab wrote ~160 MB per 30 s (most likely Ivo's own game "CA Reborn"); the Claude app writes ~18 MB per
   20 s on its own. Nothing to fix in Hive.
12. Member list effects and quick reactions not checked: real phone (long-press, finger drag), screen reader, server
   emoji in a quick-reaction slot, two-device sync of `prefs.qr`, Firefox/Safari, Glasswing member list by eye.
13. **22 Nov, Ivo to do**: run `setup-admin.sql`; on the admin page make a token (save it in the password manager:
   it's per tab by default), paste its SQL line, press Done. Decide about a minifier install.

**Not tested yet** (merged list from all features):
- Real Supabase for everything since 4 Nov: protected servers with two people, DMs and groups, blocking (mutual
  blocks), clear channel, view-once, seen heads and receipts (a real phone asleep), voice messages on real devices
  (iOS Safari records mp4).
- Guest tabs with DMs and clear channel; DM notification popups; touch long-press (DM bubbles, chat box).
- Clear channel in an unowned server, and an older app next to a new one.
- Receipts in threads; MCP with receipts (it sends no acks).
- Chat box: GIF picker sends, DMs/groups, real account sync.
- Seen heads: keyboard-only use, a very long log. DM bubbles: group pictures; never checked by eye (pane too small).

**Known limits and small loose ends:**
- `VO.sql`/`DIS.sql`/`CLR.sql = false` stick for the session once a function is missing.
- Unread counts don't go down when an unread message disappears; OS notifications already shown stay.
- Storage files of disappearing, cleared or deleted messages stay in the bucket (documented).
- On a phone the channel name in the header is squeezed; the ⏱ takes a little more.
- Background dim has a readability floor; own background pictures appear just after first paint; a duplicated guest
  tab copies its guest.

## 6. Security notes

- The crypto holds: without the invite secret the stored rows are opaque (HKDF-SHA-256 ids and keys, AES-GCM-256
  with random nonces, AAD = room id). See README "Security model".
- Anyone with the publishable key reads every row's metadata: timing, counts per room, exact ciphertext lengths,
  `expires_at`. Plain (Claude) channels are readable and writable by design.
- Unprotected (legacy) servers: the link is read access forever and anyone with the key can add rows (flood brake).
  New servers are always protected now.
- Presence is signed since `botpresence` (16 Nov): before it, any member with the server key could make anyone look
  online (presence was only sealed). A captured signed payload can still be replayed for up to 40 minutes; unsigned
  presence of people on older apps still shows.
- Open items: section 5, points 5 and 6.

## 7. Things Ivo asked for that are easy to forget

- **Say where to find it.** "It's live" is not done until Ivo can find it. Every report and every "live" message says
  the exact clicks from a fresh page load and every condition that hides it (lesson of 16 Nov: PiP lived behind a 🧩
  in the channel header that only appears while a plugin is running; Ivo couldn't find it). Check it after a reload,
  not only right after turning it on. A feature without a visible entry point is a bug.
- **Check it the way Ivo has it, not in a fresh profile.** Ivo's devices carry caches (plugin list, settings, old
  service worker / app version). Lesson of 16 Nov: Pip was in the live store for a fresh profile but not for Ivo,
  whose stored plugin list was from before Pip (the store only re-fetched every 6 h; fixed in d1d9f0d). After
  publishing a plugin or anything cached, check in a profile that already used the feature before.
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
