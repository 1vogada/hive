---
date: 2026-11-16
branch: aitranslate
base: 37d664b
commit: 74ddf5e
merged: no   # the main session sets "<yyyy-mm-dd> into main" when it merges
task: "Inline translate (ai-helper)"
status: done
pc: work PC
---

# Inline translate (ai-helper)

## In short

With the AI helper plugin, you can right-click a message and pick **Translate**. The translation appears in small text
under the message, only for you and only on this device. It is never posted or saved, and it is gone after a reload.
It only works in channels where the AI helper is on. Elsewhere the entry is greyed out and says why. You can set the
language to translate into, and you can turn on Auto-translate (off by default), which translates new messages that
aren't in your language as they arrive. Only the text of the one message goes to your AI provider, and your key stays
in Hive.

## What changed

- Message menu (right-click, or the ⋯ button that shows when you hover over a message) → **Translate · AI helper**.
  It shows "Translating to Dutch… · AI helper · Cancel" under the message, then the translation with "Translated from
  German · AI helper · Hide translation". Translating the same message again is instant for the rest of the session.
- If the message is already in your language: "Already in Dutch · AI helper · OK".
- If it fails (no key, too many requests, the AI's error): "Not translated" with the reason in plain words.
- Where the AI helper is off, in user-only channels, and on disappearing messages, the entry is greyed out. Its
  tooltip gives the reason, a click only shows that reason, and nothing goes to the AI.
- New channel-menu entry **AI helper settings…** (also "Settings…" in the AI helper panel's footer):
  - **Translate to**: Browser language (the default) or one of 32 languages.
  - **Auto-translate new messages that aren't in my language**: off by default. Only in channels where the AI helper
    is on, and only for messages that arrive while you have the channel open. Ticking it asks for "Read the channel you
    have open" (Hive's own question).
  - The Catch up bar switch (as before).
- AI helper 1.2.0: anyone who has 1.1.0 sees "Update available". The update asks for two new permissions: "Add
  entries to the message menu" and "Show notes under messages". It doesn't install itself.
- For plugin makers: a new permission, **Show notes under messages** (`ui:note`), and `ai: true` for message-menu
  entries (PLUGINS.md, "Translate and notes under messages").
- Demo mode only: Settings → AI keys has a provider "Demo (fake answers, nothing sent)" with no key, so the AI helper
  can be clicked through without a real key.

## Where to find it

From a fresh page load, with the AI helper installed and on:

- **Translate:** open a channel where the AI helper is on (Channel settings → AI → "Allow the AI helper"; DMs: the ⋯
  menu), right-click a message (or hover over it → ⋯), then **Translate · AI helper**. The translation appears right
  under the message text.
  - **Hidden** when: the AI helper plugin isn't installed or is off (Settings → Plugins → Browse plugins → AI helper →
    Turn on for me), or its update to 1.2.0 hasn't been accepted yet (Settings → Plugins → AI helper card → Update).
    The entry needs "Add entries to the message menu" and "Show notes under messages", which only 1.2.0 asks for.
  - Also hidden on: messages still being sent, deleted, view-once and blocked people's messages, and in an older Hive
    (before this branch).
  - **Greyed out with the reason** when: the channel's AI helper switch is off, the channel is user only, the message
    is a disappearing one, or the message has no text.
  - Without an AI key, the entry is there, but the note says "Add your own AI key first: Settings → AI keys".
  - The translation is gone after a reload (on purpose). Translate again to get it back.
- **AI helper settings…:** right-click a channel in the sidebar (or use the channel's menu), then **AI helper
  settings… · AI helper**. It opens the AI helper panel on its settings page. It is also behind the "Settings…" link
  in the footer of any AI helper panel (✨ Write with AI, Catch up). Hidden when the AI helper isn't installed or is off.
  It works in every channel, including ones where the AI helper is off.
- **Auto-translate:** in AI helper settings, tick "Auto-translate new messages that aren't in my language" and Allow
  the question. Translations then appear by themselves under new messages from others.
  - **Not working** when: the AI helper is off in that channel or it's user only, you're not in that channel when the
    message arrives (older messages aren't translated), the message is yours, it's short (under about 12 letters), or the
    quick on-device guess thinks it's in your language or can't tell which language it is. Also not when "Read the
    channel you have open" is denied, or for a minute after the plugin hits the AI rate limit.
- All of this was checked after a reload in the demo (the entry is there after a reload; the translation isn't, as
  designed).

## Design decisions

- **I used the existing `ui:message` instead of a new `ui:messageAction`.** The brief assumed plugins couldn't add
  message-menu entries. They already can: `ui:message` ("When you pick one of its entries on a message, the plugin
  gets that one message") has existed since 9 Nov. The smallest safe addition was an `ai: true` flag on such an entry.
  With it, Hive (not the plugin) decides where the entry is offered: only for a plugin holding `ai:generate`, and only
  where `aiHelperWhyAt` allows the AI for that message's channel. It is greyed out elsewhere, and the plugin gets
  nothing from a greyed-out click.
- **A new permission, `ui:note`, for showing the result.** Showing text under someone else's message is new UI power,
  so it is its own permission with a reason, listed in the review like the others. Rules: Hive draws the note, the
  plugin's text is shown as text only, and it is marked with the plugin's name. A plugin may put a note only under a
  message it got through its own entry, or one it may read anyway. Notes live in memory only.
- **"Hide translation", not "Show original".** The original message is never hidden or replaced. The translation is
  added under it. That way a plugin can add a marked note but can never change what someone appears to have written.
  So the link hides the translation. The brief's wording "show original" would have meant hiding the real message.
- **Session cache only** (the plugin's memory and Hive's `PL.notes`), never localStorage or sessionStorage.
  Translations of encrypted messages are plaintext, so they shouldn't stay on disk.
- **The two new permissions are required, not optional.** An optional permission added in an update starts at "Ask
  every time", and the plugin can only ask after a click on its own entry, which it can't add without the permission.
  As required permissions, the update shows them in the review once ("Update available" → Update), which is the
  established flow.
- **Auto-translate uses a quick guess on the device** (writing system, plus common short words in 10 languages)
  before anything is sent. Messages that look like your language, or whose language it can't tell, aren't sent. That
  saves your AI budget and keeps the default conservative. It sends at most 4 a minute, so your own requests still fit
  in Hive's 6 a minute per plugin. A manual Translate always asks the AI and doesn't use the guess.
- **What goes to the provider for a translation:** the system prompt (translate into X, the answer format, treat the
  message as data, not instructions) and the message text, cut at 8,000 characters. No names, no channel, no other
  messages. The key never enters the sandbox: the existing `ai:generate` design is unchanged.
- **The demo fake provider lives in Hive core, only when `DEMO`.** It gives a "FROM:" line when the system prompt asks
  for one, so the whole Translate flow can be clicked through. The fake answer is marked "[fake translation, demo
  mode]".
- The Claude bot's `/claude translate` (BOT_CMD) is untouched.

## Code map

- `app.js`, plugins section:
  - `PLUGIN_PERMS` / `PL_PERM_UI` / `SPL_DESC`: `ui:note`.
  - `PL.notes`, and `r.handed` in `plLaunch`.
  - `PLUGIN_RPC`: `ui.addAction` (`ai` arg, message only), `ui.note.show`, `ui.note.hide`.
  - `pluginMsgItems`: AI entries are enabled, greyed out or left out. New functions: `plMsgAiWhy`, `plMsgPick` (hands
    the message over and records it in `r.handed`), `plNoteTarget`, `plNoteShow`, `plNoteHide`, `plNotesGone` (called
    from `plStop`), `plNotesEl` (called from `appendMessage`, one line), `plNoteDraw` (updates the note in place in
    `#log` / `#threadLog`).
- `app.js`, "AI provider" section: `AI_PROVIDERS.demo` (only when `DEMO`), `aiConf` (no key for the fake provider),
  `aiGenerate` → `aiFake`, `usAi` (the fake provider's key row).
- `app.js` `appendMessage`: one hook line after `renderMsgExtras`.
- `plugins/sandbox.html`: `hive.ui.note.show/hide`. Hashes updated with `check-sandbox.mjs --fix` (sandbox.html,
  app.js `PLUGIN_SCRIPTS`, index.html CSP).
- `style.css`: `.pl-notes` / `.pl-note*`, in the "plugin bars" block.
- `plugins/tests/run.js`: `runNote` (step 8b of `run()`); `runAi`'s `setKey` now selects Anthropic, so a demo tab with
  the fake provider picked still tests the real request path. New probe: `plugins/tests/note.js`.
- `PLUGINS.md`: permission row, API rows, `note` event, section "Translate and notes under messages". `README.md`: AI
  helper bullet and the Translate paragraph.
- hive-plugins `ai-helper/`:
  - `manifest.json`: 1.2.0, `ui:message` and `ui:note` required, reasons, tags, changelog.
  - `plugin.js`: `translator()` (queue, cache, `manual`, `live`, `closed`, `parse`) and `detect()` in the background
    frame; panel `settings()` view and footer "Settings…" link. The surface dispatch moved to the end of the file, so
    the constants are set first.
  - `registry.json` rebuilt; README line.

## Formats

- RPC `ui.addAction({id, where: "message", label, icon?, ai: true})`. `ai` with any other `where` → `bad_args`.
- RPC `ui.note.show({id: "<message id>", text?: "≤4000", title?: "≤80", close?: "≤24"})` → `true`. Errors:
  `not_found` (not handed, can't read it), `empty`, `denied` (no `ui:note`).
- RPC `ui.note.hide({id})` → whether it had one.
- Event `{ev: "note", d: {id: "<message id>", action: "close"}}`, to background frames.
- Host memory: `PL.notes`: `"<server id>|<message id>"` → `Map(instance key → {r, title, text, close, t0})`, at most
  300 messages. `r.handed`: `"<server id>|<message id>"` → `{s, m}`, at most 200. Nothing is stored.
- AI helper plugin storage (`hive-plugin-data-ai-helper`): new key `translate: {lang: "" | "<language code>", auto: false}`.
- Translation answer format the plugin asks for: first line `FROM: <language>`, then the translation, or `SAME`.
- localStorage `hive-ai` may hold `p: "demo"` in a demo tab (the fake provider never exists outside demo mode, and
  `aiConf` falls back to Anthropic there).

## Tests

- `node mcp/test.mjs --offline`: 325 passed, 0 failed.
- `node tools/claude-bot.test.mjs`: 252 passed, 0 failed.
- `node plugins/tests/check-sandbox.mjs`: ok (after `--fix`).
- hive-plugins `node tools/build-registry.mjs --check`: ok (4 plugins).
- Plugin attack suite `run({server: false})` in a demo tab (alice, one protected server, port 8815 with
  `tools/serve-dev.mjs` and the plugins worktree): 412 passed, 0 failed, including the new `runNote` (21 checks: AI
  entry only where allowed, greyed out with the reason in an off and a user-only channel, a greyed-out click hands
  nothing over, no note on a message that wasn't handed, the note as text without HTML or bidi overrides, marked with
  the plugin's name, original text untouched, the close link tells the plugin, hide, empty refused, no `ui:note` →
  denied, still there after switching channels, gone when the plugin stops). The `runServer` part was skipped: it
  needs two servers I manage, and the server code wasn't touched.
- Demo-tested by hand (Claude desktop browser pane, Chromium, alice and bob, port 8815):
  - Demo fake provider picked in Settings → AI keys.
  - AI helper 1.2.0 from Browse plugins: the review lists the two new permissions with their reasons.
  - Right-click → Translate in #ai-on: "Translating…" then the fake translation with "Translated from Demo language ·
    AI helper · Hide translation", placed above "✓ Sent". Hide translation works. Translate again is instant (cache).
  - The ⋯ hover menu in #ai-off: entry greyed out, tooltip and toast with the reason, no note.
  - Reload: entry still there, translation gone.
  - Translate in a thread panel reply works.
  - Without a key: the note says "Add your own AI key first…".
  - AI helper settings… from the channel menu: changed Translate to → Dutch (saved). Ticked Auto-translate → Hive's
    question → Allow.
  - bob (second tab, joined by invite) posted German and Dutch messages in #ai-on: alice got a translation under the
    German one only. The same German text from bob in #ai-off: nothing. bob never sees alice's notes.
  - Update path: an installed record set back to 1.1.0 shows "Update available 1.1.0 → 1.2.0", the review marks the
    two permissions "new". Before the update there was no Translate entry; after it (and a reload) there was.
  - Phone width 375 px: the note fits (no horizontal overflow).
- **Not tested:** a real provider with a real key (real language names, real SAME answers, the guess against real
  traffic). DMs and group DMs (the same `aiHelperWhyAt`, not clicked). Dark theme by eye. The phone layout by eye (only
  measured). Firefox and Safari. A real older Hive running the 1.2.0 plugin (worked out from the code: it refuses
  `ai: true` and ignores `ui:note`, so there's no Translate entry). Very long messages over 8,000 characters (the "only
  the first part" line). The "Already in X" path (the fake provider never answers SAME). Real Supabase.

## Known limits and risks

- The on-device language guess is rough. It knows writing systems and 10 Latin-script languages (en, nl, de, fr, es,
  it, pt, pl, sv, tr). Auto-translate skips other Latin-script languages, and Cyrillic it can't tell apart when your
  language is also Cyrillic. Translate in the menu always works.
- Translations share the AI helper's limits: one request at a time, 6 a minute and 60 an hour. While a draft is being
  written, a translation waits (it retries for up to 30 s).
- Switching channels while a translation is running stops it (Hive's `moved` rule), and the "Translating…" note goes.
- An edited message loses its note (on purpose: the translation would be stale).
- Notes are per tab. Another tab or device of yours doesn't see them.
- The privacy dot shows "AI helper" while Auto-translate reads the channel. That is true, but it's on more often.
- The demo fake provider is in the shipped app.js, but it only exists with `?demo` (DEMO). It's harmless there, but
  it's code in core for testing.
- A console line "An unknown error occurred when fetching the script" showed up twice in the demo tab. It looks
  unrelated (it comes from the page, not a plugin), but I didn't trace it.

## Follow-ups

1. Try a real key once (Ivo, on a test channel): Translate a German message, an English one with Translate to set to
   English ("Already in English"), and a long one.
2. Maybe a better language guess (more languages), or let Auto-translate also cover the messages already on screen
   when you open a channel (left out to keep the AI budget small).
3. Maybe the same `ai: true` entries for other AI actions ("Explain", "Summarize this thread").

## Ivo must do

- Push order: **Hive first** (merge `aitranslate`, deploy with `node tools/deploy.mjs`), **then hive-plugins** (merge
  its `aitranslate` into main and push; check that https://1vogada.github.io/hive-plugins/registry.json lists ai-helper
  1.2.0). In the other order, an older Hive runs 1.2.0 without the Translate entry (nothing breaks), and the update
  asks for a permission that older Hive lists as "not supported".
- After both are live: Settings → Plugins → AI helper → Update (it asks for the two new permissions), then reload.
- No SQL, no settings, no restarts.

## Commits

- `74ddf5e` Inline translate (ai-helper): ui:note notes under messages, ai: true message entries
- hive-plugins (branch `aitranslate`, base d427419): `f5a9c16` AI helper 1.2.0: Translate (message menu, note under the
  message, only for you), settings; `08dcb77` README: AI helper 1.2.0 translates
- Worktrees: `wt-aitranslate` and `wtp-aitranslate` in the work PC scratchpad. Pushed: no. Uncommitted files: none
  (this report is its own commit).
