#!/usr/bin/env node
// Offline tests for Change username and the admin tools (setup-admin.sql, parts/admin.js, app.js). No database, no browser:
// app.js's own code is sliced out (the demo account backend demoAccountRpc + demoAdminRpc, accountRpc, the account
// keys and the vault, renameAccount) and run against an in-memory localStorage, like the other tests do.
//
//   node tools/admin.test.mjs
//
// It checks:
//  - Change username with the browser's real key derivation: the new name signs in with the same password and opens
//    the same vault, the new recovery code works and the old one doesn't, the old name no longer signs in, other
//    sessions are signed out, this device follows (session user, identity owner, directory card dropped), saved data moves
//  - rename rules: wrong password counted (10 in a row lock the account, also for sign-in), taken, reserved, held old
//    names (only their owner may take them back), bad names, same name, no vault, signed out, old sign-in, 5 per 30 days
//  - locked accounts: no sign-in, recovery or session ("locked by the person who runs this Hive"), unlock gives it back
//  - admin tokens: only hashes stored, wrong tokens counted and 10 in a row lock every admin function (also for a right
//    token), list / search / paging, lock, sign out, delete (typed username), audit log, token list and revoke
//  - setup-admin.sql read as text: search_path and security definer on every function, grants only on the public
//    functions, RLS and no grants on its tables, no dynamic SQL, every admin function checks the token first and returns
//    (doesn't raise) its error, nothing callable adds an admin token, reserved names and messages match app.js
//  - parts/admin.js (a lazy part, app.js "lazy parts") parses, app.js opens it with hiveLoad("admin"), and its SQL line
//    holds only the hash and a label that can't leave its quotes
//  - the admin token is kept in this tab (sessionStorage) unless "Remember" is on; Remember off and Forget clear both
//    stores; an older build's localStorage copy moves into the tab (in parts/admin.js and at app start)
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
let passed = 0, failed = 0;
function check(name, ok, detail = "") {
  if (ok) { passed++; console.log("  ok   " + name); }
  else { failed++; console.log("  FAIL " + name + (detail ? "  -> " + (typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 600) : "")); }
}
const section = (t) => console.log("\n" + t);
async function rejects(p) { try { await p; return null; } catch (e) { return e; } }

// ---------- app.js's code ----------
const appSrc = readFileSync(join(root, "app.js"), "utf8").replace(/\r\n/g, "\n");
const sqlSrc = readFileSync(join(root, "setup-admin.sql"), "utf8").replace(/\r\n/g, "\n");
function between(src, from, to) {
  const a = src.indexOf(from), b = src.indexOf(to, a + 1);
  if (a < 0 || b < 0) throw new Error("app.js changed: can't find " + from);
  return src.slice(a, b);
}
const mem = new Map();
const localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
const account = { token: "", user: "", clear() { this.token = ""; this.user = ""; } };
const idVault = { raw: null, id: "", opened: 0, async open(raw) { this.raw = raw; this.id = await app.vaultIdOf(raw); this.opened++; } };
const body = [
  "const { localStorage, account, idVault } = ctx;",
  "const setTimeout = (f) => f();", // the demo backend's 120 ms pause
  "const enc = new TextEncoder(), dec = new TextDecoder(), DEMO = true;",
  "const store = { get: (k) => localStorage.getItem(k), set: (k, v) => localStorage.setItem(k, v), del: (k) => localStorage.removeItem(k), json(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } } };",
  "const getSb = () => { throw new Error('no database in tests'); }, resetRecheck = () => {};",
  between(appSrc, "function b64u(bytes)", "const rand ="),
  between(appSrc, "async function seal(key, aad, obj, zip = false)", "// --- long messages"),
  between(appSrc, "async function accountRpc(fn, args)", "// Demo stand-in for setup-accounts.sql"),
  between(appSrc, "async function demoAccountRpc(fn, a)", "// ---------- Your identity on every device"),
  between(appSrc, "const KDF_ROUNDS = 600000;", "const idVault = {"),
  between(appSrc, "const renameMissing =", "// accountDialog's \"rename\" form"),
  "return { accountRpc, demoAccountRpc, demoAdminAddToken, renameAccount, pwKeys, rcKeys, wrapVault, unwrapVault, vaultIdOf, newRecoveryCode, hex, RESERVED_NAMES, ACCOUNT_LOCKED };",
].join("\n");
const app = new Function("ctx", body)({ localStorage, account, idVault });
const rpc = app.accountRpc;
const sha = async (s) => app.hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
const randHex = () => app.hex(crypto.getRandomValues(new Uint8Array(32)));
const db = () => JSON.parse(mem.get("hive-demo-accounts") || "{}");
const putDb = (d) => mem.set("hive-demo-accounts", JSON.stringify(d));
const dirDb = () => JSON.parse(mem.get("hive-demo-dir") || "{}");

