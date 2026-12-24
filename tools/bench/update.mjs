// tools/bench/update.mjs: the update itself. What somebody has in the Hive of another checkout (main, as it is live) is still there when
// this one takes its place at the same address, and people of whom some still have the old one open understand each other.
//
//   git worktree add /tmp/old origin/main && (cd /tmp/old && node tools/build.mjs)
//   NODE_PATH=<node_modules with playwright> node tools/bench/update.mjs /tmp/old [port]
//   Demo mode only (env.mjs), about 30 s: once with a server without a gate, once with a protected one. It starts and stops the dev
//   server itself. Exit code 1 if something is lost.
//
// Keep to functions here that both versions have. When a new version keeps something in another way, or sends something new, it gets a
// line: what is there before (OLD), what must be there after, what each makes of the other's messages.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { launch, context, open, settle, realErrors } from "./env.mjs";

const [OLD, PORT = "8850"] = process.argv.slice(2), NEW = fileURLToPath(new URL("../../", import.meta.url)), URL_ = `http://localhost:${PORT}/`;
if (!OLD) { console.error("usage: node tools/bench/update.mjs <checkout of the old version, built> [port]"); process.exit(2); }
let server = null, bad = 0, n = 0;
async function serve(dir) {
  if (server) { server.kill(); await new Promise((r) => server.once("exit", r)); }
  server = spawn(process.execPath, ["tools/serve-dev.mjs", PORT], { cwd: dir, stdio: "ignore" });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(URL_)).ok) return; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  throw new Error("the dev server doesn't answer");
}
const browser = await launch();
for (const protect of [false, true]) { await update(protect).catch((e) => { console.log("FAIL " + String(e && e.message || e).split("\n").slice(0, 3).join(" ")); bad++; }); }
await browser.close(); server.kill();
console.log(bad ? `\n${bad} of ${n} failed` : `\nall ${n} fine`);
process.exit(bad ? 1 : 0);

