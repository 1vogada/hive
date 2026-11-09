# Hive — handoff (end of the 4 Nov 2026 evening session, home PC)

Pick-up notes for the next Claude session. **There is no chat history in this repo:** the morning
session's handoff said `docs/sessions/` held it, but it was never committed (not on any branch or
in the history). If the work PC still has an export locally, it is only there.

## Where things are

- Live site: https://1vogada.github.io/hive/ (GitHub Pages from `main`, repo root).
- `main` = `25d7f4a`, live and checked (the live app.js matches the commit; a `?demo=` load on the
  live site boots with no console errors).
- Clones: work PC `C:\Claude 2\hive`, home PC `C:\Users\GADA-PC\Desktop\hive`.
- Database (Supabase project `zwigicjqxkfpwoylkiqp`): all SQL files applied, in this order:
  `setup.sql`, `setup-storage.sql`, `setup-accounts.sql`, `setup-hardening.sql`,
  `setup-accounts-v2.sql`, `setup-servers.sql`. Nothing new to run.

## 8 Nov 2026, security audit fixes (home PC)

The audit of 8 Nov (four agents: injection, crypto, permissions, database) found 2 critical and 5 high
issues. Fixed in `app.js`:

- **Server keys only from authorized key events.** `absorbKeys` used to take keys from any key row
  before the replay checked who sent it, so a kicked member (who still has the secret) could plant
  a key of their own for the next version and read everything after the next rotation, or overwrite
  moderator/owner tokens. Now:
  - The first load's prepass only collects *candidate* keys (`s.kc`, `candAdd`, `candKeys`). These
    can open rows but are never used to seal or post.
  - The real absorb runs in `applyEntry`, after `authorize`.
  - Rotations and protect events carry `kid` = sha256("hive/srvkey|" + K), and `learnKey` refuses
    a key that doesn't match it.
  - Manage tokens are taken only from the owner or moderators, and never replace one already held.
    Owner tokens are taken only from the owner.
  - `rotateKey` clears `s.ek`/`s.wtc` for the new version.

  Rotations from older apps have no `kid`: for those, the first authorized key still wins.
- **Protect server always makes fresh tokens.** Before, it kept planted ones.
- **A kicked member can't get back in with a `profile` row.** The "kicked, not let in again" check
  now covers `profile` as well as `member`.
- **Unsigned rows no longer count** once a server has an owner, or in any DM or group. Before, they
  skipped bans, Send, announcements and slowmode, and could claim to be the owner.
- **Needs Ivo:** run `setup-flood-fix.sql` in the Supabase SQL editor. The flood brake's per-room
  count now counts per (server, room), so junk rows under other server ids can't freeze a channel.
- **Not fixed (needs a decision):** there is no global size cap on the database or the bucket.
  Set a usage alert or spend cap in Supabase. A real fix needs an Edge Function with per-IP limits.
  A MIME allow-list would break plain-channel uploads.

The medium and low findings are in the audit report and still open. The worst three:
- one malformed link (`%E0` in a video URL) blanks a channel;
- opening an invite link joins with no question;
- Hive shares the `1vogada.github.io` origin with other Pages sites.

## 6 Nov 2026, home PC (pushed, live as `f584f52`)

On top of the other PC's `4c29b2c`, demo-tested, `node mcp/test.mjs --offline` 147/147:
- **Owner token after ownership changes (protected servers):** after an automatic handover or a
  rekey, the owner wraps `o` (+ current `k`/`m`) to its own account identity's ECDH key
  (`ownerKeyToMe`), so the account's other devices can delete/transfer. After a manual transfer
  the NEW owner renews the owner token (`ownerTokenRenew`, `hive_server_set_owner`) and rotates
  the key when the ex-owner still holds this version's manage token without being a moderator
  (`ownerTakeover` in `protTick`; `g.oFrom`, `g.exOwner`). Whoever makes a token knows it, so
  only the new owner can make the old one's tokens dead. `protTransfer` keeps the new token until
  the owner event is in (retry-safe). `rekeyState` no longer copies the old ECDH key into the
  moved roster entry (no grants to a key only one device can open).
- **Long messages:** `P.LONG_MESSAGES = 1 << 17` ("Send long messages", 10,000 chars; owner and
  admins have it). Everyone in a DM or group DM gets 10,000. Rows over 12,000 chars are deflated
  before encryption (0x00 prefix; plain channels: `t: {z}`), inflate capped at 256 KB, older apps
  skip them. The receiver cuts each message to what its signed sender was allowed at that row.
  Composer counter from 90%, Show more/less, drafts 10k, forum/media posts and forwarding too
  (a cut forward says so). MCP and claude-channel read compressed rows.
