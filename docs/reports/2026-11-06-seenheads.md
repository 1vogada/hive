---
date: 2026-11-06
branch: seenheads
base: c11dffe
commit: a839667
merged: 2026-11-06 into main (73ba0fd)
task: "Seen status as profile pictures (Messenger style)"
status: done
pc: work PC
---

# Seen heads

Backfilled on 9 Nov 2026 from the agent's final chat report and git; the agent did not write this file itself.

## In short

Instead of "✓✓ Read by X", small profile pictures sit under the last message each person has read and slide down
as they read further, like Messenger. It shows in servers, DMs and groups whose receipts are set to
"Received + read" (or view-once mode).

## What changed

- One 15 px head per person per channel or thread; hover shows "Seen by <name> · <time>"; click or Enter lists
  everyone who saw that message; more than 5 shows 4 heads plus "+N".
- My own head never shows, nor people who left or were banned; nothing shows on "Received only".
- In a 1-on-1 DM the other person's head never sits on their own message.
- "✓ Sent" / "✓✓ Delivered" stay until someone reads; then heads take the same line, so nothing jumps.
- Heads slide with an animation; reduced motion turns it off.

## Design decisions

- Read acks are live only (not stored in the database), so positions are kept per device in
  `hive-seen-<server id>`, and acks now carry an optional `ts`; when someone comes online, each app re-sends how far
  it has read, so reloaded tabs and late arrivals catch up. Older apps ignore `ts`.
- Updates only touch the head rows, computed in one pass from the bottom of the log.

## Code map

- `app.js`, new "seen heads" section after `wireReceipts`: `seenPlaces`, `seenDraw`, `seenAck`, `seenReack`,
  `seenCovers`; changed `deliveryOf`, `markDelivery`, `refreshDelivery`, `queueAck`, `flushAcks`, `onAck`,
  `scanReads`, `renderLog`, `renderMessage`, `renderThread`, `renderThreadMessage`, `onPresence`, `leaveServer`,
  `RESET_WIPE`.
- `style.css`: `.seen-heads`, `.seen-head`, `.seen-more`. README "Message receipts", HANDOFF "Seen heads".

## Formats

- Read ack gains optional `ts` (read times).
- Local key `hive-seen-<server id>` (cleared on leave and on a Hive reset).

## Tests

- `node mcp/test.mjs --offline`: 134 passed (no MCP change needed).
- Demo-tested (alice/bob/carol): positions and movement in a 3-person channel, Delivered replaced without a jump,
  reload keeps positions, a tab with emptied storage catches up, "+N" and the list (with injected readers),
  receipts off and on, thread panel, 1-on-1 DM, group DM. Light, dark and phone width checked with headless Edge.
- **Not tested:** real Supabase, a very long log, a phone with reduced motion on, keyboard use beyond Enter.

## Known limits and risks

- Someone who reads while you're offline and leaves before you return won't show until they read again.
- View-once messages show their own "👁 Seen by …" line as well as the heads.

## Follow-ups

- Heads sometimes stayed stuck; fixed on 9 Nov in `seenfix`.

## Ivo must do

- nothing.

## Commits

- `a839667` Seen heads: who has read how far as little pictures, instead of "read by"
- Worktree: `wt-seenheads` in the session scratchpad (work PC), pushed: yes (with main), uncommitted files: none.
