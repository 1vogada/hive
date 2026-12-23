# Mini games

Chess, four in a row and quizzes in a channel, from the **Games** plugin (hosted with Hive).

## Turn it on

- **For a whole server** (Manage plugins): **Server settings → Plugins → Browse plugins** → **Add** on the Games card → **Turn on for everyone**. Nobody else has to install anything.
- **For yourself**, also for DMs: **Settings → Plugins → Browse plugins** → click **Games** → **Add it** (**Add for me** when you could also add it to the open server) → **Add it**. The other player needs it too.

What it may do, turning it off and removing it: its page in the same place ([Plugins](plugins.md)).

## Play

- `/chess` (or `/chess black`, `/chess random`) and `/fourinarow` post a game. The first person who presses **Join** on it plays against you; everyone else can **Watch**. The board opens in a small window; the card shows whose turn it is. When your opponent moves while you're elsewhere, a notice brings you back.
- Chess has all the rules: castling, en passant, promotion, check and mate, stalemate, the same position three times, 50 moves, offering a draw and resigning.
- `/quiz` opens a form: up to 10 questions with 2 to 4 answers each. Anyone can play it once, and the scores show at the end. Whoever made it can't play. The right answers are inside the message (encrypted, but every app in the channel has them), so someone who takes Hive apart could look them up. A quiz is posted in the channel you have open, not in a thread.

A game stays playable for as long as its message is there. Playing needs the permission to send messages in the channel.

## How it works

The game is a message with `game: {p: plugin id, g: game, t: title, n: seats, d: setup}`; taking a seat and moves are `{k:"game", ref, j: 1}` and `{k:"game", ref, d: move, st: status line}` rows, signed and sealed like messages. No database change. Hive only checks who may play and in which order things happened; the plugin replays the moves and skips what the rules don't allow, so a changed app can't cheat the board. Older apps show a line of text instead. Claude sees through the MCP server that a message is a game, not the board. Code: `src/plugins/games.js`; the plugin's side: [PLUGINS.md, "Games"](../PLUGINS.md#games-gameplay-api-1-added-22-dec-2026); the rules and their tests: `games/plugin.js` and `tools/test-games.mjs` in hive-plugins.