- **Forwarding into DMs and group DMs**; a forward out of a DM says "a direct message" (`fw.dm`).
- **Blocked people's messages** fold into one "🚫 N blocked messages · Show" line per run in
  servers and groups, re-rendered when the block list changes (`appendMessage`, `DM.blkSig`).
- **Later on 6 Nov (second batch):** setup wizard picks any theme preset; "Remind me…" on messages
  (kept with saved messages as `rem`/`remFired`, fires only while Hive is open, toast with Jump);
  channel menu → "Export messages…" (.txt/.json, decrypted; view-once, disappearing and threads
  left out); **voice messages** (🎤 in the composer, MediaRecorder opus/webm or mp4, encrypted
  attachment with `voice: {d, w[64]}`, player with waveform/seek/speed, never autoplays);
  **custom server emoji** (Server settings → Emoji, `P.MANAGE_EMOJI = 1 << 18`, `P_ALL = (1 << 19) - 1`,
  gov events `emoji` / `emoji-delete`, token `<:name:id>`, only this server's ids render).
  **Bug fixed:** `normImg` had `/^(ed{1,6}:)?…/` instead of `e\d{1,6}:`, so every picture in a
  protected server after key version 0 was refused (server icons, profile pictures, banners) since
  4 Nov. Existing settings rows replay fine with the fix, nothing to re-upload.
- The home PC's own friends/DMs (inbox design) and the old `feedback`/`longmsg` merges were NOT
  used, since this main already had friends/DMs and feedback. They're kept locally in branch
  `backup-local-main-1105` (not pushed).

## What this session shipped (all in `main`)

- **Themes and backgrounds:** `theme.js` (new, loaded in `<head>` so the theme is set before
  first paint; exposes `window.HiveTheme`). Nine presets, custom themes built from a few base
  colours (the rest is derived to stay readable, with a contrast warning), share codes
  `hive-theme:<base64url>` (colours + name only, strictly decoded). Backgrounds: colour, gradient
  or own picture (IndexedDB `hive-walls`, never synced), behind the chat or the whole app, with
  dim/blur/opacity. Settings → Appearance. Themes and background choice sync in `hive-prefs`.
- **Setup wizard** for true first visits only (account / sign in / this device only / guest,
  name, light-dark, join or create). "Run setup again" in Settings → My Account. The look step
  has a marked spot for the full theme picker: `// wizard: theme picker goes here`.
- **Guest mode:** everything per-user lives in this tab's sessionStorage (`GUEST_PRE`, see the
  `store` helper). Signing in from a guest tab stays in the tab and never touches the device's
  own Hive. "Keep it: make an account" moves the guest (identity, servers, settings) into an
  account, and into localStorage only when the browser has no Hive of its own.
- **Invite QR codes:** `qr.js` (new, own encoder, `window.HiveQR`; verified against zxing-cpp,
  OpenCV and a reference encoder). Invite button right-click, server menu, Server settings →
  Invites. The "Create invite link" result box shows again (it was wiped by the redraw).
- **Identity handover:** identities carry `acct: <username>` once they belong to an account. A
  device's old identity becomes a previous identity (and hands its roles over via `rekeySync`)
  only if it was the device's own or the same account's. New: when the account's identity is
  already a member, an old identity that OWNS a server signs an ownership transfer instead.
- Show/hide eye on password fields; menu buttons close their menu on a second click.
- Safety nets: a cached old `index.html` without `theme.js` reloads once with `?fresh=`;
  settings saved by an older Hive no longer wipe custom themes/backgrounds.

## UI icons (branch `uiicons`, not merged, not pushed)

From #improvements: Ivo wants Hive's own icons instead of emoji in the UI ("feels vibe-coded"), and v wants UI emoji to be
changeable too. Code: the "UI icons" section of app.js (right after `emojify`), CSS at the end of style.css.

