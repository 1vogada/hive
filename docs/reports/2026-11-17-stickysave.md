---
date: 2026-11-17
branch: stickysave
base: e27e864
commit: 38a9559
merged: no   # the main session sets "<yyyy-mm-dd> into main" when it merges
task: "Save buttons always visible"
status: done
pc: work PC
---

# Save buttons always visible

## In short

On every settings page and dialog where you change something and then press Save (or Apply, Create link, Post poll,
Install...), the buttons now sit in a bar that stays at the bottom of the screen while you scroll. You don't have to
scroll down to find Save any more. As soon as something is changed and not saved yet, the bar says "Unsaved changes"
with a small dot, the Save button gets a ring around it, and a Discard button puts back what is saved. Pages whose
switches apply at once have no bar.

## What changed

- One shared save bar for the whole app, the same look everywhere: the page's own background, a thin line on top, and
  a soft shadow while there is more content under it. On the last field it sits right under the content, never on
  top of it.
- "Unsaved changes" on the left of the bar while something isn't saved; the line on top turns the accent colour and
  the Save button is ringed. Saving (or Discard) makes the hint go away. On a bot that was never set up the bar says
  "Not saved yet", like the Bots page did before.
- Discard (only shown while something is unsaved) on the settings pages that have a draft: server Overview, Welcome,
  role editor (replaces its old always-visible Reset), Bots, server Plugins, channel Overview, Permissions (replaces
  Reset), Access, Options and AI, and the custom status form in Settings → Status.
- The bar is now also on pages and dialogs that didn't have a sticky one: user Settings → Profile, Status and
  Notifications (keyword alerts), server Plugins cards, and the dialogs listed under Code map.
- Long dialogs (Create a poll with many answers, Edit profile, the plugin Install review) keep their buttons in view
  at the bottom of the dialog while the dialog scrolls.

## Where to find it

From a fresh page load (all checked after a reload in demo mode):

- Server settings: server name (top left) → Server settings → Overview, Roles (click a role), Welcome, Bots, Plugins.
  Only people who may change that page see the bar (Manage server, Manage roles, Manage plugins). Bots: one bar per
  bot card, shown only when you may change that bot and the card is open. Plugins: one bar per plugin card, only for
  plugins that are on in that server.
- Channel settings: gear next to a channel (or right-click → Channel settings) → Overview, Permissions, Access,
  Options, AI. Needs Manage channels. The AI tab's Save only exists in protected servers.
- User settings: gear at the bottom left → Profile, Status (custom status form), Notifications (Keyword alerts).
- Dialogs: right-click your name → Edit profile…; type /poll or /checklist in the message box; server menu → Invite
  people… (the form with Valid for / Max uses only shows in protected servers; unprotected servers show their one
  link and Done); server menu → Pick your roles… (only when the server has self-assignable roles); Server settings →
  Welcome → Preview; Settings → Plugins → Browse plugins → Turn on for me (Install review) and, in Server settings →
  Plugins → Browse plugins, Turn on for this server.