// an account made the way the browser makes it (real PBKDF2), returns what the browser would keep
async function signup(user, pw) {
  const rc = app.newRecoveryCode();
  const [pk, rk] = await Promise.all([app.pwKeys(user, pw), app.rcKeys(user, rc)]);
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const r = await rpc("hive_signup_v2", { p_username: user, p_auth: pk.auth, p_rc_auth: rk.auth, p_vault: await app.wrapVault(raw, pk.vault, rk.vault) });
  return { token: r.token, rc, raw };
}
async function login(user, pw) {
  const pk = await app.pwKeys(user, pw);
  const r = await rpc("hive_login", { p_username: user, p_password: pk.auth });
  const v = await rpc("hive_get", { p_token: r.token, p_key: "vault" });
  return { token: r.token, raw: await app.unwrapVault(v, pk.vault, "pw") };
}
// cheap accounts for rule checks: a fixed "auth" instead of a derived one (the backend can't tell)
const AUTH = "a".repeat(64), AUTH2 = "b".repeat(64);
const VAULT = { v: 1, id: "x", pw: { iv: "i", ct: "c" }, rc: { iv: "i", ct: "c" } };
async function quick(user) { return (await rpc("hive_signup_v2", { p_username: user, p_auth: AUTH, p_rc_auth: AUTH, p_vault: VAULT })).token; }
const rename = (token, to, old = AUTH, vault = VAULT) => rpc("hive_change_username", { p_token: token, p_old_auth: old, p_new_username: to, p_new_auth: AUTH, p_new_rc_auth: AUTH, p_vault: vault });
const same = (a, b) => !!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]);