- **Icon set:** `ICON_SVG` (name → path data), hand-drawn on a 24 grid, 2px stroke, round caps/joins, `currentColor`
  (`.f` parts filled). ~85 icons: chat, thread, search, pin, bookmark, inbox, link, users, user, user-x/plus/minus, plus,
  minus, more, bell, bell-off, gear, download, upload, menu, hash, x, check, attach, smile, poll, eye, send, back, up, down,
  edit, lock, unlock, crown, shield, reply, forward, quote, timer, alarm, hourglass, slow, broom, megaphone, image, file,
  rules, archive, folder, folder-out, trash, key, logout, copy, hammer, palette, qr, list, refresh, undo, external, info,
  alert, warn, block, at, play, keyboard, tag, bot, volume, volume-off, music, mic, moon, sun, monitor, globe, age, ruler,
  star, star-fill, dot, st-online/idle/dnd/off. No icon font, no CDN.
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
- Other branches (embedsai, plugins, issues, mcpprot) added a few emoji buttons: switch them with `ico:` / `icon()`
  after merging. Pre-existing, not fixed: at 1280 px with the thread panel open, the thread composer's text box is squeezed
  to a few px by its buttons (same on main).
- Demo-tested (headless Edge, own port): header, rail, channel list, composer, hover actions, message/server/channel/status/
  settings menus, channel and server settings, thread panel, Friends home, Settings → Appearance, both looks (Emoji with
  Unicode, iOS and Twemoji), light/dark/high contrast, 390 px phone; button sizes identical in both looks; setting survives a
  reload; synced prefs without `icons` keep this device's. `node mcp/test.mjs --offline` 148/148.
  Not tested: real Supabase sync between two devices, Safari/iOS rendering, the GIF picker and voice recorder by eye.

## Hive reset (branch `reset`, not merged yet)

Ivo wants to be able to start the whole Hive over, more than once. Built as a repeatable mechanism:

- `setup-reset.sql` (NEW, not applied yet): `hive_meta` key/value table (no access for the public key) with
  `'reset' = {epoch, at, note, scope}`, and `hive_reset_info()` for anon. Run it before deploying the app.
- `reset-everything.sql`: the destructive script. Edit the note at the top, run it, then empty Storage > hive by
  hand. Every run is the next epoch (1, 2, 3...). It deletes rows only (messages, hive_users with sessions and
  data, hive_invites, hive_servers) and refuses to run without setup-reset.sql.
- App: `resetBoot()` runs first in `main()`; the wipe list is `RESET_WIPE` (add any NEW per-account or per-server
  localStorage key there). Partial resets would branch in `resetGroups(scope)`. Open tabs: `resetRecheck`
  (focus, 15 min, account "signed out", unknown protected server, empty saved server) and a `storage` event.
- MCP server / claude-channel: drop the configured servers, keep the identity, `resetEpoch` + `resetNotice` in
  `~/.hive-mcp.json`.
