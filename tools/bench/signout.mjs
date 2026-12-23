// tools/bench/signout.mjs: what stays on a computer after signing out, new passwords, and notes bound to their row.
//   - easy passwords are refused when an account is made
//   - signing out with "Remove everything from this device too" leaves no key, server or note behind, and signing in
//     again brings the identity, the server and the notes back
//   - a note's stored body put in another note's row doesn't open there; a note from before that (v1) still opens
//
//   NODE_PATH=<node_modules with playwright> node tools/bench/signout.mjs <hive url>
//   Demo mode only, about 20 s. Exit code 1 if something fails.
import { launch, context, open, settle, realErrors } from "./env.mjs";

const URL_ = process.argv[2];
if (!URL_) { console.error("usage: node tools/bench/signout.mjs <hive url>"); process.exit(2); }
const errors = [], PW = "correct horse 1";
let bad = 0;
const check = (name, ok, got) => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ": " + JSON.stringify(got)}`); };
const browser = await launch();
const ctx = await context(browser, { errors, users: ["dana"] });
const p = (await open(ctx, URL_, "dana")).page;
await settle(p);
await p.evaluate(async () => { hiveGov.setName("Dana"); await hiveGov.createServer("Home"); for (const d of document.querySelectorAll("dialog[open]")) d.close(); });

const fill = async (mode, user, pw) => {
  await p.evaluate((m) => { hiveTest.accountDialog(m); }, mode);
  const f = p.locator("#dlgAccount input");
  await f.first().waitFor();
  await p.waitForTimeout(450); // (a click where the last one was, right after a window came up, is taken for the second half of a double click: kit/float.js)
  await f.nth(0).fill(user);
  for (let i = 1, n = await f.count(); i < n; i++) await f.nth(i).fill(pw);
  await p.locator("#dlgAccount button[type=submit]").click();
};
for (const pw of ["short 1", "P@ssw0rd123", "danadana1", "1234567890"]) {
  await fill("signup", "danadana", pw);
  const err = await p.locator("#dlgAccount .fm-field.bad .fm-hint").textContent();
  check(`"${pw}" is refused`, /password/i.test(err), err);
}
await fill("signup", "danadana", PW);
await p.locator("#accSaved").check({ timeout: 20000 });
await p.getByRole("button", { name: "Done" }).click();
await p.waitForTimeout(3500); // the identity and the server list go to the account

// notes: two by hand, their bodies swapped in the database, and one sealed the old way
const notes = await p.evaluate(async () => {
  const T = hiveTest, put = (id, b) => T.accountRpc("hive_note_put", { p_token: T.account.token, p_id: id, p_body: b });
  const seal = (aad, t) => hiveGov.seal(T.idVault.key, aad, { v: 1, t });
  const [a, b, c] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  await put(a, await seal("hive/note/v2|" + a, "first")); await put(b, await seal("hive/note/v2|" + a, "moved here")); await put(c, await seal("hive/note/v1", "old one"));
  await hiveNotes.notesLoad(true);
  const t = (id) => (hiveNotes.NV.rows.get(id) || {}).t;
  return { a: t(a), b: t(b), c: t(c) };
});
check("a note opens in its own row", notes.a === "first", notes);
check("a note's body in another row doesn't open", notes.b == null, notes);
check("a note from before still opens", notes.c === "old one", notes);

const uid = await p.evaluate(() => hiveDm.ID.uid);
await p.evaluate(() => hiveSettings.openUserSettings("account"));
await p.getByRole("button", { name: "Sign out…", exact: true }).click();
await p.locator("#logoutAll").check();
await p.evaluate(() => { window.__before = true; });
await p.locator("#dlgConfirmOk").click();
await p.waitForFunction(() => !window.__before && window.hiveTest && window.hiveGov, null, { timeout: 30000 });
await settle(p);
const left = await p.evaluate((uid) => { // (the new start makes a new identity; hive-demo-* is the demo's database)
  const out = [];
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith("hive-as-dana:") && /servers$|session|vault-key|hive-keys-|hive-me-|social$|draft/.test(k)) { const v = localStorage.getItem(k); if (v && !/^(\[\]|\{\})$/.test(v) && !(k.endsWith("social") && v.length < 40)) out.push(k); } }
  return { out, same: hiveDm.ID.uid === uid, servers: hiveGov.S.servers.size };
}, uid);
check("signed out with everything removed: nothing of it is left", !left.out.length && !left.same && !left.servers, left);

await p.evaluate(() => { for (const d of document.querySelectorAll("dialog[open]")) d.close(); window.__before = true; });
await fill("signin", "danadana", PW);
await p.waitForFunction((uid) => window.hiveDm && window.hiveDm.ID.uid === uid && window.hiveGov.S.servers.size === 1, uid, { timeout: 30000 }).catch(() => {});
const back = await p.evaluate(async () => { await hiveNotes.notesLoad(true); return { uid: hiveDm.ID.uid, servers: [...hiveGov.S.servers.values()].map((s) => s.name), notes: [...hiveNotes.NV.rows.values()].filter((r) => r.t != null).length }; });
check("signing in again brings it all back", back.uid === uid && back.servers.join() === "Home" && back.notes === 2, back);
await browser.close();
const errs = realErrors(errors);
if (errs.length) { bad++; console.log("page errors:", errs.slice(0, 10)); }
process.exitCode = bad ? 1 : 0;
