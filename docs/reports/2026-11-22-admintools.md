---
date: 2026-11-22
branch: admintools
base: 0a165a8
commit: d25571f
merged: no   # the main session sets "<yyyy-mm-dd> into main" when it merges
task: "Admin tools and Change username"
status: done
pc: not recorded (worktree of the Desktop hive clone)
---

# Admin tools and Change username

## In short

Every account can now change its username: Hive asks for the new name and the current password, gives a new
recovery code (shown once, like at sign-up) and keeps the identity, servers and friends. The person who runs the
Hive gets an admin page: see all accounts, lock or unlock one, sign it out everywhere, delete it, and an audit log
of every admin action. Admin rights come from an admin token that only ever reaches the database as a hash, pasted
in by hand in the Supabase SQL editor. Both need the new `setup-admin.sql`; until it runs, both say "Server setup
needed" and nothing else changes.

## What changed

- **Change username** (Settings > My Account > Username, and the account menu): new name + current password, a new
  recovery code with the "I saved it" step, other devices signed out, old recovery code dead. The old name stays
  reserved for its owner for 30 days. At most 5 changes per 30 days.
- **Reserved usernames** (admin, hive, root, support, moderator, ...) for new accounts and renames. Existing
  accounts keep their names.
- **Locked accounts**: an admin can lock an account; it is signed out everywhere and sign-in, password reset and
  every session say "This account has been locked by the person who runs this Hive." Separate from the existing
  15-minute wrong-password lockout.
- **Admin page** (`admin.js`, loaded only when opened): account list with search and paging, Lock / Unlock, Sign out
  everywhere, Delete (type the username to confirm), admin tokens (Revoke), audit log, Refresh. Works in a phone
  width: one column, buttons at least 36 px high.
- **Making an admin token** on the admin page: the browser makes it, shows it once and shows the one SQL line
  (hash only) to paste into the SQL editor. The token is kept **in that tab only** (close the tab, paste it again).
  A switch on the admin page, off by default, "Remember the admin token on this device", keeps it in the browser
  too, with a line saying other 1vogada.github.io sites share that storage. "Forget the admin token on this device"
  clears both and turns the switch off.
- **Demo mode** (`?demo=<name>`): Change username, locked accounts and the whole admin page work against the demo
  database, with an "Add it to the demo database" button in place of the SQL editor.

## Where to find it