section("Change username, with the browser's key derivation");
{
  const pw = "correct horse 1";
  const a = await signup("alice", pw);
  const second = await login("alice", pw);
  await rpc("hive_set", { p_token: a.token, p_key: "identity", p_value: { v: 1, vid: "x", iv: "i", ct: "c" } });
  mem.set("hive-dir-pub", "alice|uid|ek|true");
  mem.set("hive-identity", JSON.stringify({ v: 1, priv: {}, pub: {}, acct: "alice" }));
  mem.set("hive-demo-dir", JSON.stringify({ dir: { alice: { card: { u: "alice" }, open: true } }, look: { alice: [Date.now()] } }));
  Object.assign(account, { token: a.token, user: "alice" });
  await idVault.open(a.raw);
  const opened = idVault.opened;
  const r = await app.renameAccount(pw, "alice2");
  check("returns the new username and a new recovery code", r.username === "alice2" && /^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/.test(r.code) && r.code !== a.rc);
  check("this device follows: session user", account.user === "alice2" && mem.get("hive-session-user") === "alice2");
  check("this device follows: the identity is the renamed account's", JSON.parse(mem.get("hive-identity")).acct === "alice2");
  check("the directory card is dropped here (published again under the new name)", !mem.has("hive-dir-pub"));
  check("the same vault key: nothing to reopen", idVault.opened === opened && same(idVault.raw, a.raw));
  check("this session stays signed in, as the new name", (await rpc("hive_whoami", { p_token: a.token }))?.username === "alice2");
  check("the other session is signed out", (await rpc("hive_whoami", { p_token: second.token })) === null);
  const back = await login("alice2", pw);
  check("the new name signs in with the same password and opens the same vault", same(back.raw, a.raw));
  const e1 = await rejects(login("alice", pw));
  check("the old name doesn't sign in", e1 && e1.message === "Wrong username or password.", e1 && e1.message);
  const nrc = await app.rcKeys("alice2", r.code);
  const rv = await rpc("hive_recover_vault", { p_username: "alice2", p_rc_auth: nrc.auth });
  check("the new recovery code opens the vault", same(await app.unwrapVault(rv.vault, nrc.vault, "rc"), a.raw));
  const orc = await app.rcKeys("alice2", a.rc);
  const e2 = await rejects(rpc("hive_recover_vault", { p_username: "alice2", p_rc_auth: orc.auth }));
  check("the old recovery code no longer works", e2 && e2.message === "Wrong username or recovery code.", e2 && e2.message);
  check("saved data moved with the account", (await rpc("hive_get", { p_token: a.token, p_key: "identity" }))?.ct === "c");
  const d = dirDb();
  check("the old directory card is gone, the lookup count moved", !d.dir.alice && !d.dir.alice2 && d.look.alice2?.length === 1 && !d.look.alice);
  const e3 = await rejects(app.renameAccount("wrong password!", "alice3"));
  check("wrong password: refused, nothing changes", e3 && e3.message === "The current password is wrong." && account.user === "alice2", e3 && e3.message);
  check("its old name is held: nobody else can sign up as alice", (await rejects(quick("alice")))?.message === "That username is taken.");
  const r2 = await app.renameAccount(pw, "alice");
  check("but its owner can take it back", r2.username === "alice" && (await rpc("hive_whoami", { p_token: a.token }))?.username === "alice");
  check("and then alice2 is held for it", (await rejects(quick("alice2")))?.message === "That username is taken.");
  check("the demo's missing-SQL switch reads as setup needed", await (async () => {
    localStorage.setItem("hive-demo-noadmin", "1");
    const e = await rejects(app.renameAccount(pw, "alice9"));
    localStorage.removeItem("hive-demo-noadmin");
    return e && /setup-admin\.sql/.test(e.message);
  })());
}

section("rename rules");
{
  const t = await quick("carol");
  await quick("dave");
  check("bad name", (await rejects(rename(t, "A B")))?.message.startsWith("Usernames are 3 to 24 characters"));
  check("too short", (await rejects(rename(t, "ab")))?.message.startsWith("Usernames are 3 to 24 characters"));
  check("taken", (await rejects(rename(t, "dave")))?.message === "That username is taken.");
  check("taken, other case and spaces", (await rejects(rename(t, "  DAVE ")))?.message === "That username is taken.");
  for (const n of ["admin", "hive", "root", "support"]) check("reserved: " + n, (await rejects(rename(t, n)))?.message === "That username is reserved. Please pick another one.");
  check("reserved for sign-up too", (await rejects(quick("moderator")))?.message === "That username is reserved. Please pick another one.");
  check("same name", (await rejects(rename(t, "carol")))?.message === "That is already your username.");
  check("no vault", (await rejects(rename(t, "carol2", AUTH, null)))?.message === "Bad vault.");
  check("bad new auth", (await rejects(rpc("hive_change_username", { p_token: t, p_old_auth: AUTH, p_new_username: "carol2", p_new_auth: "x", p_new_rc_auth: AUTH, p_vault: VAULT })))?.message.includes("newest version"));
  const so = await rejects(rename("f".repeat(64), "carol2"));
  check("signed out", so && so.code === "28000");
  // an old (version 1) account
  const v1 = await rpc("hive_signup", { p_username: "olduser", p_password: "password123" });
  check("old sign-in accounts are refused", (await rejects(rename(v1.token, "olduser2", "password123")))?.message.startsWith("This account still uses the old sign-in"));
  // wrong passwords count, like sign-in
  let last;
  for (let i = 0; i < 9; i++) last = await rejects(rename(t, "carol2", AUTH2));
  check("9 wrong passwords: each says so", last?.message === "The current password is wrong.");
  last = await rejects(rename(t, "carol2", AUTH2));
  check("the 10th locks the account for 15 minutes", last?.message === "Too many wrong tries. This account is locked for 15 minutes.");
  check("then even the right password is refused", (await rejects(rename(t, "carol2")))?.message.startsWith("Too many wrong tries. This account is locked"));
  check("and sign-in is locked too (same counter)", (await rejects(rpc("hive_login", { p_username: "carol", p_password: AUTH })))?.message.startsWith("Too many wrong tries"));
  const d = db(); d.users.carol.locked_until = 0; d.users.carol.failed = 0; putDb(d); // 15 minutes later
  // 5 renames per 30 days
  const e = await quick("erin");
  let name = "erin";
  for (let i = 1; i <= 5; i++) { const r = await rename(e, "erin" + i); name = r.username; }
  check("5 renames work", name === "erin5");
  check("the 6th within 30 days is refused", (await rejects(rename(e, "erin6")))?.message === "You changed your username 5 times in the last 30 days. Please try again later.");
  check("taking back an own old name doesn't count as a new one", (await rename(e, "erin1")).username === "erin1");
  const d2 = db(); for (const h of Object.values(d2.holds)) h.until = Date.now() - 1; putDb(d2); // 30 days later
  check("after 30 days the old names are free again", (await quick("erin3")) && (await rename(e, "erin7")).username === "erin7");
}