- Demo: `hiveReset.demoReset(note)`, `hiveReset.demoMissing()`, `hiveReset.demoUnset()`.
- Order for the real thing: merge, run `setup-reset.sql`, deploy, let the new version reach people (old cached
  versions don't know about resets), then `reset-everything.sql` + empty the bucket.

## View-once mode (branch `seenmode`, not merged, not pushed)

"Disappear after seen" as a server setting (Server settings → View-once mode). Semantics, SQL and limits are
in README ("View-once mode"); the code is the "view-once mode" section of app.js (after "disappearing messages").

- Event formats: `{k:"server-setting", key:"viewonce", value:"on"|"off", grace: 10|30|60|300, max: 86400|604800}`
  (demo also max 60) in the settings log; `{k:"seen", ids:[row ids ≤ 200], exp}` signed, in the channel's or
  thread's room, one per batch (2.5 s), expires_at = the latest expiry of the messages it names.
- A message is view-once when the mode was on as of its row (`voAt`, `s.voLog`). Gone for everyone `grace`
  after the last needed member saw it (`voNeed`: roster, not left/banned/rekeyed, joined before it, can see
  the channel, not the sender); gone for a viewer `grace` after they saw it; at the latest `max` after sending
  (the disappearing-messages `exp` path). Receipts forced to "read" (`receiptsMode`), menu locked.
- Database: run `setup-viewonce.sql` AFTER setup-servers.sql and setup-disappearing.sql (new file, only adds
  two functions). Without it the app hides seen messages on time and rows go at the fallback time; admins get
  a one-time note (`hive-vo-note`, in RESET_WIPE). Demo: `localStorage["hive-demo-novo"]="1"` acts as missing.
- MCP: reading counts as seen (hive_read/search/wait post a seen row); restart the MCP server after merging.
- Demo-tested (alice/bob/carol, own port): 1-on-1 and group (only after all needed people + grace, live and
  after reload), offline member → fallback, receipts locked, private channel counts only members with access,
  forged toggle by a non-admin ignored, SQL missing, protected server (`hive_expire_early_p`), threads, pins,
  turning it off, phone width. Test handle: `window.hiveVo`. Note for tests in the Claude browser pane: tabs
  in the background keep `document.hidden = false` but get throttled timers and no focus, so "seen" there
  was driven by overriding `document.hasFocus` per tab.
- Open questions for Ivo: hive_read keeps `readOnlyHint: true` although it now writes seen rows in view-once
  servers; `VO.sql = false` sticks for the session once the function is missing (like `DIS.sql`).

## Friends and direct messages (branch `dms`, not merged, not pushed)

Home (💬 at the top of the rail): friends page + DM list; 1-on-1 DMs, group DMs (≤ 10), blocking, privacy
settings. Design, leaks and limits: README "Friends and direct messages". Code: the "friends and direct
messages" section of app.js (before "guest mode"), plus one-line hooks marked "(friends and direct messages)".

- A DM/group is a server object with `s.dm = {kind: "dm"|"group", uid?, ch?, gate?}`, added with
  `addServer(secret, name, at, {dm})`: not in `S.order`, not in the account's server list. `S.home` is
  true while Home or a DM is open. 1-on-1 secret: HKDF(ECDH(my ek, their ek), "hive/dm/v1|uidLo|uidHi");
  channel id HKDF(secret, "hive/dm/channel/v1")[:16], injected by `dmChannel` (also at the start of
  every `rebuildMeta`). Gate: `dmRegister` (hive_server_register at version 0, manage/owner tokens from
  the secret) → `s.preProt`. Groups: createServer-like (`groupCreate`), kick + `rotateKey` to remove,
  owner's app rotates after a leave (`dmGovChanged`, random 0.4–3.4 s delay).
- Inbox: server/room = HKDF(ek, "hive/inbox/server|room/v1"); row iv = AES iv, ct = "<epk>.<ct>", the
  content a `signEvent` with `to`. Kinds: freq {n, ek, note, via, mf}, facc {n, ek}, fdrop, dm {n, ek, rek},
  gdm {n, ek, sec, gn}. Cursor `hive-inbox-cur`. Expires after 30 days.
- State: `hive-social` (account key "social", sealed with the vault, merged per field by time).
  Prefs: `dmFrom`, `frFrom`. Directory: `setup-friends.sql` (NEW, not applied), card cache `hive-dir-pub`.
- Changed existing functions: addServer, leaveServer, rebuildMeta, govChanged, afterSignIn, openProfile,
  memberMenu, contextAt, renderRail, renderSide, renderHead, renderLog, onPresence, handleRowInner,
  notify, updateTitle, openServer, quickItems, quickResults, quickSwitcher (texts), normPrefs, usPrivacy,
  demoReset, main, RESET_WIPE; index.html (Home button, #sideLabel, #homePage, #dmMenuBtn), style.css.
- Test handle (demo): `window.hiveDm`. Demo flag: `localStorage["hive-demo-nofriends"]="1"`.
- Demo-tested (own port): requests from a server and by username, decline/accept, Online/All/Pending/Blocked,
  online dots, DMs both ways live + after reload + second device (alice2 on alice's account), outsider
  posts refused (hive_post with a wrong/old token, direct insert), block hides DMs/requests, privacy
  (requests "nobody" / "servers", DMs "friends"), group create/remove (re-key)/re-add/leave (re-key)/owner
  leaves (ownership moves), disappearing timer in a DM, typing, receipts, Ctrl+K, reset wipe, phone width.
  Not tested: real Supabase, setup-servers.sql missing (ungated DMs), guest tabs, notification popups.
- To run first: `setup-friends.sql` (after the accounts files). Without it only "add by username" fails.
- **Blocking in the database** (after the merge, on `dms`): `setup-block.sql` (NEW, not applied; after setup-servers.sql)
  adds `hive_server_set_tokens` (owner token → new write/manage/owner/knock hashes, invites revoked, epoch + 1).
  Block = `dmDbBlock(peer, true)`: random tokens `peer.bt` {o, w, m, k} (synced in hive-social, kept BEFORE the call so
  a retry or another device reuses them), then `{k:"blk"}` to their inbox; unblock puts the derived tokens back and sends
  `{k:"unblk"}`. Without setup-block.sql: set_owner + rotate (knock room stays open). Without setup-servers.sql: hide only
  (the dialog and the Blocked list say so). The blocked side: `peer.bb/ub` (blocked/unblocked me), `bbE` (the DM's epoch
  then; a higher epoch on load clears it, for a missed unblk), a refused hive_post in a 1-on-1 DM marks it too (`dmRefused`,
  failed local messages dropped), banner `#dmBlockBanner` + composer disabled (`composerBlock` hook). Requests / DM starts /
  group adds from someone I block are answered with `blk` (at most every 10 min, live only). `dmRegister` treats "already
  protected" as gated; `handleRowInner` drops rows of a gated DM that didn't come through pid (`dmGateRow`).
  Demo-tested (eve/frank, eve2 on eve's account): notice once (not on reload), every attack with frank's derived tokens
  refused (hive_post write/knock, direct insert, register, set_owner, rotate, set_tokens, delete, messages_delete, invite),
  a row put in under the plain server id never shows, eve2 has the tokens and unblocks, both post again, the fallback
  without setup-block.sql (`localStorage["hive-demo-noblock"]="1"`), missed notice → learned on post / on a request,
  missed unblk → cleared by the epoch on reload, the hide-only dialog text. Not tested: real Supabase, mutual blocks.
  Changed existing functions: composerBlock, handleRowInner (one line each), demoServerRpc (new case).

## DM bubbles and emoji names (branch `dmbubbles`, not merged, not pushed)

From #improvements.

- **Unread DMs as bubbles** under the Home button, like Discord. `dmBubbles()` (called from `homeRailBtn`, so on every
  renderRail / homeSoon) keeps `#dmBubbles` in sync and reuses the elements. JS creates it after `#homeBtn`, so index.html
  is unchanged. `dmBubbleList` = `dmList()` with unread; muted ones only with a mention (`mentionsOf`). At most `DMB_MAX` = 5,
  then "+N", which opens Home. Bubbles that go shrink away (`dmBubbleOut`, CSS `dmb-in` / `dmb-out`; with reduced motion
  they go at once). Right-click / long-press: `dmBubbleMenu` via `homeContextAt`. It has Mark as read (`dmMarkRead`: read
  marker + markRead), Mute/Unmute, Close conversation / Leave group, and More… (dmMenu).
- **Emoji :name: on hover.** `emojiHover` (document pointerover, capture) sets the title on message emoji, reaction chips
  (":+1: — reacted by A, B"), picker buttons and the menu's quick reactions. `emojiCodeOf` maps an emoji to its first
  shortcode, ignoring FE0F and skin tones. The shortcode data loads on the first emoji hover. Native emoji in message text
  are now wrapped in `<span class="emo">` (`emojify(root, pack, wrap)`; only renderMessage passes wrap).
- Changed existing functions: emojify, renderMessage (reaction chip data + wrap), openMenu (quick-reaction `data-e`),
  homeRailBtn, homeContextAt.
- Demo-tested (alice/bob/carol, own port):
  - Bubbles: a bubble shows for a DM, clicking opens the DM and the bubble goes, two DMs reorder newest first. Mark as read
    stays read after a reload. Muting hides the bubble, an @mention brings it back, unmute works, blocking removes it.
    5 group DMs show "+1". Also checked: reload, phone width (72px rail, no overflow), dark colours, reduced motion.
  - Emoji names: titles for native emoji and Twemoji images, skin tones (👍🏽 → :+1:), jumbo messages, reaction chip, picker,
    quick reactions.
- Not checked by eye: the browser pane was too small for screenshots. Also not tested: group pictures (no test group had
  one) and touch long-press.
- Pre-existing, left alone: the Home badge still counts unread messages in a blocked person's DM.

## Seen heads (branch `seenheads`, not merged, not pushed)

Ivo (#improvements): "read by ivogada" on every message is noisy, wants Messenger/Instagram-style seen pictures, in
groups too. The "✓✓ Read by X" text is gone; in "read" servers (receipts "Received + read", or view-once mode) each
person's head sits once per channel/thread under the last message they've read. Code: the "seen heads" section of
app.js (after `wireReceipts`). README: "Message receipts" in Features.

- Sources per box (key = channel id or `"t:" + thread id`): read acks (`seenAck` from `onAck`; unknown ids wait in
  `SEEN.loose`), view-once `box.seenBy`, and a known reader's own later message. Positions are `[id, at, name]` per
  uid in localStorage `hive-seen-<server id>` (in RESET_WIPE, dropped on leave; ≤ 80 boxes × 60 people), my own too.
- Read acks now carry `ts` (read times, same order as `ids`); old apps ignore it. On a presence join `seenReack`
  re-sends my latest read id per box (≤ every 10 s per server), so late joiners and reloaded tabs catch up.
- Drawing: `seenPlaces` (one pass from the bottom, O(rows)) → `seenDraw` diffs the `.seen-heads` rows, slides moved
  heads (WAAPI, none with reduced motion), folds/opens rows together, replaces "✓✓ Delivered" in place (same 16px).
  `markDelivery` skips the status line once `seenCovers` says someone read it. Not drawn at the bottom message when
  it's the reader's own, nor on their own messages in 1-on-1 DMs.
- Changed existing functions: deliveryOf, markDelivery, refreshDelivery, queueAck, flushAcks, onAck, scanReads,
  renderLog, renderMessage, renderThread, renderThreadMessage, onPresence, leaveServer, RESET_WIPE, hiveTest; style.css.
- Demo-tested (alice/bob/carol, port 8774): server channel with 3 people, move + animation, "Delivered" replaced
  without a jump, reload (positions kept), late observer catch-up via re-ack, "+N" and the list (fake readers), receipts
  off/on, thread panel, 1-on-1 DM, group DM, light/dark, phone width (headless Edge screenshots). MCP unchanged
  (134 offline tests pass). Not tested: real Supabase, keyboard-only use beyond Enter on a row, a very long log.
## Receipts from the rows (branch `rxseen`, not merged, not pushed)

Bug (live screenshot): v reacted 🔥 to Ivogada Mobile's message, the sender still saw "✓ Sent" and no head. Causes:
- Delivered acks went out only for rows that arrived live. A message loaded from history (v opened Hive or the channel
  after it was sent) was never acked, so on "Received only" the sender stayed on "✓ Sent" for good.
- Acks are broadcasts: an app that was offline or asleep (a phone) when they went out never got them, and only read
  positions were sent again, only on a presence join. Delivered was never re-sent.
- deliveryOf / seenPlaces ignored the rows: a reaction (or edit, vote) was no proof of anything.
Fix (app.js, "acks" and "seen heads"): `ackLoaded`/`dlvLatest` ack the newest message per person after loadChannel /
loadThread and in `seenReack` (now in every receipts mode, also delivered acks); `askAcks` sends `{k:"want", s}` on the
ack channel after a reconnect and when a phone tab comes back while my last message waits (old apps ignore it, onAck
answers with `seenReack(s, 3000)`); `flushAcks` sends up to 5 × 200 ids. `applyFx` keeps signed reactions in
`msg.rxBy` (kept after an un-react), `fxNote` keeps each person's newest signed edit/delete/reaction/vote row per box in
`box.fxBy`. `deliveryOf`: an ack of it or any later message, a later post, a reaction on it or later, a later fx row.
`seenPlaces`: signed reactions place a head on the message, signed reply authors count as readers (own-message rule).
Receipts are per server (no per-person setting), so "Received only" still shows no heads, only "✓✓ Delivered".
Demo-tested (alice/bob, protected server, port 8776): history load → Delivered, reaction from an old-version tab →
Delivered, sender reload → Delivered/head back via presence re-ack, `want` after dropped acks, read mode reaction →
head, read ack while sender away → head after reload, 1-on-1 DM and group DM (delivered + reaction head). 140 offline tests.
Not tested: threads (same code paths), real Supabase / a real phone asleep, MCP (unchanged; it doesn't send acks).

## Chat box settings (branch `chatbox`, not merged, not pushed)

Ivo: a Chat box tab with a 4chan greentext toggle (Ivan), a per-server "preview and confirm before sending" (for high-ranking
people), and most composer things customizable. README "Chat box settings" has the behaviour; the code is the "chat box
settings" section of app.js (before "disappearing messages"), hooks marked "(chat box settings)".

- Prefs: `prefs.chat` (`CHAT_DEF` / `normChat`, keeps unknown keys). `applySynced` keeps this device's `chat`, `dmFrom`,
  `frFrom` when a synced save lacks them (`NEWER_PREFS`). `resetWipe` empties `chat.pv` (server ids). No new localStorage keys.
- Greentext: payload / edit flag `gt: true` (`gtMark`), `msg.gt`, viewer rule `gtOf`, rendering `fillLines(o.gt)` + `gtLink`.
  CSS var `--greentext` (style.css + theme.js derive). MCP: `greentext: true` in hive_read (140 offline tests pass).
- Preview: `sendCheck` → `sendCheckDialog` (renders a fake message with appendMessage into a `.pv-log`), throws `cbErr()`
  (`keep: true`, the composers' catch returns quietly). Called in submitComposer, submitThread (also edits), sendGif,
  sendThreadGif. Chips `#pvChip` / `#tPvChip` made by `wireChatbox`, updated by `cbChips` (composerExtras, updatePreview).
- Changed existing functions: normPrefs, applySynced, US_TABS, fillLines, fillText, appendMessage (fmt + jumbo), applyFx,
  handleRowInner / handleThreadRow (gt on msg and fx), sendOptimistic, submitComposer, submitThread, sendGif, sendThreadGif,
  sendTyping, updateMention, updateEmojiSug, shortcodeTyped, updateSlash, stashDraft, updatePreview, composerExtras,
  renderMsgExtras, serverMenuAt, dmMenu, messageMenu, resetWipe, both composers' keydown/submit/grow, main (wireChatbox);
  theme.js VARS + derive; style.css; mcp toMsg / applyFx / fmtMsg (+ the hive_read description).
- Demo-tested (alice/bob, port 8777): greentext from a sender with it on shows green for bob with it off; bob's quotes stay
  quotes for alice; viewer overrides; `>>id` link + (You) + jump; edit keeps/sets gt; preview on Hive A but not Hive B;
  Esc = Edit (text, reply, attachments kept), Enter = Send, Discard, "Send, and stop asking", edit preview, thread preview,
  /disappear, /shrug, /silent + reply + image + file attachment in the preview; long-message ask; server menu item; every
  toggle (buttons, font, height, spellcheck, Enter mode, mentions, slash, emoticons, drafts, formatting, jumbo); prefs
  survive reload; an older-Hive synced save keeps chat; light, dark, paper, ocean, high contrast; phone width.
- Not tested: GIF picker sends (same sendCheck call), DMs/groups (same code: they're servers), real account sync, touch.
  Console: only "Failed to register a ServiceWorker" in the Claude browser pane (sw.js untouched, an environment thing).

## Clear a channel (branch `purge`, not merged, not pushed)

Moderators clear a whole channel: channel right-click → "Clear channel…", Channel settings → Overview card, or `/clear`
(only listed for people who may). README "Clearing a channel" has the rules; the code is the "clearing a channel" section of
app.js (before "Hive resets"), plus one-line hooks marked "(clearing a channel)".

- Event: `{k:"channel-clear", id, upto}` in the settings log (GOV_KINDS). `clearWhy` in authorize: signed, not a DM, the
  channel exists, Manage messages in that channel (permsIn with the channel) or owner; in an unowned server anyone signed.
  `clearApply`: `g.clears` (channel → cut = min(upto, event row id)) and `g.clearLog` (the "#x was cleared by" lines,
  drawn by ttlNotes/appendTtlNote).
- Hiding: `handleRowInner` and `handleThreadRow` drop rows ≤ the cut, events whose `ref` is ≤ the cut, and rows of a
  thread whose start/parent was cleared. `clearPurge` (called from govChanged) removes what was already loaded: rows,
  pins, threads (closes an open one), saved messages, unread, compose; redraws inbox/search.
- Database: `setup-clear.sql` (NEW, not applied; after setup-servers.sql) adds `hive_channel_clear(server, manage/owner
  token, rooms ≤ 200, upto)`, 5000 rows per call. Only protected servers; unprotected ones hide only (no safe way).
  Missing SQL → hide only + toast, `CLR.sql = false` for the session. Demo: `localStorage["hive-demo-noclear"]="1"`.
- Changed existing functions (one line each unless noted): govDefaults, GOV_KINDS, authorize, applyGov, describeMeta,
  govChanged, handleRowInner (2), handleThreadRow, appendMessage's reply line, ttlNotes, appendTtlNote (3), ask (`danger`
  option), SLASH (+ `show` filter in updateSlash), channelMenu, chOverview, demoServerRpc. No new localStorage keys.
- MCP: a light role replay (owner / roles / member-roles, only to know who has Manage messages), `ch.clearTo`;
  hive_read / hive_search / hive_wait_for_messages / reacting to a cleared message skip cleared rows; 6 new tests (140 pass).
- Demo-tested (alice/bob/carol, own port): /clear and the menu, cancel, typed-name confirm (wrong name refused), non-admin
  (no menu/command, forged event ignored), owner and channel-override moderator, live/reload/late joiner, threads (open
  thread closes), pins, saved, search, reply line, protected server with real deletes, without the SQL, without the manage
  key, private channel with its own key, phone width. Test handle: `window.hiveClear`.
- Not tested: real Supabase (the SQL file has never run), an unowned server, guest tabs, an older app next to a new one.

## Unfinished work (pushed as branches, not merged)

| Branch | What | State |
|---|---|---|
| `feedback` | One "Saving… → ✓ Saved / red error" pattern on every save button | merged into main |
| `longmsg` | "Send long messages" permission | done: ported onto main as bit 17 (6 Nov), live |
| `disappear` | Disappearing messages (channel timer, per message, DB sweep, MCP) | done and demo-tested, not merged; needs `setup-disappearing.sql` run first, see `HANDOFF-disappear.md` |

Both branch off the morning's `main`. `app.js` changed a lot since (about 900 lines), so rebase
them onto `main` first and expect conflicts. Then test in demo (`?demo=alice` / `?demo=bob`),
merge, deploy with `node tools/deploy.mjs`.

## Next on Ivo's list

1. ~~Finish/merge `feedback` and `longmsg`.~~ Done (6 Nov).
2. **Admin tools** (Ivo wants real management/moderation power over accounts): admin-only
   database functions (delete or lock an account, sign out its sessions, list accounts) gated by
   an admin token whose hash is in the database, plus an admin page. Also a user-facing
   "Change username": the username is the salt of the password and recovery-code keys, so a
   rename must re-derive both in the browser (like a password change, new recovery code). A
   plain SQL rename locks the account out.
3. Real-database test of protected servers with a second person (protect → invite → kick).
4. MCP server support for protected servers (ECDH key in its profile event, `rpc/hive_post`
   with the write token, epoch keys + prev chain, knock/invite join flow).
5. DMs, then group DMs.
6. A tool that writes this handoff automatically (export the chat + subagent chats into
   `docs/sessions/` with secrets scrubbed, push all branches, update this file).

## Loose ends

- **Deleted server:** Ivo deleted his main test server's rows with SQL. Two rows came back at
  19:06 UTC (a device that still had the server open re-posted its profile), and its folder in
  Storage → hive is still there. Leave the server on every device first, then delete again.
  The other, small server is untouched.
- **(Fixed 6 Nov, see above.)** **Ownership handover not given to the protected-server owner token:** after an automatic
  handover on a protected server, the new owner's other devices lack `s.ks.o` (delete server /
  transfer again fail there). The rekey path has the same gap. Fix: follow the owner event with
  a non-rotating `keys` event wrapping `o` to the new identity's ECDH key.
- Devices that were signed out before the `acct` tagging still hold an untagged identity; there
  the old behaviour (moves to whoever signs in next) applies once.
- Background dim has a readability floor (high on bright pictures); own pictures appear a moment
  after first paint; a duplicated guest tab copies its guest.

## Security notes (from this session's audit)

- The crypto holds: without the invite secret the stored rows are opaque (HKDF-SHA-256 ids and
  keys, AES-GCM-256 with random nonces, no nonce reuse found, AAD = room id).
- Anyone with the public key can read every row: timing, message counts per room and exact
  plaintext lengths leak. Plain (Claude) channels are readable by design.
- Unprotected servers: the invite link is read access forever, and anyone with the public key can
  add rows (flood brake: 60 per 10 s). Protecting a server closes both for what comes after.

## Things Ivo asked for that are easy to forget

- Use agents for parallel work, he has the usage. Deploys in a visible terminal tab with the
  progress bar (`node tools/deploy.mjs`).
- Never put real secrets in notes; the Supabase **secret** key must never be used.
- Test only in demo mode (`?demo=<name>`, also works on the live site), never write test data to
  the real database without asking, never play audio/video with sound in tests.
- Local preview: `python -m http.server 8765 --bind 127.0.0.1` in the repo, then
  `http://localhost:8765/?demo=<name>`. Always keep `?demo=`: invite links Hive makes drop it.
- Home PC: git has no user set; commits use `-c user.name=1vogada -c
  user.email=112830070+1vogada@users.noreply.github.com`. `core.autocrlf=true`, so a local
  `sha1sum app.js` differs from the live file; compare `git show HEAD:app.js` instead.
- GitHub Pages' deploy step hung three times this evening (deployment status never moves,
  10-minute timeout). Retrying later or pushing again worked.
- The Hive MCP server is registered on the work PC only (`~/.claude.json` → `mcpServers.hive`).
