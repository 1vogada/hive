---
date: 2026-11-09
branch: invitesafe
base: 6745086
commit: 4307ee7
merged: 2026-11-09 into main (0bf2426)
task: "Invite links ask before joining"
status: done
pc: work PC
---

# Invite links ask before joining

Backfilled on 9 Nov 2026 from the agent's final chat report and git; the agent did not write this file itself.

## In short

Opening an invite link no longer joins a server straight away. Hive asks "Join a server?" first, with a warning
that joining shares your name, profile and public keys, and "Not now" uses nothing. The invite part of the link is
removed from the address bar as soon as the page loads.

## What changed

- One check for every way an invite opens (page load, link change, end of the setup wizard, Join on invite cards):
  already a member opens the server; a pending join request shows the waiting dialog; otherwise the "Join a
  server?" dialog, with "Not now" focused and nothing sent until Join.
- A channel invite's toast names the channel.
- The link is removed from the address bar at the very start of page load. Until answered it is kept in this tab's
  sessionStorage (up to an hour), so a reload asks again; any answer clears it.
- Setup wizard step 4 with an invite only says Hive will ask; Finish, Skip setup, Esc and Sign in all lead to the
  same single question. A link pasted into "Join a server" still joins directly (pasting is the answer).
- Message links and the "incomplete link" toast work as before. MCP and the Claude bot unchanged.

## Design decisions

- No server name before Join: opening a protected invite counts as one use, so it is only opened after Join (Not
  now on a 1-use invite leaves it unused), and a plain secret link can't be read without joining. The name appears
  as "Joining <name>" afterwards.
- "Already a member" for protected invites is checked against your servers' saved invites, so it uses up nothing.

## Code map

- `app.js`: `inviteAsk` next to `joinDialog`; early address-bar clean-up; wizard step 4.
- README: a bullet under Protected servers and a reworded sentence in the security section. HANDOFF section and
  open-findings list.

## Formats

- A sessionStorage entry holding the unanswered invite for up to an hour (this tab only).

## Tests

- `node mcp/test.mjs --offline`: 246/246.
- Demo-tested (four demo people): secret link via page load and via link change (Not now, back button and reload
  after Not now didn't join; reload before answering asked again; Join worked); protected 1-use channel invite
  (Not now left 0/1 uses; Join, the owner let the person in, toast named the channel); already a member (no
  dialog, no use); message link on load; first visit via a link (wizard, one question); guest from wizard step 1;
  after a demo reset (notice, wizard, one question).
- **Not tested:** real Supabase, clicking an invite card's Join (same `inviteAsk` path), phones.

## Known limits and risks

- The `%E0` link crash from the same audit was confirmed fixed on main (`5e5068c`).
- Shared origin: still open, reported only, nothing changed in this branch. Security finding, details told to
  Ivo in chat.

## Follow-ups

- The shared-origin finding (see HANDOFF security notes).

## Ivo must do

- nothing

## Commits

- `4307ee7` Invite links ask before joining ("Join a server?")
- Worktree: `wt-invitesafe` in the session scratchpad (work PC), pushed: yes (with main), uncommitted files: none.