section("admin tokens and the guard");
const tokA = randHex(), tokB = randHex();
{
  const e = await rejects(rpc("hive_admin_check", { p_admin: tokA }));
  check("no tokens yet: refused", e?.message === "That admin token was not accepted.");
  app.demoAdminAddToken(await sha(tokA), "laptop");
  app.demoAdminAddToken(await sha(tokA), "twice"); // on conflict do nothing
  const d = db();
  check("only the SHA-256 is stored, once", d.admin.tokens.length === 1 && d.admin.tokens[0].hash === await sha(tokA) && !JSON.stringify(d).includes(tokA));
  check("a right token is accepted (and resets the count)", (await rpc("hive_admin_check", { p_admin: tokA })).who === (await sha(tokA)).slice(0, 8) && db().admin.guard.failed === 0);
  let last;
  for (let i = 0; i < 9; i++) last = await rejects(rpc("hive_admin_check", { p_admin: i % 2 ? randHex() : "not even hex" }));
  check("9 wrong tokens (malformed or unknown, same answer)", last?.message === "That admin token was not accepted." && db().admin.guard.failed === 9);
  last = await rejects(rpc("hive_admin_accounts", { p_admin: randHex(), p_search: "", p_offset: 0, p_limit: 10 }));
  check("the 10th locks every admin function", last?.message === "Too many wrong admin tokens. The admin tools are locked for 15 minutes.");
  check("also for the right token while locked", (await rejects(rpc("hive_admin_check", { p_admin: tokA })))?.message.startsWith("Too many wrong admin tokens. The admin tools are locked for"));
  check("the lockout is in the audit log", db().admin.log.some((x) => x.who === "guard" && x.action === "lockout"));
  const d2 = db(); d2.admin.guard.until = 0; putDb(d2); // 15 minutes later
  check("afterwards the right token works again", (await rpc("hive_admin_check", { p_admin: tokA })).ok === true);
}

