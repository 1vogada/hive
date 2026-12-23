# Whiteboard

A board you draw on together, live, and then post as a picture.

- In the message box: **^ → the board**, or type `/whiteboard`. It puts a card in the chat and opens the board. Everyone who can
  read the message presses **Open** on the card. Works in channels, threads, direct messages and groups.
- **Draw** (D), **Rub out** (R), **Arrow** (A), **Box** (B) and **Text** (T); eight colours (1 to 8), three sizes; undo and redo your
  own (Ctrl+Z, Ctrl+Y). You see others' lines while they draw them, with their name; who is there is under the title. The bin
  empties the board for everyone, after a question.
- The bar of tools, coming closer with + and − or two fingers, and drawing with the arrow keys are as in the
  [picture editor](picture-editor.md).
- **Post as a picture** sends it to the same chat as a PNG. The board stays open to the others. The arrow down at the top right,
  **Save on this device**, keeps it as a file instead.
- **The board itself isn't stored anywhere.** It lives in the Hive tabs that opened it. Close the window and it is still there
  when you open the card again; once nobody who had it open has Hive open anymore, it's empty. So post it to keep it.
- Who may send messages in the channel may draw; others can watch, and have no tools. When that changes while the board is open (a
  timeout, another role) the tools go or come within a few seconds. ⓘ at the top right says all this in short.

## How it works

The message carries `wb: {id, k}`: `k` is a random AES-GCM key only this board has. Strokes go over a Supabase realtime channel
of its own (`hive-wb:` + a hash of the id), so only the people on the board get them; nothing is written to the database. Each one
is signed by its author like a message, bound to this server and board, and sealed with `k`. Everybody drops what doesn't check
out or comes from someone who may not send there now.

The board is the set of signed events (a stroke, an undo, a clear), so it ends up the same for everyone whatever order they arrive
in. Every 8 seconds each app says which set it has; when two differ, one sends its copy, which is also how someone who comes later
gets the board. At most 4,000 events a board. In an open (unencrypted) channel the board's key can be read like the message.

Code: `src/features/whiteboard.js`, `board()` in `src/core/transport.js`; the surface and the bar of tools: `src/composer/drawing.js`.
