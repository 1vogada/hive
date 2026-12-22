// tools/bench/dm-key.mjs: the other person in a 1-on-1 DM knows its key. bob sends it to alice as a "group" and as a
// server's secret link: both must be refused, and a copy an older Hive already took in must open as the DM again, so
// bob never owns the conversation (an owner may delete her messages, ban her or let other people write there).
//
//   NODE_PATH=<node_modules with playwright> node tools/bench/dm-key.mjs <hive url>
//   Demo mode only, about 15 s. Exit code 1 if something fails.
import { launch, context, open, settle, realErrors } from "./env.mjs";

const URL_ = process.argv[2];
if (!URL_) { console.error("usage: node tools/bench/dm-key.mjs <hive url>"); process.exit(2); }
const errors = [];
const browser = await launch();
const ctx = await context(browser, { errors });
let a = (await open(ctx, URL_, "alice")).page;
const b = (await open(ctx, URL_, "bob")).page;
await settle(a); await settle(b);
let bad = 0;
const check = (name, ok, got) => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ": " + JSON.stringify(got)}`); };

// alice and bob share a server, become friends and write to each other
const secret = await a.evaluate(async () => { hiveGov.setName("Alice"); await hiveGov.createServer("Shared"); return [...hiveGov.S.servers.values()].pop().secret; });
await b.evaluate(async (x) => { hiveGov.setName("Bob"); await hiveGov.joinSecret(x); }, secret);
const uid = { a: await a.evaluate(() => hiveDm.ID.uid), b: await b.evaluate(() => hiveDm.ID.uid) };
const ek = { a: await a.evaluate(() => hiveDm.ID.ek), b: await b.evaluate(() => hiveDm.ID.ek) };
await b.evaluate(([u, k]) => hiveDm.dmOpenWith(u, { ek: k, n: "Alice" }), [uid.a, ek.a]);
await a.evaluate(([u, k]) => hiveDm.dmOpenWith(u, { ek: k, n: "Bob" }), [uid.b, ek.b]);
const dm = await b.evaluate((u) => { const s = hiveGov.S.servers.get(hiveDm.DM.byUid.get(u)); return { id: s.id, secret: s.secret }; }, uid.a);
await a.evaluate(async (id) => { const s = hiveGov.S.servers.get(id); await hiveGov.sendEvent(s, s.dm.ch, { k: "msg", t: "only for bob" }); }, dm.id);

const state = (page) => page.evaluate(([id, bob]) => {
  const s = hiveGov.S.servers.get(id), g = hiveDm.DM.social.g[id];
  return { kind: s && s.dm ? s.dm.kind : s ? "server" : "none", owner: (s && s.g.owner) || null, group: !!g && g.at > g.gone, byUid: hiveDm.DM.byUid.get(bob) === id,
    rail: hiveGov.S.order.includes(id), text: s && s.dm && s.dm.ch ? ((s.msgs.get(s.dm.ch) || {}).rows || []).map((m) => m.t).join("|") : "" };
}, [dm.id, uid.b]);
const isDm = (x) => x.kind === "dm" && !x.owner && !x.group && x.byUid && !x.rail;

// 1. as a group, spelled as it is and with the spare bits of its last character changed
const A64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const twin = dm.secret.slice(0, -1) + A64[A64.indexOf(dm.secret.slice(-1)) ^ 1];
for (const sec of [dm.secret, twin]) await b.evaluate(([u, k, sec]) => hiveDm.inboxSend(u, k, { k: "gdm", n: "Bob", ek: hiveDm.ID.ek, sec, gn: "Friends" }), [uid.a, ek.a, sec]);
await b.evaluate(async (id) => { const s = hiveGov.S.servers.get(id); await hiveGov.sendMeta(s, { k: "genesis", name: "Mine" }).catch(() => {}); await hiveGov.sendMeta(s, { k: "claim" }).catch(() => {}); }, dm.id);
await a.waitForTimeout(1500);
let st = await state(a);
check("a group invite with the DM's key changes nothing", isDm(st), st);
// 2. the same with the key of a server alice is in
await b.evaluate(([u, k, sec]) => hiveDm.inboxSend(u, k, { k: "gdm", n: "Bob", ek: hiveDm.ID.ek, sec, gn: "Friends" }), [uid.a, ek.a, secret]);
await a.waitForTimeout(800);
check("a group invite with a server's key is ignored", await a.evaluate(() => Object.keys(hiveDm.DM.social.g).length === 0), "stored as a group");
// 3. after a restart it is still the DM, with its history
const again = async () => { await a.close(); a = (await open(ctx, URL_, "alice")).page; await settle(a); await a.waitForTimeout(1500); return state(a); };
st = await again();
check("after a restart: still the DM, nobody owns it", isDm(st) && st.text.includes("only for bob"), st);
// 4. what an older Hive let in: stored as a group, and as a server in the list
await a.evaluate(([id, sec]) => { const k = "hive-as-alice:hive-social", o = JSON.parse(localStorage.getItem(k)); o.g[id] = { sec, n: "Friends", at: Date.now(), gone: 0 }; localStorage.setItem(k, JSON.stringify(o)); }, [dm.id, dm.secret]);
st = await again();
check("a stored \"group\" with the DM's key opens as the DM", isDm(st) && st.text.includes("only for bob"), st);
await a.evaluate((sec) => { const k = "hive-as-alice:hive-servers", l = JSON.parse(localStorage.getItem(k)); l.push({ secret: sec, name: "Mine", at: 5 }); localStorage.setItem(k, JSON.stringify(l)); }, dm.secret);
st = await again();
check("a stored \"server\" with the DM's key opens as the DM", isDm(st) && st.text.includes("only for bob"), st);
check("alice's real server is still there", await a.evaluate(() => hiveGov.S.order.length) === 1, "gone");
// 5. a secret link with the DM's key
await a.evaluate((x) => hiveGov.joinSecret(x), dm.secret);
st = await state(a);
check("a secret link with the DM's key isn't a server", isDm(st), st);
await browser.close();
const errs = realErrors(errors).filter((e) => !e.includes("Channel is closed")); // (demo mode: the wrongly stored copy is closed while it loads)
if (errs.length) { bad++; console.log("page errors:", errs.slice(0, 10)); }
process.exitCode = bad ? 1 : 0;
