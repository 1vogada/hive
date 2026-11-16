---
date: 2026-11-06
branch: dmbubbles
base: c11dffe
commit: 2d054dc
merged: 2026-11-06 into main (a62402e)
task: "Unread DMs as bubbles in the server rail; emoji :name: on hover"
status: done
pc: work PC
---

# DM bubbles and emoji names on hover

Backfilled on 9 Nov 2026 from the agent's final chat report and git; the agent did not write this file itself.

## In short

Unread DMs and group DMs show as round pictures with a red count under the 💬 Home button, like Discord: one
click opens the conversation. Hovering an emoji anywhere shows its `:name:`.

## What changed

- Bubbles under Home, newest first, max 5 then a "+N" bubble that opens Home. Hover shows the name; right-click or
  long-press gives Mark as read, Mute/Unmute, Close conversation (Leave group) and More….
- A bubble shrinks away when read (instant with reduced motion). Muted DMs only get a bubble on an @mention;
  blocked people never get one.
- Emoji `:name:` tooltips on message text (including jumbo emoji), reaction chips (":+1: — reacted by Alice"), the
  emoji picker and the quick-reaction row.

## Design decisions

- The bubble container is made by JS after `#homeBtn`, so `index.html` is unchanged.
- Mark as read also saves the read marker, so the bubble stays gone after reload.
- Emoji names come from the existing shortcode data (FE0F and skin tones ignored), now also loaded on the first hover.
- Native emoji in messages are wrapped in `<span class="emo">` to carry a title; the text inside is unchanged.

## Code map

- `app.js`, friends and DMs section: `dmBubbles`, `dmBubbleList`, `dmBubbleAvatar`, `dmBubbleKey`, `dmBubbleOut`,
  `dmMarkRead`, `dmBubbleMenu`, `groupIcon`, `DMB_MAX` (5); touched `homeRailBtn`, `homeContextAt`.
- Emoji: `emojiCodeOf`, `emojiHoverEl`, `emojiTitle`, `emojiHover`; `emojify` got an optional `wrap` argument;
  `renderMessage`, `openMenu`.
- `style.css` block under `.rail-btn.home-btn`; README and HANDOFF sections.

## Formats

- none.

## Tests

- `node mcp/test.mjs --offline`: 134 of 134.
- Demo-tested (alice/bob/carol): bubble on a new DM and gone on click, reordering, Mark as read across reload,
  mute and @mention, blocking removes the bubble, "+1" overflow, phone-width rail, dark theme, reduced motion;
  emoji names on native emoji, Twemoji, skin tones, jumbo, reaction chips, picker and quick reactions.
- **Not tested:** anything by eye (the browser pane was too small; checks were layout and state queries), group
  pictures on bubbles, long-press on a real touch screen, real Supabase, copy/paste of wrapped emoji.

## Known limits and risks

- Only Unicode emoji (Hive had no custom emoji then).
- The Home badge and tab title still counted unread messages from blocked people's DMs (fixed right after in `eb2b7c5`).

## Follow-ups

- none.

## Ivo must do

- nothing.

## Commits

- `2d054dc` Unread DMs as bubbles on the rail; emoji show their :name: on hover
- Worktree: `wt-dmbubbles` in the session scratchpad (work PC), pushed: yes (with main), uncommitted files: none.