section("admin: accounts, lock, sign out, delete, log, tokens");
{
  const pw = "bob password";
  const b = await signup("bob", pw);
  const b2 = await login("bob", pw);
  const adm = (fn, args = {}) => rpc(fn, { p_admin: tokA, ...args });
  const all = await adm("hive_admin_accounts", { p_search: "", p_offset: 0, p_limit: 100 });
  const bob = all.accounts.find((x) => x.username === "bob");
  check("list: every account, with sessions and last sign-in", all.total === Object.keys(db().users).length && bob && bob.sessions === 2 && !!bob.last_sign_in && bob.disabled === false && bob.kdf === 2);
  check("list: newest first", all.accounts[0].username === "bob");
  check("list: former names of a renamed account", same(all.accounts.find((x) => x.username === "erin7")?.former, ["erin1"]));
  const s = await adm("hive_admin_accounts", { p_search: "ERIN", p_offset: 0, p_limit: 100 });
  check("search (any case)", s.accounts.length >= 1 && s.accounts.every((x) => x.username.includes("erin")));
  const p1 = await adm("hive_admin_accounts", { p_search: "", p_offset: 0, p_limit: 2 }), p2 = await adm("hive_admin_accounts", { p_search: "", p_offset: 2, p_limit: 2 });
  check("paging", p1.accounts.length === 2 && p2.accounts.length === 2 && p1.accounts[0].username !== p2.accounts[0].username && p1.total === all.total);
  check("limit clamped to 100", (await adm("hive_admin_accounts", { p_search: "", p_offset: 0, p_limit: 5000 })).accounts.length <= 100);

  check("lock needs a yes or no", (await rejects(adm("hive_admin_set_locked", { p_username: "bob", p_locked: "yes" })))?.message === "Lock or unlock?");
  check("unknown account", (await rejects(adm("hive_admin_set_locked", { p_username: "nobody", p_locked: true })))?.message === "No account with that username.");
  const l = await adm("hive_admin_set_locked", { p_username: "BOB", p_locked: true });
  check("lock", l.ok && l.locked === true && l.username === "bob");
  check("locking signs out every session", (await rpc("hive_whoami", { p_token: b.token })) === null && (await rpc("hive_whoami", { p_token: b2.token })) === null);
  const le = await rejects(login("bob", pw));
  check("a locked account can't sign in", le?.message === app.ACCOUNT_LOCKED, le?.message);
  const rk = await app.rcKeys("bob", b.rc);
  check("nor recover (step 1, once the code is right)", (await rejects(rpc("hive_recover_vault", { p_username: "bob", p_rc_auth: rk.auth })))?.message === app.ACCOUNT_LOCKED);
  const nr = await rejects(rpc("hive_recover_v2", { p_username: "bob", p_rc_auth: rk.auth, p_new_auth: AUTH, p_new_rc_auth: AUTH, p_vault: VAULT }));
  check("nor recover (step 2), and nothing changed", nr?.message === app.ACCOUNT_LOCKED && db().users.bob.pass !== await sha("pw:bob:" + AUTH));
  check("a wrong password still says wrong (the lock isn't told to guessers)", (await rejects(rpc("hive_login", { p_username: "bob", p_password: AUTH2 })))?.message === "Wrong username or password.");
  // a session left over (e.g. from before setup-admin.sql): refused with the clear message, and signs this device out
  const d = db(); d.sessions[await sha(b.token)] = { u: "bob", at: Date.now(), exp: Date.now() + 864e5 }; putDb(d);
  Object.assign(account, { token: b.token, user: "bob" });
  const ge = await rejects(rpc("hive_get", { p_token: b.token, p_key: "vault" }));
  check("a locked account's session is refused with the clear message", ge?.code === "28000" && ge.message === app.ACCOUNT_LOCKED && account.token === "");
  check("the list shows it locked", (await adm("hive_admin_accounts", { p_search: "bob", p_offset: 0, p_limit: 10 })).accounts[0].disabled === true);
  await adm("hive_admin_set_locked", { p_username: "bob", p_locked: false });
  const ok = await login("bob", pw);
  check("unlock: sign-in works again", !!ok.token && same(ok.raw, b.raw));

  const so = await adm("hive_admin_signout", { p_username: "bob" });
  check("sign out everywhere", so.sessions >= 1 && (await rpc("hive_whoami", { p_token: ok.token })) === null);
  check("the account still signs in after that", !!(await login("bob", pw)).token);

  mem.set("hive-demo-dir", JSON.stringify({ dir: { bob: { card: { u: "bob" }, open: true } }, look: { bob: [1] } }));
  check("delete needs the username typed", (await rejects(adm("hive_admin_delete", { p_username: "bob", p_confirm: "bo" })))?.message === "Type the username to confirm.");
  check("delete needs a username", (await rejects(adm("hive_admin_delete", { p_username: "", p_confirm: "" })))?.message === "Type the username to confirm.");
  check("delete of an unknown account", (await rejects(adm("hive_admin_delete", { p_username: "nobody", p_confirm: "nobody" })))?.message === "No account with that username.");
  const del = await adm("hive_admin_delete", { p_username: "bob", p_confirm: "Bob " });
  const after = db();
  check("delete: account, sessions and data gone", del.ok && !after.users.bob && !Object.values(after.sessions).some((x) => x.u === "bob") && !after.data.bob);
  check("delete: directory card gone", !dirDb().dir.bob);
  check("delete: the name is free again", !!(await quick("bob")));

  const log = await adm("hive_admin_audit", { p_before: null, p_limit: 50 });
  const acts = log.entries.map((x) => x.action + ":" + (x.target || ""));
  check("audit log, newest first", acts[0] === "delete:bob" && acts.includes("signout:bob") && acts.includes("lock:bob") && acts.includes("unlock:bob"));
  const whoA = (await sha(tokA)).slice(0, 8);
  check("audit log: who = the token hash's first 8 characters", log.entries.filter((x) => x.who !== "guard").every((x) => x.who === whoA));
  const older = await adm("hive_admin_audit", { p_before: log.entries[1].id, p_limit: 1 });
  check("audit log paging", older.entries.length === 1 && older.entries[0].id === log.entries[2].id);

  app.demoAdminAddToken(await sha(tokB), "phone");
  const tl = await adm("hive_admin_tokens");
  check("token list: no full hashes, this device marked", tl.tokens.length === 2 && tl.tokens.every((x) => x.who.length === 8 && !("hash" in x)) && tl.tokens.find((x) => x.mine)?.label === "laptop");
  const phone = tl.tokens.find((x) => x.label === "phone");
  await adm("hive_admin_revoke_token", { p_id: phone.id });
  check("revoked token is refused", (await rejects(rpc("hive_admin_check", { p_admin: tokB })))?.message === "That admin token was not accepted.");
  check("revoking an unknown token", (await rejects(adm("hive_admin_revoke_token", { p_id: 9999 })))?.message === "No such admin token.");
  check("a normal session token is no admin token", (await rejects(rpc("hive_admin_set_locked", { p_admin: ok.token, p_username: "carol", p_locked: true })))?.message === "That admin token was not accepted.");
  check("unknown admin function", (await rejects(adm("hive_admin_nope")))?.code === "PGRST202");
}