async function update(protect) {
  const ok = (what, truth, got) => { n++; if (!truth) bad++; console.log(`${truth ? "ok  " : "FAIL"} ${protect ? "protected" : "open"}: ${what}${truth || got === undefined ? "" : ": " + JSON.stringify(got)}`); };
  await serve(OLD);
  const errors = [], ctx = await context(browser, { errors });
  await ctx.route(/\/app\.js(\?.*)?$/, async (r) => { if (r.request().method() === "HEAD") return r.continue().catch(() => {}); const res = await r.fetch(), t = await res.text(), i = t.lastIndexOf("main();"); r.fulfill({ response: res, body: t.slice(0, i) + "window.__e = (c) => eval(c);\n" + t.slice(i) }); });
  let id = "";
  // runs code in a page. At hand: s (the server), chan("design"), last (the newest message of the open channel), and everything the app has
  const ev = async (p, code) => { const v = await p.evaluate(async ([c, id]) => { try { return await __e(`(async () => { const s = S.servers.get(${JSON.stringify(id)}), chan = (x) => [...s.channels.values()].find((c) => c.name === x), last = s && s.current && boxFor(s, s.current).rows.at(-1); ${c} })()`); } catch (e) { return "ERR " + (e && e.stack || e); } }, [code, id]); if (/^ERR/.test(v)) throw new Error(v); return v; };
  const until = async (p, code, ms = 8000) => { const t0 = Date.now(); let v; do { v = await ev(p, code); if (v === true) return true; await p.waitForTimeout(120); } while (Date.now() - t0 < ms); return v; };
  const page = async (who, name) => { const p = (await open(ctx, URL_, who)).page; p.setDefaultTimeout(6000); if (id) await until(p, "return !!(s && s.ready && s.current)", 15000); await settle(p, 300); await p.evaluate((x) => { if (x) hiveGov.setName(x); for (const d of document.querySelectorAll("dialog[open]")) d.close(); }, name); return p; };
  const go = async (p, ch) => { await ev(p, `await openServer(s.id); await openChannel(s, chan("${ch}").id); return 0`); await p.waitForTimeout(250); };
  const type = async (p, box, words, enter) => { await p.locator(box).click(); await p.keyboard.press("End"); await p.keyboard.type(words); await p.waitForTimeout(400); if (enter) { await p.keyboard.press("Enter"); await p.waitForTimeout(400); } };
  const has = async (p, box) => (await p.locator(box).inputValue()) + ((await p.locator(box === "#text" ? "#composeBar" : "#tComposeBar").isVisible()) ? "{reply}" : "");

  // ---- before: Alice and Bob in the old one
  const a = await page("alice", "Alice"), b = await page("bob", "Bob");
  const made = await a.evaluate((protect) => __e(`(async () => { await createServer("Bench", ${protect}); await new Promise((r) => setTimeout(r, 300)); const v = [...S.servers.values()].pop(); return { id: v.id, secret: v.secret }; })()`), protect);
  id = made.id;
  await until(a, `return !!(s.g && s.current${protect ? " && s.g.prot" : ""})`);
  const link = protect && await ev(a, "return createInvite(s, 3600, 20)");
  await ev(b, protect ? `joinInvite(inviteFrom(${JSON.stringify(link)})).catch(console.error); return 0` : `await addServer(${JSON.stringify(made.secret)}); await openServer(${JSON.stringify(id)}); return 0`);
  await until(b, `return !!(s && s.g && s.current${protect ? " && hasKey(s, s.g.epoch)" : ""})`, 20000);
  for (const p of [a, b]) await p.evaluate(() => { for (const d of document.querySelectorAll("dialog[open]")) d.close(); });
  await ev(a, `await sendGov(s, { k: "channel", id: "designdesign", name: "design" }); return 0`);
  await go(b, "general"); await ev(b, `await sendEvent(s, s.current, { k: "msg", t: "a question" }); return 0`);
  await go(a, "general"); await until(a, `return !!last && last.t === "a question"`);
  const q = await ev(a, "startReply(last); return last.id");
  await type(a, "#text", "half an answer");
  await ev(a, `await sendEvent(s, s.current, { k: "thread", id: "aboutaboutit", ref: "${q}", name: "About it" }); await sleep(300); await openThread(s, "aboutaboutit"); return 0`);
  await type(a, "#tText", "half a word on it");
  await go(a, "design"); await type(a, "#text", "/later 40m for later", true); await type(a, "#text", "half a plan");
  await ev(a, `const m = boxFor(s, chan("general").id).rows.at(-1); await remindAt(s, m, Date.now() + 3600e3, false); await savedMsgs.flush(); prefs.chat.maxH = 300; prefs.keywords = ["tea"]; savePrefs(); return 0`);
  await ev(a, `store.set("hive-offline-demo", "1"); return 0`);
  await go(a, "general"); await ev(a, `sendOptimistic(s, { chId: s.current }, { k: "msg", t: "one that waits" }, []); sendOptimistic(s, { chId: s.current }, { k: "msg", t: "and one more" }, []); return 0`).catch(() => {});
  await a.waitForTimeout(600);
  const mine = (p) => ev(p, `const flat = (o, at = "") => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" && !Array.isArray(v) ? flat(v, at + k + ".") : [at + k + " = " + JSON.stringify(v)]));
    return { prefs: flat(prefs), rem: savedMsgs.items.map((x) => x.id + " " + x.rem).join() }`);
  const before = await mine(a), waiting = await ev(a, `return store.json("hive-outbox", []).map((e) => e.p.t).join()`);
  ok("before: drafts, an answer, one for later, a reminder, two that wait", waiting === "one that waits,and one more" && before.rem.startsWith(q + " "), [waiting, before.rem]);
  await ev(a, `store.del("hive-offline-demo"); return 0`);
  await a.close();

  // ---- the new one comes. Bob doesn't load his again
  await serve(NEW);
  const c = await page("alice");
  ok("what waited goes out, once and in its order", (await until(b, `return boxFor(s, chan("general").id).rows.map((m) => m.t).join() === "a question,one that waits,and one more"`)) === true && (await until(c, `return !store.get("hive-outbox")`)) === true, await ev(b, `return boxFor(s, chan("general").id).rows.map((m) => m.t)`));
  await go(c, "general"); ok("the words and the answer that was on", (await has(c, "#text")) === "half an answer{reply}", await has(c, "#text"));
  await go(c, "design"); ok("those of the other channel", (await has(c, "#text")) === "half a plan", await has(c, "#text"));
  await ev(c, `await openThread(s, "aboutaboutit"); return 0`); await c.waitForTimeout(300); ok("and of the thread", (await has(c, "#tText")) === "half a word on it", await has(c, "#tText"));
  ok("the one for later", (await until(c, `return [...(boxFor(s, chan("design").id).later || new Map()).values()].some((m) => m.t === "for later")`)) === true);
  const after = await mine(c), lost = before.prefs.filter((x) => !after.prefs.includes(x));
  ok("every setting, and the reminder", !lost.length && after.rem === before.rem, [lost, before.rem, after.rem]);

  // ---- side by side: Alice has the new one, Bob the old one
  await go(b, "general"); await go(c, "general"); await c.bringToFront();
  const both = async (what, look, by, code) => { const v = code && await ev(by, code).catch((e) => String(e).slice(0, 300)), got = [await until(c, look), await until(b, look)]; ok(what, got.every((x) => x === true), { new: got[0], old: got[1], v }); };
  await type(c, "#text", " and the rest", true);
  await both("the answer goes out as one", `return last.t === "half an answer and the rest" && last.re === "${q}" || [last.t, last.re].join()`);
  ok("nothing of it stays behind", (await has(c, "#text")) === "" && !(await ev(c, `return store.keys("hive-draft-").some((k) => store.get(k).includes("half an answer"))`)));
  await both("an edit from the new one", `return last.t === "a new answer" || last.t`, c, `await sendEvent(s, s.current, { k: "edit", ref: last.id, t: "a new answer" }); return 0`);
  await both("a reaction from the old one", `return [...document.querySelectorAll('#log .msg[data-id="' + last.id + '"] .react')].length === 1`, b, `await sendEvent(s, s.current, { k: "react", ref: last.id, e: "👍", on: true }); return 0`);
  await type(c, "#text", "/poll Tea or coffee?", true); for (const i of [0, 1]) await c.locator("#dlgPoll .ls-lines input").nth(i).fill(["Tea", "Coffee"][i]); await c.locator("#dlgPoll button[type=submit]").click();
  await both("a poll from the new one, a vote from the old one", `const m = boxFor(s, s.current).rows.find((x) => x.poll), el = m && document.querySelector('#log .msg[data-id="' + m.id + '"]'); return !!el && /1 vote/.test(el.textContent) || "no vote"`, b, `for (let i = 0; i < 40 && !document.querySelector("#log .poll-opt"); i++) await sleep(100); document.querySelector("#log .poll-opt").click(); return 0`);
  await type(c, "#text", "/later 40m from the new one", true);
  await both("one for later from the new one: not before its time", `return !boxFor(s, s.current).rows.some((m) => m.t === "from the new one") && [...(boxFor(s, s.current).later || new Map()).values()].some((m) => m.t === "from the new one")`);
  await both("deleted by the new one", `return !boxFor(s, s.current).rows.some((m) => m.t === "a new answer" && !m.deleted)`, c, `await sendEvent(s, s.current, { k: "del", ref: boxFor(s, s.current).rows.find((m) => m.t === "a new answer").id }); return 0`);
  await type(b, "#text", "from the old one", true);
  await both("words from the old one", `return last.t === "from the old one" || last.t`);
  await ev(c, `await openThread(s, "aboutaboutit"); return 0`); await type(c, "#tText", ", and more", true);
  await both("in the thread", `return s.thr.byId.get("aboutaboutit").box.rows.some((m) => m.t === "half a word on it, and more")`);

  const wrong = realErrors(errors).filter((x) => !/Failed to fetch/.test(x)); // (those without a connection)
  ok("no errors in either", !wrong.length, wrong.slice(0, 4));
  await ctx.close();
}