- A bar inside a card (for example the Server card on Overview, or a bot's card) floats at the bottom only while that
  card is on screen; once you scroll past the card, the bar goes with it.
- In a window shorter than 420 px (a phone on its side), the bar scrolls with the page instead of floating, so it
  doesn't take a big part of the screen.

## Design decisions

- One helper, `saveBar(save, {before, dirty, discard, root, track})`, and one CSS class, `.save-bar`, instead of
  copies per page. Each page keeps its own save logic and its own buttons; the helper only lays them out and watches
  for changes.
- Unsaved detection: by default the bar compares the fields above it (inputs, selects, textareas) with how they were
  when the page was drawn. Pages that keep a draft across redraws (a refused Save keeps what you typed) pass their own
  `dirty()` that compares the draft with what is saved, so the hint stays right after a redraw.
- After a save that worked (through the existing `withFeedback`), the bar takes the current fields as the new
  starting point, so the hint clears even on pages that don't redraw.
- Dialogs that make something new (poll, checklist, invite link, plugin install review, welcome screen) get the bar
  without the "Unsaved changes" hint: there is nothing saved to compare with, and Cancel already exists.
- The bar is `position: sticky` inside whatever scrolls, not `position: fixed`: it never covers the on-screen
  keyboard or the next field, stays last in the tab order, and on a phone the keyboard simply covers it like any
  other content. The scrollers got `scroll-padding-bottom` so a field reached with Tab or the phone keyboard isn't
  left behind the bar.
- Colours only from the theme variables (`--bg`, `--panel`, `--line`, `--accent`, `--accent-soft`, `--warn`), so light,
  dark, custom and effect themes work; the settings windows stay opaque in effect themes, so content doesn't show
  through the bar. Motion is a short box-shadow fade, already switched off by the app's reduced-motion rules.
- "Discard" rather than "Discard changes": the long label made the bar wrap on the role editor.
- Theme editor left alone (another branch is making its bar sticky): theme.js and its Save and use / Cancel row are
  untouched.

## Code map

- `app.js`: `saveBar`, `saveFields` (field snapshot), `saveBarFloat` (the "more below" shadow; a document scroll
  listener and a ResizeObserver per scroller) next to `withFeedback`; `withFeedback` now calls `bar.saveClean()` when a
  save from a bar worked.
- `app.js`, pages using it: `srvOverview` (dirty: typed draft and pictures in `SD.pic`), `roleEditor` (dirty: draft
  vs role, incl. role picker group), `srvWelcome`, `botCard` (Bots page; dirty: `botSame`; replaces the old
  `dirtyNote`), `srvPlugins` cards, `chOverview` (dirty: fields vs channel), `chPermsTab` (dirty: `CS.draft` vs
  override), `chAccessTab` (dirty: fields vs the state before a kept draft), `chOptionsTab` (dirty: the tab's own
  `fields` list), `chAiTab`, `profileEditor` (shared by Settings → Profile and the Edit profile dialog; dirty: the
  draft's name, pronouns, about, pictures, accent, server nickname and picture), `usStatus`, `usNotifications`
  (keywords), `openInviteDialog`, `openWelcome`, `openRolePicker` (dirty: picked vs held roles), `openPollDialog`,
  `openChecklistDialog`, `customStatusDialog`, `notifDialog`, `plReview` (Install / Update), the server plugin
  Turn on review.
- `style.css`: `.save-bar`, `.save-note`, `.save-hl`, context rules for `.us-content` and for dialogs (not the
  full-screen settings dialogs, `.srv-dlg`), `welcome-dlg`, `pe-dlg`, `inv-dlg` on phones, the 420 px height rule,
  `scroll-padding-bottom` on the scrollers. The old `.srv-content .sticky` rules stay and still apply to the bars in
  server and channel settings. `.bot-dirty` removed.

Skipped, and why:

- Theme editor: another agent's branch.
- Emoji (each emoji has its own Rename next to it; Upload applies at once), View-once mode and Edit history (switches
  and menus apply at once), Invites tab (no form, the button opens the invite dialog), Members, Bans, Audit log, Bot
  approvals (per-request Approve buttons), My Account, Privacy & Safety, Devices & Data, Appearance, Chat box,
  Sounds, Language & Time (instant), AI keys (one field with its own Save next to it).
- Keybinds: read-only list, nothing to save.
- Small one-field dialogs (rename server / channel / category / thread, topic, nickname, create role / channel /
  category, folder), sign-in / account dialogs, the image crop Apply, the plugin permission manager (Done; its
  choices apply at once): short enough that the buttons are always on screen.

## Formats

none (no events, stored data or settings added or changed).

## Tests

- `node mcp/test.mjs --offline`: 406 passed, 0 failed.
- `node plugins/tests/check-sandbox.mjs`: sandbox CSP ok.
- Demo-tested (`node tools/serve-dev.mjs 8821`, `?demo=` tabs in the desktop app's browser pane), desktop and 375 px,
  dark and light: server Overview (type, hint, save, clean after reload), Roles (tick, hint, Discard, rename, save),
  Welcome (tick, hint), Bots (a second demo tab marked itself as a bot: "Not saved yet", save, change, Discard),
  Plugins (Dice on for the server, untick a permission, hint, save), channel Overview (topic, save, clean), Access
  (tick and untick back: hint comes and goes), Options (tick an exempt role, save), Permissions (deny, hint, Discard),
  AI (pick the other mode: hint), Settings → Profile (hint, save, persisted after reload; phone + light), Status
  (quick emoji: hint, Discard), Notifications (keyword: hint, save, clean), Edit profile dialog (desktop and phone),
  Create a poll with 8 answers (dialog scrolls, bar stays at its bottom), Create a checklist (posted), Invite people in
  a protected demo server (desktop and phone), Pick your roles (pick and unpick: hint comes and goes), Welcome
  preview, plugin Install review (long list, Install stays in view), 800 × 400 window (bars scroll with the page).
- Screenshots (scratchpad, not committed): role editor with unsaved changes, poll dialog scrolled, edit profile
  dialog, phone role editor, phone light Settings → Profile, phone invite dialog, phone light edit profile dialog,
  plugin install dialog.
- **Not tested:** a real phone with its on-screen keyboard (only the browser pane's 375 px emulation), custom and
  effect themes by hand (the bar only uses the theme variables, and the settings windows aren't affected by the
  effects), the reduced-motion setting by hand (covered by the app's global rule), the Notifications dialog and the
  Set a custom status dialog (same helper, not opened), the server Turn on for everyone review's bar visually (opened
  and used, not looked at), Safari/Firefox.

## Known limits and risks

- On a phone the role editor's bar wraps to two lines while something is unsaved (hint and Discard above, Save
  changes below); it still fits but takes about 100 px.
- A bar inside a card leaves with the card when you scroll past it (Overview's Server card, bot and plugin cards):
  by design, as the card's Save only saves that card.
- The hint compares fields; a change made by code without an input event (none known) would only show after the next
  click or edit in the form.
- Very short windows (under 420 px high) get no floating bar at all.

## Follow-ups

- Once the theme editor branch lands, it could use `saveBar` too, for one look everywhere.
- Maybe warn when closing a settings page or dialog with unsaved changes (not asked for now).

## Ivo must do

- nothing (no SQL, no settings). Merge and deploy as usual.

## Commits

- `6fc7318` Save bar: one shared sticky bar for Save/Apply/Create with an unsaved-changes hint
- `30ad41b` Save bar: keep full-screen settings out of the dialog rule, shadow on resize, phone profile dialog
- `38a9559` Save bar in the plugin Install/Update and Turn on for everyone dialogs
- Worktree: `wt-stickysave` in the session scratchpad (work PC), pushed: no, uncommitted files: none (besides this
  report until it is committed).
