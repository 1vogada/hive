# Hive — handoff (end of 4 Nov 2026 session)

Pick-up notes for the next Claude session (e.g. on the home PC). The full chat of the
session that built Hive, including every subagent's transcript, is in `docs/sessions/`.

## Where things are

- Live site: https://1vogada.github.io/hive/ (GitHub Pages from `main`, repo root).
- `main` is pushed up to the "protected servers" merge. **Not live yet when this was written:**
  GitHub had an Actions/Pages outage (incident started 16:05 UTC); builds for `e93138a` and
  `1596763` were stuck in "queued". Once GitHub recovers, Pages should build `main` by itself.
  Check with `node tools/deploy.mjs --no-push` (progress bar until the site serves the new app.js).
  If it never builds: `gh api -X POST repos/1vogada/hive/pages/builds`.
- Database (Supabase project `zwigicjqxkfpwoylkiqp`): ALL SQL files are applied, in this order:
  `setup.sql`, `setup-storage.sql`, `setup-accounts.sql`, `setup-hardening.sql`,
  `setup-accounts-v2.sql`, `setup-servers.sql`. After `setup-servers.sql` we checked that
  normal (unprotected) servers still send (✓ Sent).

## Unfinished work (pushed as branches, not merged)

| Branch | What | State |
|---|---|---|
| `feedback` | One "Saving… → ✓ Saved / red error" pattern on every save button; role saves only say Saved once the change was actually accepted by the permission replay | see `HANDOFF-feedback.md` on that branch |
| `longmsg` | Permission "Send long messages": up to **10,000** characters (others 2,000), NO SQL change: long payloads are deflate-compressed before encryption so they fit the 12,000-char ct limit; receivers enforce the permission; counter; Show more/less; MCP limit too | see `HANDOFF-longmsg.md` on that branch |

To continue one: `git fetch && git worktree add ../wt-feedback feedback` (or check it out),
finish it, test in demo (`?demo=alice` / `?demo=bob`), merge into `main`, deploy with
`node tools/deploy.mjs`.

## Next on Ivo's list (his picks, in order)

1. Finish/merge `feedback` and `longmsg`.
2. Real-database test of protected servers with a second person (create protected server →
   invite → kick), incl. realtime for rows that come in through `hive_post`.
3. MCP server support for protected servers (what it needs is listed in the protected-servers
   report in the session transcript: ECDH key in its profile event, `rpc/hive_post` with the
   write token, epoch keys + prev chain, knock/invite join flow).
4. DMs, then group DMs.
5. Ivo wants a tool that does this end-of-session handoff automatically (export the chat +
   subagent chats into the repo, push all branches, write this file). See "Tool idea" below.

## Things Ivo asked for that are easy to forget

- He likes deploys run in a visible terminal tab with the progress bar (`node tools/deploy.mjs`).
- Never put real secrets in notes; the Supabase **secret** key must never be used (it was
  pasted once and rotated).
- Test only in demo mode (`?demo=<name>`), never write test data to the real database without
  asking; never play audio/video with sound in tests (an agent once rick-rolled him).
- The Hive MCP server is registered in Claude Code on the work PC (`~/.claude.json` →
  `mcpServers.hive`, running `C:\Claude 2\hive\mcp\hive-mcp.mjs`, config `~/.hive-mcp.json`
  with no servers yet). On the home PC it is NOT installed: clone the repo and run
  `claude mcp add hive -- node <path>/mcp/hive-mcp.mjs` if wanted.

## Tool idea (Ivo: "design a tool that does this automatically")

A command (skill or script) for the end of a session that:
1. asks running agents to commit WIP + write a `HANDOFF-<branch>.md`, then waits for them;
2. exports the session (+ subagent transcripts) and unpacks it into `docs/sessions/<date>-<title>/`,
   scrubbing anything that looks like a secret (Supabase `sb_secret_…`, tokens, invite secrets);
3. pushes `main` and every work branch;
4. writes/updates `HANDOFF.md` from the plan list, open branches and pending SQL;
5. prints the one-liner to resume on another machine.