- Change username: ⚙ Settings (next to your name, or Ctrl+,) > My Account > section "Hive account" > row
  "Username" > **Change username**. Also the account menu (your name's menu > Change username). Settings search:
  "username", "rename". **Hidden when** not signed in to a Hive account (then the page shows Sign in instead).
- Admin page: ⚙ Settings > My Account > scroll to the last section "Admin" > row "Admin page" > **Open admin page**.
  Settings search: "admin". Always shown, signed in or not, also in guest tabs. Without an admin token the page
  only offers "Paste one you made before" and "Make an admin token".
- Not checked in a browser (the brief said the main session checks by eye after merging).

## Design decisions

- **One SQL file for both features** (`setup-admin.sql`): fewer steps for Ivo; its header says it needs the
  accounts and friends files first and must be re-run after re-running those (it replaces three of their functions).
- **Locked accounts are enforced by a trigger on `hive_sessions`** (no new session for a locked account, whatever
  function asks) plus replaced `hive__session_user` / `hive__need_user` (existing sessions refused with a clear
  message) and `hive_recover_vault` (refuses once the code is right). Locking also deletes every session. So even if
  someone re-runs the older accounts files and forgets this one, a locked account still can't get in; only the
  message gets less clear. The lock is reported only after the password or code checks out, so guessers learn
  nothing new.
- **Rename keeps the session and the vault key**: the browser unwraps the vault key with the old password keys and
  seals it under the new ones, so the identity, server list and settings stay readable; nothing has to be
  re-uploaded. Only a vault that can't be opened (which a wrong password also looks like) gets a new empty one,
  like a recovery; with a wrong password the database refuses the whole change anyway.
- **Old names are held for 30 days** for their owner (`hive_name_holds`, checked by a trigger on sign-up and rename),
  so nobody can grab a name right after a rename and pose as that person to friends who knew it. The 5-per-30-days
  limit stops one account from holding many names. Taking back an own old name is always allowed.
- **Admin token checks return errors as JSON, never raise**, so the wrong-token counter survives. One shared counter:
  10 wrong in a row lock every admin function for 15 minutes, and while locked nothing is checked at all (a right
  token is refused too), otherwise guessing could carry on. The page checks the token once (`hive_admin_check`)
  before loading anything else, so one bad token costs one count, not four.
- **No RPC adds admin tokens.** Revoking one is possible from the page. The SQL line's label is reduced to letters,
  digits, space, dot, dash and underscore, so a pasted line can't carry anything else.
- **The admin token lives in the tab by default** (sessionStorage), because Hive shares the 1vogada.github.io
  origin's localStorage with every other Pages site of the account. Remembering it on the device is a switch, off
  by default (never decided for the user); in a guest tab it can't be turned on.
- **Delete holds no name** (unlike rename): Ivo deleting junk accounts likely wants the names free.
- **Loading admin.js** is one small function (`loadAdminJs`) so the `speedload` branch's generic `hiveLoad(name)`
  can replace it at merge. admin.js brings its own CSS (inline `<style>`), so `style.css` is untouched.
- app.js changes are new functions next to the account code plus one-line hooks (demo backend, the account dialog's
  new "rename" mode, the Username row, the Admin row, two settings-search entries, one account-menu item).

## Code map

- `setup-admin.sql`: columns `hive_users.disabled`, `disabled_at`; tables `hive_name_holds`, `hive_admin_tokens`,
  `hive_admin_guard`, `hive_admin_log`; triggers `hive_name_guard` (reserved + held names), `hive_session_guard`
  (locked accounts); replaced `hive__session_user`, `hive__need_user`, `hive_recover_vault`; `hive_change_username`;
  internal `hive__admin` (token check + guard), `hive__admin_log`; admin RPCs `hive_admin_check`,
  `hive_admin_accounts`, `hive_admin_set_locked`, `hive_admin_signout`, `hive_admin_delete`, `hive_admin_audit`,
  `hive_admin_tokens`, `hive_admin_revoke_token`.
- `app.js`, after `demoAccountRpc`: `ACCOUNT_LOCKED`, `RESERVED_NAMES`, `demoNameGuard`, `demoAdminRpc` (demo
  stand-in for everything in setup-admin.sql), `demoAdminAddToken` (demo stand-in for pasting the SQL line).
  Small hooks inside `demoAccountRpc` (locked sessions, name guard on sign-up, recovery refusal, dispatch).
- `app.js`, after `accountDialog`: `renameAccount` (derives keys, calls `hive_change_username`, updates
  `account.user`, `hive-session-user`, the identity's owner, drops `hive-dir-pub`), `renameSubmit` (the form),
  `loadAdminJs`, `openAdmin`, `usAdminRow`. `accountDialog` has a new mode `"rename"`.
- `app.js`, settings: `usAccount` (Username row button, `usAdminRow` call), `US_FIND` (two entries),
  `accountMenuItems` (one item).
- `admin.js`: the page (`window.hiveAdmin.open`), `sqlLine`, `cleanLabel`, `tokenStore` (tab / remembered storage,
  `rememberRow` draws the switch).
- `app.js`: `adminTokenTidy` (called first in `accountBoot`): moves an older build's localStorage token into the tab.
- `tools/admin.test.mjs`: tests (below). `README.md`: Setup step 14, Accounts (Change username), Admin tools,
  Security model line, Files.

## Formats

- RPC `hive_change_username(p_token, p_old_auth, p_new_username, p_new_auth, p_new_rc_auth, p_vault)` →
  `{ok: true, username}` or `{error}`; auth values are 64 lowercase hex characters derived in the browser with the
  NEW username as salt (`hive/v2/<name>`, `hive/v2-rc/<name>`); `p_vault` is required.
- Admin RPCs all take `p_admin` (64 hex characters) first and return `{error}` when it isn't accepted.
  `hive_admin_accounts(p_admin, p_search, p_offset, p_limit)` → `{total, accounts: [{username, created_at,
  last_sign_in, sessions, disabled, disabled_at, locked_until, kdf, in_directory, former: [..]}]}`;
  `hive_admin_set_locked(p_admin, p_username, p_locked)`; `hive_admin_signout(p_admin, p_username)`;
  `hive_admin_delete(p_admin, p_username, p_confirm)`; `hive_admin_audit(p_admin, p_before, p_limit)` →
  `{entries: [{id, at, who, action, target, detail}]}`; `hive_admin_tokens(p_admin)`;
  `hive_admin_revoke_token(p_admin, p_id)`; `hive_admin_check(p_admin)` → `{ok, who}`.
- The SQL line: `insert into public.hive_admin_tokens (token_hash, label) values ('<sha-256 hex of the token>',
  '<label>') on conflict (token_hash) do nothing;`
- Browser storage: sessionStorage `hive-admin-token` (the token, this tab only, the default); localStorage
  `hive-admin-remember` = "1" and `hive-admin-token` only while Remember is on (both with the `?demo=<name>` prefix
  in demo tabs). Demo: `hive-demo-accounts` gains
  `holds` and `admin` {tokens (hashes), guard, log}; `hive-demo-noadmin` = "1" plays a database without the file.

## Tests

- `node tools/admin.test.mjs` (new): 169 / 169 passed. Change username end to end with the real key derivation (PBKDF2,
  vault, recovery code) against the demo backend; rename rules; locked accounts; admin token guard; every admin
  function; setup-admin.sql read as text (search_path, security definer, grants, RLS, no dynamic SQL, token check
  first, reserved names and messages equal to app.js); admin.js parses, SQL line can't be broken out of; where the
  token is kept (per tab by default, Remember on / off, Forget, an older build's localStorage copy moved, also by
  app.js at start).
- `node mcp/test.mjs --offline`: 426 / 426. `node tools/claude-bot.test.mjs`: 252 / 252.
  `node tools/jira-bot.test.mjs`: 104 / 104. `node tools/demo-users.test.mjs`: 42 / 42.
  `node tools/theme-codes.test.mjs`: 606 435 / 606 435 checks. `node plugins/tests/check-sandbox.mjs`: ok.
- **Not tested:** the SQL never ran anywhere (Ivo runs it); nothing was clicked in a browser (no demo tab, no
  phone width check by eye); the account dialog's rename mode, the Settings rows, the admin page drawing and
  its confirm steps were only checked for syntax and by reading.

## Security review (as an attacker with the publishable key)

| Threat | How it is handled |
| --- | --- |
| Calling admin functions without a token | Every admin RPC checks the token's SHA-256 against `hive_admin_tokens` first and returns an error otherwise. The token check helper itself can't be called. |
| Guessing an admin token | 256 random bits; 10 wrong in a row (shared by everyone) lock all admin functions for 15 minutes, during which nothing is checked. Malformed and unknown tokens get the same answer and both count. |
| Reading tokens, the log or name holds through the REST API | New tables have RLS on, no policies, and all rights revoked from public, anon and authenticated. Only `security definer` functions with an empty `search_path` touch them. |
| Adding an admin token through the API | No function inserts into `hive_admin_tokens`; only the SQL editor can. |
| SQL injection | No dynamic SQL; every input is a bound value (search uses `strpos`, not `LIKE`). The browser-made SQL line strips the label to safe characters. |
| A normal session locking, signing out or deleting accounts | Those functions only take an admin token; a session token is not one (tested). |
| Taking over another account or a reserved name by renaming | The unique username index, a trigger refusing reserved names and other people's held names, and the same lowercase 3-24 character rule as sign-up. Renaming needs the current password. |
| Using rename to guess passwords faster than sign-in | It needs a valid session, costs the same bcrypt check, and counts on the same counter as sign-in (10 wrong lock the account for 15 minutes, for sign-in too). |
| A stolen session renaming the account | Needs the current password as well. |
| Name squatting with renames | Each rename holds one old name; at most 5 renames per 30 days per account. |
| Posing as someone under their old name | Old names are held 30 days for their owner. After that, as with any reused name, friends see a different safety number (cards are signed by the identity key). |
| A locked account getting back in | Locking deletes all sessions; a trigger refuses any new session; session checks and recovery refuse it. |
| Learning whether an account is locked | Only told after a correct password or recovery code. |
| Admin token read by another site on the shared 1vogada.github.io origin | Kept in the tab's sessionStorage by default, which other tabs and sites can't read. Only with "Remember" switched on (off by default) is it in localStorage, which they can. Revoke it on the page or in SQL. |
| Anyone blocking the admin page | The shared lockout can be set off by anyone sending wrong tokens; it blocks only the admin tools, never accounts, and one SQL line ends it early. Accepted trade-off of a shared counter. |

- Security finding (where the admin token is kept): **fixed: per-tab by default, remember is opt-in.** First
  version kept it in localStorage, which every 1vogada.github.io site shares. Now: this tab's sessionStorage only;
  localStorage only while "Remember the admin token on this device" is on; turning it off or Forget clears both; a
  copy an older build left in localStorage moves into the tab at app start.
- **Risk that remains with Remember on:** the token sits in this origin's localStorage, so a script running on any
  other 1vogada.github.io site (a bug or a compromised dependency there), or anyone with access to this browser
  profile, can read it and use the admin tools (list, lock, sign out, delete accounts) until it is revoked. With it
  off, the same is true only for a script running inside the Hive tab itself, for as long as that tab is open.

## Known limits and risks

- `last_sign_in` is the newest session still stored (sessions expire after 90 days, the newest 20 per account are
  kept), so it can be empty for an old account. There is no "last activity".
- A locked account's friend-directory card stays findable (unlocking needs no re-publish). Friend requests to it
  just wait.
- A friend who added you by your old username may keep showing it as your label until your profile name replaces
  it; friendships and DMs are keyed to the identity, so they keep working.
- Another device that had a different identity under the old username: after signing in with the new name that
  identity counts as another account's, so its roles don't move over automatically (rare: devices normally share
  the account identity).
- If `setup-accounts.sql` / `-v2.sql` are re-run after this file, locked accounts get the plain "signed out" message
  until `setup-admin.sql` runs again (they still can't get in).
- A deleted account's name is free at once.
- Merge with `speedload`: if `accountDialog` or the settings page code moves to a lazy file there, the hooks above
  (rename mode, Username row, Admin row, search entries) move with it; `loadAdminJs` can become `hiveLoad("admin")`.

## Follow-ups

1. Ivo runs `setup-admin.sql`, makes his token, pastes the line (below).
2. Main session: check by eye in a demo tab and at phone width: Change username (code step), the admin page (make
   a demo token, Add it to the demo database, lock / unlock / sign out / delete, log), settings search "admin" and
   "username".
3. Longer term: give Hive its own origin (HANDOFF section 5, item 5), then Remember stops sharing storage with
   other sites.

## Ivo must do

1. In Supabase > SQL Editor run `setup-admin.sql` (after the 13 existing files). Check: `select count(*) from
   public.hive_admin_guard;` gives 1.
2. In Hive: ⚙ Settings > My Account > Admin > Open admin page > give it a name > **Make an admin token**. Copy the
   token to your password manager: by default only that tab keeps it, so you paste it again after closing the tab
   (or turn on "Remember the admin token on this device" on a device you trust).
3. Copy the SQL line the page shows (it holds only the hash), paste it into Supabase > SQL Editor and Run. Then
   press **Done: check the token** on the admin page.
4. Whenever you re-run `setup-accounts.sql` or `setup-accounts-v2.sql`, run `setup-admin.sql` again after them.

## Addendum (22 Nov, after the merge): the admin page is a lazy part now

- **What was wrong:** after admintools and speedload were merged, Settings > My Account > Admin > Open admin page
  showed the toast "mkEl is not defined" (found by eye in a `?demo=ivo` tab). `admin.js` was a plain script that used
  app.js's helpers (`mkEl`, `accountRpc`, `toast`, `copy`, `confirmBox`, `ask`, `hex`, `enc`, `DEMO`, `GUEST`,
  `demoAdminAddToken`, `userKey`) as if they were globals, but app.js is one closure: none of them is global.
  `tools/admin.test.mjs` ran admin.js in a sandbox that only had `userKey` and only called the pure helpers, so it never
  reached the page code.
- **Now:** the page is `parts/admin.js`, a lazy part like the others (app.js "lazy parts", README "Startup: lazy parts
  and the loading screen"). It takes every app.js name it uses from `H` (app.js `partScope`); `openAdmin` opens it with
  `hiveLoad("admin")`, which shows "Loading the admin page…" after 0.3 s and, if the file can't be loaded, says so with
  Try again / Close (that replaces `loadAdminJs` and its toasts). In demo mode `window.hiveAdmin` is set once the page
  was opened (the test handle). The root `admin.js` is gone. Code changes inside the page: the IIFE became the part's
  function (dedented by two spaces), it uses app.js's identical `sha256hex` instead of its own copy, and its page size
  constant is `ADM_PAGE` (it shared the name `PAGE` with app.js).
- **Why the tests missed it, and what catches it now:** `tools/parts.test.mjs` checks every part: each free name a part
  uses must be its own, taken from `H`, or a real browser / language global; a missing `mkEl` (or a typo) fails it.
  `tools/admin.test.mjs` loads `parts/admin.js` through `hivePart` and checks that app.js opens it with
  `hiveLoad("admin")` and that no root `admin.js` is left.
- **Not tested:** the page in a browser (no browser in this follow-up); check it by eye in a `?demo=` tab.
- Commit: `f83dae8` on `speedload`.

## Commits

- `33ce21b` setup-admin.sql: Change username, reserved and held names, locked accounts, admin tokens (hashes only), admin RPCs and audit log
- `6969618` app.js: Change username (account dialog rename mode, new recovery code), demo backend for setup-admin.sql, admin page loader and Settings hooks
- `405abab` admin.js: admin page (accounts, lock, sign out, delete, tokens, audit log), make-a-token with the SQL line
- `25fb94a` tools/admin.test.mjs: rename, locked accounts, admin rules, SQL lint, admin.js checks
- `2aad8b7` README: setup-admin.sql in Setup, Change username, Admin tools section
- `39c8c9f` Report: Admin tools and Change username
- `d25571f` Admin token per tab by default; Remember on this device is an opt-in switch (follow-up)
- Worktree: `.claude/worktrees/agent-a913dbfad2ae5e43a` of the Desktop hive clone, pushed: no, uncommitted files: none.
