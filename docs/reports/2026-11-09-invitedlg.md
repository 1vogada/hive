---
date: 2026-11-09
branch: invitedlg
base: e076a0c
commit: 0dc0db3
merged: 2026-11-09 into main (ffe5db5)
task: "Invite designer dialog from every invite entry point"
status: done
pc: work PC
---

# Invite dialog

Backfilled on 9 Nov 2026 from the agent's final chat report and git; the agent did not write this file itself.

## In short

Every Invite button now opens one "Create invite" dialog where you pick how long the link is valid, how many
people may use it and which channel it opens, see a summary, and then copy, share or show it as a QR code. If
you pick nothing you get the same 7-day, unlimited link as before.

## What changed

- Valid for: 30 min to 30 days, Never, or Custom (1–30 days); default 7 days.
- Max uses: 1 to 100, No limit, or Custom (1–1000); default No limit.
- Opens channel (only when the server has more than one channel). Join approval shown as a note (it is server-wide).
- A summary line; a bad custom value says why and disables Create. "Copy default link", Cancel, "Create link".
- After creating: the link (copied automatically where allowed), Copy, QR code, Share (where supported), New invite, Done.
- People without Create invite get a message; a device without the current server key gets a "locked" message;
  a legacy server shows its one secret link with a note to protect the server.
- Entry points: header Invite button (right-click keeps quick options), server menu, channel menu ("Invite to
  this channel…" with the channel picked), Server settings → Invites ("Create invite…" replaces the inline form).
- The invites list uses the same wording ("0 of 5 joined · 5 left").

## Design decisions

- Only options the existing `hive_invites` table already supports; no SQL.
- Left out because nothing supports them yet: a label per invite (would need one extra field on the signed invite
  event, app and MCP), a role given on join, approval per invite.
- A native modal dialog, so Esc and focus trapping come for free; labelled fields, summary announced to screen readers.

## Code map

- `app.js`: new `openInviteDialog`, `invTerms`, `invWhen`, `INV_DEF`; changed `INV_EXP`, `INV_MAX`, `invQrNote`,
  `copyInvite`, `showInviteQr`, `channelInvite`, `srvInvites`, `channelMenu`, `serverMenuAt`, header button
  wiring; removed `invJustMade`. Exposed on the demo handle `hiveProt`.
- `style.css`: `dialog.inv-dlg`. `index.html`: button tooltip. README, HANDOFF.

## Formats

- none (uses the existing invite fields).

## Tests

- `node mcp/test.mjs --offline`: 213/213.
- Demo-tested (three demo people, desktop and phone width, dark theme, emoji icons): every preset, both custom
  inputs and their errors, the summary, "Copy default link"; a 1-use 1-hour link used once then refused as used up;
  a never-expiring 5-use channel invite that opened the right channel; revoke; expiry (by moving the demo
  database's expiry into the past); QR on top of the dialog; the no-permission view simulated in memory.
- **Not tested:** real Supabase, Share on a real phone, Safari and Firefox, the automatic clipboard copy (blocked
  in the test browser), the real no-permission and locked states.

## Known limits and risks

- One Esc closed a dialog and Server settings under it together; an existing confirm box does the same, so it
  predates this change (fixed later in `uipolish`).

## Follow-ups

- A label per invite, if wanted.

## Ivo must do

- nothing.

## Commits

- `0dc0db3` Invite dialog: every invite button opens one "Create invite" dialog
- Worktree: `wt-invitedlg` in the session scratchpad (work PC), pushed: yes (with main), uncommitted files: none.