section("setup-admin.sql, read as text");
{
  const sql = sqlSrc.replace(/--[^\n]*/g, ""); // without comments
  const fns = [...sql.matchAll(/create or replace function public\.(\w+)\(([^)]*)\)([\s\S]*?)\$\$([\s\S]*?)\$\$;/g)]
    .map((m) => ({ name: m[1], args: m[2], head: m[3], body: m[4] }));
  check("found the functions", fns.length >= 15, fns.map((f) => f.name));
  for (const f of fns) check(`${f.name}: fixed empty search_path`, /set search_path = ''/.test(f.head));
  const publicFns = fns.filter((f) => !f.name.startsWith("hive__"));
  for (const f of publicFns) check(`${f.name}: security definer`, /security definer/.test(f.head));
  for (const f of fns.filter((f) => f.name.startsWith("hive__"))) check(`${f.name}: internal, not security definer`, !/security definer/.test(f.head));
  const block = (kw) => { const m = sql.match(new RegExp(kw + " (?:all|execute) on function([\\s\\S]*?)(?:from|to) ([^;]+);")); return m ? [m[1], m[2]] : ["", ""]; };
  const [revoked, revFrom] = block("revoke"), [granted, grantTo] = block("grant");
  const listed = (s) => [...s.matchAll(/public\.(\w+)\(/g)].map((m) => m[1]);
  check("revoke covers every function, from public, anon and authenticated", fns.every((f) => listed(revoked).includes(f.name)) && /public, anon, authenticated/.test(revFrom));
  check("grant: exactly the public functions, to anon only", same(listed(granted).sort(), publicFns.map((f) => f.name).sort()) && grantTo.trim() === "anon", { granted: listed(granted), publicFns: publicFns.map((f) => f.name) });
  const tables = [...sql.matchAll(/create table if not exists public\.(\w+)/g)].map((m) => m[1]);
  check("new tables: name holds, admin tokens, guard, log", same(tables.sort(), ["hive_admin_guard", "hive_admin_log", "hive_admin_tokens", "hive_name_holds"]));
  for (const t of tables) check(`${t}: RLS on`, sql.includes(`alter table public.${t}`) && new RegExp(`alter table public\\.${t}\\s+enable row level security`).test(sql));
  check("no policies", !/create policy/i.test(sql));
  check("tables: all rights revoked, none granted", tables.every((t) => new RegExp(`revoke all on table[^;]*public\\.${t}`).test(sql)) && !/grant [^;]* on table/i.test(sql));
  check("no dynamic SQL", !/\bexecute\s+(format|'|\$|[a-z_]+\s*\|\|)/i.test(sql.replace(/execute function public\.\w+\(\)/g, "")));
  check("nothing callable adds an admin token", !/insert into public\.hive_admin_tokens/i.test(sql));
  for (const f of fns.filter((f) => f.name.startsWith("hive_admin_"))) {
    check(`${f.name}: checks the admin token first and returns its error`, /^\s*select \* into a from public\.hive__admin\(p_admin\);\s*if a\.err is not null then return json_build_object\('error', a\.err\); end if;/.test(f.body.split(/\bbegin\b/)[1] || "") && /^p_admin text/.test(f.args));
    check(`${f.name}: wrong admin token never raised`, !/raise/.test(f.body.split("end if;")[0]));
  }
  const reserved = sql.match(/new\.username = any \(array\[([^\]]+)\]\)/);
  const sqlNames = reserved ? [...reserved[1].matchAll(/'([^']+)'/g)].map((m) => m[1]).sort() : [];
  check("reserved names match app.js", same(sqlNames, [...app.RESERVED_NAMES].sort()), { sqlNames });
  check("the locked message matches app.js", sqlSrc.split(app.ACCOUNT_LOCKED).length >= 4);
  check("rename: checks the password with the shared failure counter", /hive_change_username[\s\S]*hive__fail\(u\.id, 'The current password is wrong\.'\)/.test(sql));
  check("rename: signs out the other sessions, drops the directory card", /delete from public\.hive_directory where user_id = u\.id;[\s\S]*delete from public\.hive_sessions\s+where user_id = u\.id and token_hash <>/.test(sql));
  check("session trigger refuses locked accounts", /create trigger hive_session_guard before insert on public\.hive_sessions/.test(sql));
  check("name trigger on sign-up and rename", /create trigger hive_name_guard before insert or update of username on public\.hive_users/.test(sql));
  check("header says it's safe to run again", /Safe to run more than once/.test(sqlSrc.slice(0, 600)));
}

section("parts/admin.js");
{
  let ok = true;
  try { execFileSync(process.execPath, ["--check", join(root, "parts", "admin.js")], { stdio: "pipe" }); } catch { ok = false; }
  check("node --check parts/admin.js", ok);
  const src = readFileSync(join(root, "parts", "admin.js"), "utf8");
  const fakeStorage = () => { const m = new Map(); return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
  const ss = fakeStorage(), ls = fakeStorage();
  // the part registers itself with hivePart(name, id, make); make(H) gets the app.js names it takes (only userKey matters here)
  let made = null;
  const ctx = { console, sessionStorage: ss, localStorage: ls, hivePart: (name, id, make) => { if (name === "admin") made = make; } };
  vm.runInNewContext(src, ctx);
  check("parts/admin.js registers as the lazy part \"admin\"", typeof made === "function");
  const A = made({ userKey: (k) => "hive-as-ivo:" + k });
  // where the token lives (the coordinator's follow-up: per tab by default, remember is opt-in)
  const T = A.tokenStore, K = "hive-as-ivo:hive-admin-token", R = "hive-as-ivo:hive-admin-remember", tk = "1".repeat(64), tk2 = "2".repeat(64);
  T.set(tk);
  check("token: kept in this tab only by default", ss.m.get(K) === tk && !ls.m.has(K) && T.get() === tk && !T.remembered());
  T.remember(true);
  check("Remember on: also in localStorage, switch stored", ls.m.get(K) === tk && ls.m.get(R) === "1" && T.remembered());
  ss.m.delete(K);
  check("Remember on: a new tab finds it", T.get() === tk);
  T.set(tk2);
  check("Remember on: a new token goes to both", ss.m.get(K) === tk2 && ls.m.get(K) === tk2);
  T.remember(false);
  check("Remember off: gone from localStorage, still in this tab", !ls.m.has(K) && !ls.m.has(R) && ss.m.get(K) === tk2 && T.get() === tk2);
  T.remember(true); T.forget();
  check("Forget: removed from both stores, switch off", !ss.m.has(K) && !ls.m.has(K) && !ls.m.has(R) && T.get() === "");
  ls.m.set(K, tk);
  check("an older build's localStorage copy moves into this tab", T.get() === tk && ss.m.get(K) === tk && !ls.m.has(K));
  ss.m.set(K, tk2); ls.m.set(K, tk);
  check("this tab's own token wins, the old copy still goes", T.get() === tk2 && !ls.m.has(K));
  T.forget();
  check("the switch is off by default in the page", /checked: !guest && tokenStore\.remembered\(\)/.test(src) && src.includes("Remember the admin token on this device") && src.includes("1vogada.github.io"));
  check("parts/admin.js never uses app.js's store (localStorage) for the token", !/store\.(get|set|del)\(TOKEN_KEY/.test(src));
  // app.js's start-up tidy (adminTokenTidy): the same move before the admin page was ever opened
  const tidy = new Function("localStorage", "sessionStorage", "userKey", between(appSrc, "function adminTokenTidy()", "\n}\n") + "\n}\nreturn adminTokenTidy;");
  const ss2 = fakeStorage(), ls2 = fakeStorage(), uk = (k) => k;
  ls2.m.set("hive-admin-token", tk);
  tidy(ls2, ss2, uk)();
  check("app start: an old localStorage token moves into the tab", ss2.m.get("hive-admin-token") === tk && !ls2.m.has("hive-admin-token"));
  ls2.m.set("hive-admin-token", tk2); ls2.m.set("hive-admin-remember", "1");
  tidy(ls2, ss2, uk)();
  check("app start: a remembered token stays", ls2.m.get("hive-admin-token") === tk2);
  check("app start: the tidy runs in accountBoot", /async function accountBoot\(\) \{\n  adminTokenTidy\(\);/.test(appSrc));
  check("exposes open()", A && typeof A.open === "function");
  const h = "0123456789abcdef".repeat(4);
  check("SQL line: only the hash", A.sqlLine(h, "my laptop") === `insert into public.hive_admin_tokens (token_hash, label) values ('${h}', 'my laptop') on conflict (token_hash) do nothing;`);
  const evil = A.sqlLine(h, "x'); drop table hive_users; --");
  check("SQL line: a label can't leave its quotes", (evil.match(/'/g) || []).length === 4 && !evil.includes(";  --") && evil.endsWith("on conflict (token_hash) do nothing;") && evil.split(";").length === 2);
  check("SQL line: a bad hash is refused", (() => { try { A.sqlLine("abc", "x"); return false; } catch { return true; } })());
  check("empty label becomes admin", A.cleanLabel("") === "admin" && A.cleanLabel("  'é\"  ") === "admin");
  check("no timer polling in parts/admin.js", !/setInterval|setTimeout/.test(src));
  check("app.js opens the admin page through the lazy part loader (hiveLoad(\"admin\"), PARTS)", /await hiveLoad\("admin"\)/.test(appSrc) && /\n  "admin": "[0-9a-f]{10}",\n/.test(appSrc.replace(/\r\n/g, "\n")));
  let gone = false;
  try { readFileSync(join(root, "admin.js")); } catch { gone = true; }
  check("no admin.js left at the repo root (only the part)", gone);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
