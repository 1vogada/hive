// tools/bench/dm-turns.mjs: a 1-on-1 DM's changing keys (src/dm/turns.js). alice (an account, two devices) and bob
// write to each other. What was said before the first turn stays readable, everything after it is out of reach for
// somebody with both identity keys and the whole database, every device reads along, and nothing goes back to the
// first key.
//
//   NODE_PATH=<node_modules with playwright> node tools/bench/dm-turns.mjs <hive url>
//   Demo mode only, about 40 s. Exit code 1 if something fails.
import { launch, context, open, settle, realErrors } from "./env.mjs";

const URL_ = process.argv[2];
if (!URL_) { console.error("usage: node tools/bench/dm-turns.mjs <hive url>"); process.exit(2); }
const errors = [];
const browser = await launch();
const ctx = await context(browser, { errors, users: ["alice", "alice2", "bob"] });
let bad = 0;
const check = (name, ok, got) => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ": " + JSON.stringify(got)}`); };
const wait = async (page, fn, arg, ms = 15000) => { try { await page.waitForFunction(fn, arg, { timeout: ms }); return true; } catch { return false; } };

async function account(page, mode, user, password) {
  await page.evaluate((m) => { hiveTest.accountDialog(m); }, mode);
  const f = page.locator("#dlgAccount input");
  await f.first().waitFor();
  await f.nth(0).fill(user);
  for (let i = 1, n = await f.count(); i < n; i++) await f.nth(i).fill(password);
  await page.locator("#dlgAccount button[type=submit]").click();
  if (mode !== "signup") return;
  await page.locator("#accSaved").check({ timeout: 20000 });
  await page.getByRole("button", { name: "Done" }).click();
}
const start = async (user) => { const p = (await open(ctx, URL_, user)).page; await settle(p); return p; };
let a = await start("alice"), b = await start("bob");
await a.evaluate(() => hiveGov.setName("Alice")); await b.evaluate(() => hiveGov.setName("Bob"));
await account(a, "signup", "alicex", "correct horse 1");
await a.waitForTimeout(2500);

const who = (p) => p.evaluate(() => ({ uid: hiveDm.ID.uid, ek: hiveDm.ID.ek }));
const A = await who(a), B = await who(b);
// the first message goes out before anybody turned (as in a DM from before key turns): alice's care is held back
await a.evaluate(([u, k]) => hiveDm.dmOpenWith(u, { ek: k, n: "Bob" }), [B.uid, B.ek]);
const sid = await a.evaluate((u) => hiveDm.DM.byUid.get(u), B.uid);
const say = (p, t, more = {}) => p.evaluate(async ([id, t, more]) => { const s = hiveGov.S.servers.get(id); await hiveGov.sendEvent(s, s.dm.ch, { k: "msg", t, ...more }); }, [sid, t, more]);
const reads = (p, list, ms) => wait(p, ([id, list]) => { const s = hiveGov.S.servers.get(id); const rows = s && s.dm && s.msgs.get(s.dm.ch); return !!rows && list.every((t) => rows.rows.some((m) => m.t === t)); }, [sid, list], ms);
const missing = (p, list) => p.evaluate(([id, list]) => { const s = hiveGov.S.servers.get(id), r = s.msgs.get(s.dm.ch).rows; return { missing: list.filter((t) => !r.some((m) => m.t === t)), locked: s.locked.map((x) => x.iv) }; }, [sid, list]);
const turned = (p, than = "") => wait(p, ([id, than]) => { const s = hiveGov.S.servers.get(id); return !!(s && s.g.dmk && s.g.dmk.kid && s.g.dmk.kid !== than); }, [sid, than]);
const kid = (p) => p.evaluate((id) => { const g = hiveGov.S.servers.get(id).g.dmk; return g && g.kid; }, sid);
const turn = (p) => p.evaluate((id) => hiveDm.dmkTest().dmkTurn(hiveGov.S.servers.get(id)), sid);
const rowsOf = () => a.evaluate((id) => { const s = hiveGov.S.servers.get(id), room = s.channels.get(s.dm.ch).room; return [id, s.pid].flatMap((x) => JSON.parse(localStorage.getItem("hive-demo-rows-" + x) || "[]")).filter((r) => r.room === room); }, sid);

await say(a, "before the first turn");
check("the first message uses the first key", (await rowsOf()).every((r) => !r.iv.includes(":")), await rowsOf());
await b.evaluate(([u, k]) => hiveDm.dmOpenWith(u, { ek: k, n: "Alice" }), [A.uid, A.ek]);
check("both turn by themselves, to the same key", await turned(a) && await turned(b) && await kid(a) === await kid(b), [await kid(a), await kid(b)]);
await say(a, "one from alice"); await say(b, "one from bob");
check("both read each other and what came before", await reads(a, ["before the first turn", "one from bob"]) && await reads(b, ["before the first turn", "one from alice"]));

// a second device of alice's
let a2 = await start("alice2");
await a2.evaluate(() => { window.__before = true; });
await account(a2, "signin", "alicex", "correct horse 1");
await wait(a2, () => !window.__before && window.hiveDm && window.hiveDm.DM.ready, null, 30000);
check("a new device reads everything", await reads(a2, ["before the first turn", "one from alice", "one from bob"], 30000));
let k0 = await kid(a);
await turn(a2);
check("its turn reaches everybody", await turned(a, k0) && await turned(b, k0) && await kid(a) === await kid(b));
await say(b, "under the second device's key"); await say(a, "alice too");
check("the first device reads it (key from the account)", await reads(a, ["under the second device's key"], 30000));
check("so does everybody else", await reads(b, ["alice too"]) && await reads(a2, ["under the second device's key", "alice too"], 30000));

// everybody turns and writes at about the same moment, three times (150 ms apart: the demo's "database" is one
// localStorage value, and two tabs writing it in the same instant lose a row, which the real one doesn't)
const all = [];
for (let i = 0; i < 3; i++) {
  await Promise.all([a, b, a2].map(async (p, j) => { const t = `rush ${i} ${j}`; all.push(t); await p.waitForTimeout(150 * j); const x = turn(p); await p.waitForTimeout(75); await say(p, t); await x; }));
}
for (const [n, p] of [["alice", a], ["bob", b], ["alice's second device", a2]]) check(`turns at the same moment: ${n} reads all`, await reads(p, all, 20000), await missing(p, all));

// a file, and a disappearing message
const f = await a.evaluate(async (id) => {
  const s = hiveGov.S.servers.get(id), c = s.channels.get(s.dm.ch), path = id + "/" + "f".repeat(20);
  const { iv, data } = await hiveDm.dmkTest().encryptFile(s, path, new TextEncoder().encode("a file"), c.id);
  await s.conn.upload(path, data, "", false);
  await hiveGov.sendEvent(s, c.id, { k: "msg", t: "with a file", f: [{ p: path, iv, name: "x.txt", type: "text/plain", size: 6 }] });
  return iv;
}, sid);
await reads(b, ["with a file"]);
check("a file has its own key and opens", f.startsWith("k") && await b.evaluate(async (id) => {
  const s = hiveGov.S.servers.get(id), m = s.msgs.get(s.dm.ch).rows.find((x) => x.t === "with a file");
  return !!m.files.length && new TextDecoder().decode(await hiveDm.dmkTest().decryptFile(s, m.files[0].p, m.files[0].iv, await s.conn.download(m.files[0].p))) === "a file";
}, sid), f);
await say(a, "soon gone", { exp: Date.now() + 3600e3 });
check("a disappearing message arrives", await reads(b, ["soon gone"]));
const rows = await rowsOf(), gone = rows[rows.length - 1];
check("it is sealed with the key that gets deleted", gone.iv.startsWith("t") && gone.iv.length <= 32, gone.iv);
await a.waitForTimeout(3000);
await a.evaluate(() => hiveDm.dmkTest().dmkSync()); await a.waitForTimeout(500);
const later = await a.evaluate(([id, iv]) => {
  const T = hiveDm.dmkTest(), kid = iv.slice(1, 13), day = 86400e3, d = JSON.parse(JSON.stringify(T.dmkLoad()));
  d[id].e[kid][3] = Date.now(); // its pair ended now
  const at = (days) => T.dmkNorm(d, Date.now() + days * day)[id].e[kid];
  const old = T.dmkNorm(d, Date.now() + 2 * day)[id], own = Object.values(old.o);
  return { d30: !!at(30)[1], d32: !!at(32)[1], stays: !!at(400)[0], merged: !!T.dmkMerge({ [id]: { o: {}, e: { [kid]: [at(32)[0], "", 5, 7] } } }, { [id]: { o: {}, e: { [kid]: [...d[id].e[kid]] } } })[id].e[kid][1], own: own.length, posted: own.every((x) => x[2] > 0) };
}, [sid, gone.iv]);
check("that key goes a month after its turn, a merge doesn't bring it back, and only the newest private key stays", later.d30 && !later.d32 && later.stays && !later.merged && later.own === 1 && later.posted, later);

// somebody with both identity keys (so the DM's first key too) and every row of the database
const spy = await a.evaluate(async ([id, rows, uidB]) => {
  const s = hiveGov.S.servers.get(id), un = (x) => Uint8Array.from(atob(x.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const out = { first: 0, later: 0, closed: 0 };
  for (const r of rows) {
    const plain = !r.iv.includes(":");
    try { await crypto.subtle.decrypt({ name: "AES-GCM", iv: un(r.iv.split(":").pop()), additionalData: new TextEncoder().encode(r.room) }, s.key, un(r.ct)); out[plain ? "first" : "later"]++; } catch { out.closed++; }
  }
  return out;
}, [sid, rows, B.uid]);
check("the identity keys open only what came before the first turn", spy.first === 1 && spy.later === 0 && spy.closed > 10, spy);

// what doesn't count: a key signed by somebody else, or in a server
const why = await a.evaluate(([id, k]) => { const T = hiveDm.dmkTest(), s = hiveGov.S.servers.get(id); return [T.dmKeyWhy(s, { pub: k }, "x".repeat(22)), T.dmKeyWhy(s, { pub: "junk" }, s.me), T.dmKeyWhy({}, { pub: k }, s.me), T.dmKeyWhy(s, { pub: k }, s.me)]; }, [sid, B.ek]);
check("only the two people's own keys count", why[0] && why[1] && why[2] && why[3] === null, why);

// restarts: everything still opens
await a.close(); await b.close(); await a2.close();
a = await start("alice"); b = await start("bob");
const hist = ["before the first turn", "one from alice", "one from bob", "under the second device's key", ...all, "with a file"];
check("after a restart both read the whole history", await reads(a, hist, 30000) && await reads(b, hist, 30000));

// a database that hides the turns: bob goes on with the newest key he had
await b.close();
b = await ctx.newPage();
await b.goto("about:blank");
const hide = await a.evaluate((id) => { const s = hiveGov.S.servers.get(id), key = "hive-demo-rows-" + s.pid, all = localStorage.getItem(key); const cut = s.metaLog.filter((e) => e.m.k === "dm-key").map((e) => e.id); localStorage.setItem(key, JSON.stringify(JSON.parse(all).filter((r) => !cut.includes(r.id)))); return { key, n: cut.length }; }, sid);
b = (await open(ctx, URL_, "bob", { page: b })).page; await settle(b);
await reads(b, ["one from bob"]);
const g0 = await kid(b);
await say(b, "with the turns hidden");
let last = (await rowsOf()).pop();
check("hidden turns don't bring the first key back", hide.n > 5 && !g0 && /^d/.test(last.iv), { hide, g0, iv: last.iv });

// a device that lost its keys (no account): it can't read the others' rows, and doesn't go back to the first key either
await b.waitForTimeout(5000);
await turn(a);
await b.close();
b = await ctx.newPage();
await a.evaluate(() => localStorage.removeItem("hive-as-bob:hive-dmk"));
b = (await open(ctx, URL_, "bob", { page: b })).page; await settle(b);
await wait(b, (id) => { const s = hiveGov.S.servers.get(id); return s && s.ready; }, sid);
await say(b, "keys lost");
last = (await rowsOf()).pop();
check("a device without its keys turns first instead of using the first key", /^d/.test(last.iv), last.iv);
check("and alice reads it", await reads(a, ["keys lost"]));

await browser.close();
const errs = realErrors(errors);
if (errs.length) { bad++; console.log("page errors:", errs.slice(0, 10)); }
process.exitCode = bad ? 1 : 0;
