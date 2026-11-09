---
date: 2026-11-09
branch: issueboard
base: 6745086
commit: 62e8a08
merged: 2026-11-09 into main (6f8f847)
task: "Issue board: Kanban view for issue-mode channels"
status: done
pc: work PC
---

# Issue board (Kanban view)

Backfilled on 9 Nov 2026 from the agent's final chat report and git; the agent did not write this file itself.

## In short

Issue-mode channels can now be shown as a board with four columns (Open, In progress, Done, Won't fix) instead of a
list. Cards can be dragged between columns, moved with the keyboard or through a menu; the move is the same signed
status change as before, and moves you aren't allowed to make are refused with the reason.

## What changed

- "List | Board" switch first in the issue bar, remembered per channel on each device.
- Columns with counts, newest first; archived issues stay under View archived. The status filter chips show a single
  column, which doubles as the column picker on a phone.
- Cards: author avatar and name, first 3 lines of text (safe formatter, no embeds; invite cards become plain
  "invite link" text), time, reply and thread counts, top 3 reactions, "Jump" (switches to the List and flashes the
  message) and a ⋯ status menu.
- Moving: mouse and pen drag; on touch, hold then drag (hold and let go opens the menu); keyboard ← → moves,
  ↑ ↓ / Home / End move focus, Enter / Space / Shift+F10 opens the menu.
- A refused move turns the column red while dragging, shows the reason and snaps back; a failed send rolls back
  with the reason.
- Live updates from others; "Load older messages" at the bottom with a note that columns cover only loaded messages.
- Below 760 px wide the columns swipe sideways (container query, so a narrow desktop chat swipes too).
- New `board` icon in both icon modes (📋 in the Emoji look).

## Design decisions

- No new format: a move sends the normal signed `{k:"issue", ref, st}`, checked with `issueMay` first. MCP untouched.
- The toggle is its own small `.iss-view` element so the uipolish filter-bar change merges cleanly.
- Changes outside the new section are one line each, marked "(issue board)" in `renderLog`, `renderMessage`,
  `jumpToMessage`, `jumpState` and `issueHead`.

## Code map

- `app.js`: new issue board section; small hooks listed above.
- `style.css`: board, columns, cards, narrow layout.
- README "Issue mode" → "Board view"; HANDOFF section.

## Formats

- Local key `hive-board-<server id>` (per-channel view choice, in RESET_WIPE; deleted when no channel uses the board).

## Tests

- `node mcp/test.mjs --offline`: 246/246.
- Demo-tested (owner and a member): toggle and reload; owner drags; member moving own issue to Done or Won't fix
  (drag, menu, arrow keys) and refused for In progress; member dragging the owner's issue refused with the reason;
  live updates in the other tab; forced send failure rolling back; 210 extra messages then "Load older"; Jump to
  the List; 375 px (swipe, filter as column picker, simulated long-press, quick swipe not picking a card up); dark,
  high contrast, both icon modes.
- **Not tested:** a real finger on a real phone (including the iOS long-press callout), real Supabase, screen readers.

## Known limits and risks

- Read receipts only look at list rows, so viewing a channel as a board sends no "read" receipts (the List still does).
- Columns only cover the loaded messages.

## Follow-ups

- none named by the agent.

## Ivo must do

- nothing

## Commits

- `62e8a08` Issue mode: a Kanban board view (List | Board) for issue channels
- Worktree: `wt-issueboard` in the session scratchpad (work PC), pushed: yes (with main), uncommitted files: none.
