# Hidden message sizes

The database only gets encrypted messages, but until 22 Dec 2026 it could see how long each one was. That gives things away: a one-word answer, a long talk, a vote.

Now everything posted in an encrypted channel or a DM (messages, edits, reactions, votes, bot messages) is filled up with spaces before it is encrypted, to 1, 2, 4 or almost 9 KB. Nearly every message fits in the first size, so they all look the same. There is no setting: it is always on.

- Older versions of Hive read these messages as before: spaces around JSON mean nothing.
- A message that only fits compressed (long messages) gets its spaces in front of the compressed data.
- An average message takes about twice the space it did in the database.

What still shows: when messages are sent and how many, the exact size of files and pictures, and the size of changes to a server's settings (those aren't messages). Open (unencrypted) channels are readable anyway, so nothing is added there.

The code: `PAD_STEPS`, `padBytes` and `padZip` in `src/shared/basics.js`, used by the app and the MCP server. The tests are in section 1 of `mcp/test.mjs`.
