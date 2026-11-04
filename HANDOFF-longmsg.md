# Handoff: long messages (branch `longmsg`)

Goal: members whose role has **Send long messages** may send up to 10,000 characters; everyone else
(and everyone in legacy, unowned servers) keeps 2,000. No database change: rows stay under the
existing `ct` limit of 12,000 characters (setup.sql) by compressing long rows.

## Done (WIP commit, untested in the browser)

- `P.LONG_MESSAGES = 1 << 16`, `P_ALL = (1 << 17) - 1`, listed in `PERM_INFO` (roles UI picks it up).
  Owner and Administrator get it through `P_ALL`.
- Constants at the top of app.js: `LONG_MAX = 10000`, `CT_MAX = 12000`.
- `gateEvent` returns `lm` (sender had LONG_MESSAGES at that row; always false in legacy servers and
  for unsigned rows). `textLimit(gate)` = 10,000 or 2,000.
- Receivers (channel + thread, msg + edit) slice incoming text with `textLimit(gate)` instead of
  `MAX_LEN`: a forged long message is cut to 2,000, not dropped.

## Left to do

1. **Compression (sending)**, so 10k fits under `CT_MAX`:
   - Encrypted rows (`sealRow` / `seal`): when the uncompressed ct would exceed 12,000, encrypt
     `[0x00] + deflate-raw(JSON)` instead of the JSON (0x00 can't start JSON, so it's unambiguous).
     Normal-size rows stay byte-identical to today, so old clients keep reading them.
   - Plain ("Claude") channels (`sendSealed`, layer "plain"): only if `JSON.stringify(payload)` is over
     12,000, replace `t` with `{z: "<b64u deflate-raw of t>"}` *after* signing (keep `ch` etc. visible
     for tools/claude-channel.mjs).
   - Use `CompressionStream("deflate-raw")` (feature-detect with try/new); without it, send
     uncompressed if it fits, else refuse.
   - In `sendSealed`, after building `{iv, ct}`: if `ct.length > CT_MAX`, throw
     `quietError("Too long after encryption: shorten it a bit")` instead of hitting the database.
     Add that wording to the toast regexes in both composers' submit handlers and in `deliverLocal`.
2. **Decompression (receiving)**: in `unseal` (app.js ~line 152), if `pt[0] === 0` inflate the rest
   (cap the output, e.g. 256 KB) before `JSON.parse`. Plain rows (`JSON.parse(row.ct)` at the channel
   and thread handlers): if `p.t` is `{z}`, inflate it back to a string **before** `gateEvent` (the
   signature covers the uncompressed text).
3. **Composer**: `myMaxLen(s, ch)` = `LONG_MAX` if `s.g.secured && iCan(s, P.LONG_MESSAGES, ch)`, else
   `MAX_LEN`. Set `maxLength` on `#text` / `#tText` (index.html has a hard-coded 2000) in
   `renderGovHead` and when the thread opens; suggested `limit + 2000` slack so a paste that's over
   shows the error instead of being cut silently. Replace both submit checks
   (`text.length > MAX_LEN`, ~lines 8120 and 11063) with the per-user limit and the message
   "Messages can be 2,000 characters; you can ask an admin for Send long messages" (legacy: without the
   admin part; long users: "Messages can be 10,000 characters").
4. **Counter**: small element in each composer's `.input-box`, visible from 90% of the limit
   ("1,834 / 2,000"), red with the message above when over (style.css).
5. **Drafts** (~lines 10066, 10075): slice to `LONG_MAX` instead of `MAX_LEN`. Forward (~10323) and
   polls keep their own limits.
6. **Show more**: in message rendering, collapse text bodies over ~25 lines (CSS max-height + fade)
   with a "Show more" / "Show less" button; remember the expanded ids in a Set while the log is open.
7. **MCP** (mcp/hive-mcp.mjs): `hive_send` limit 2,000 -> 10,000 (tool description: over 2,000 needs
   Send long messages, otherwise the app cuts it); same compression with `node:zlib`
   `deflateRawSync`; reading (`unseal` line ~78 and plain parse ~510) must inflate
   (`inflateRawSync` with `maxOutputLength`); read slice 2,000 -> 10,000 (the MCP has no role model).
   tools/claude-channel.mjs `parse()` should also inflate a `{z}` `t`. Keep mcp/test.mjs passing
   (`node mcp/test.mjs --offline`).
8. README: a line about the permission and that old app versions can't read compressed (long) rows.

## How to test

`node "<scratchpad>\serve.js" "<this worktree>" 8772` in the background, new tabs
`http://localhost:8772/?demo=alice` and `?demo=bob` (demo mode never touches the real database; the
demo insert enforces the same 12,000 ct limit). Check: owner sends ~9,000 chars -> bob sees all of it
with Show more; bob without the permission is held to 2,000 (counter, red, message); a forged long
message from bob (devtools: `hiveGov` hooks) is cut to 2,000 for everyone; grant bob the permission ->
he can send long; a legacy server stays at 2,000; incompressible 10k text is refused with
"Too long after encryption"; `node mcp/test.mjs --offline` passes; no console errors except the known
service-worker one.
