// tools/bench/flows.mjs: things people do step by step, also two people at the same time in the same place. What a review or a
// person found wrong becomes a case here, so that it can't come back.
//
//   NODE_PATH=<node_modules with playwright> node tools/bench/flows.mjs <hive url> [area,area] [only: a pattern for the names of cases]
//   Demo mode only (env.mjs). Exit code 1 if something fails.
//
// The cases live in tools/bench/flows/<area>.mjs: export const cases = { "what it is about": async (t) => { ... } }. t has
//   server({ protect, name })  a new server of alice's with bob, carol and dave in it, the roles Moderator and Artist (Bob is both), the
//                              channels general and design; it is open in everyone's app
//   ev(who, code, ms)     runs code inside that person's app and gives back what it returns. At hand: s (the server), uid("Bob"),
//                         rid("Artist"), chan("design"), and everything the app has (sendGov, P, openServerSettings ...)
//   p.alice ...           that person's page (Playwright); a page is opened when it is first asked for
//   text(who, selector)   the words of what is on the screen there;  click(who, selector, words)
//   until(who, code)      waits until code gives something true (at most 6 s), gives it back
//   ok(what, truth, got)  one check;  wait(ms)
//   fine                  (set by a case) the errors that it makes itself, a pattern: every other one in the console fails the case
//   phone                 (in a case's name "(phone)") the pages are a phone's
import { readdirSync } from "node:fs";
import { launch, context, open, settle, realErrors } from "./env.mjs";

const [URL_, AREAS = "", ONLY = ""] = process.argv.slice(2);
if (!URL_) { console.error("usage: node tools/bench/flows.mjs <hive url> [area,area] [only: a pattern for the names of cases]"); process.exit(2); }
const DIR = new URL("./flows/", import.meta.url), areas = readdirSync(DIR).filter((f) => f.endsWith(".mjs")).map((f) => f.slice(0, -4)).filter((a) => !AREAS || AREAS.split(",").includes(a));
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, NAMES = { alice: "Alice", bob: "Bob", carol: "Carol", dave: "Dave" };
let bad = 0, n = 0;
const browser = await launch(["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--mute-audio"]); // (a microphone that beeps, and nothing is played)

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function kit(ctx, errors, name) {
  const p = {}, t = { p, wait, srv: null, phone: /\(phone\)/.test(name) };
  t.ok = (what, truth, got) => { n++; if (!truth) bad++; console.log(`${truth ? "ok  " : "FAIL"} ${name}: ${what}${truth || got === undefined ? "" : ": " + JSON.stringify(got)}`); };
  t.page = async (who) => p[who] || (p[who] = await (async () => { const page = (await open(ctx, URL_, who)).page; page.setDefaultTimeout(6000); await settle(page, 200); await page.evaluate((nm) => { hiveGov.setName(nm); for (const d of document.querySelectorAll("dialog[open]")) d.close(); }, NAMES[who]); return page; })());
  // the demo's database is the pages' localStorage, and a page hears a moment later what another one wrote there. So a page first
  // waits until it has everything the others wrote (else its next row gets a number that is taken, and nobody sees it)
  // (the code itself has to run at once: after a wait the page's CSP allows no eval any more)
  const heard = (page) => page.evaluate(async (top) => { for (let i = 0; i < 100 && (Number(localStorage.getItem("hive-demo-seq-all")) || 0) < top; i++) await new Promise((r) => setTimeout(r, 5)); }, t.top || 0);
  t.ev = async (who, code, ms = 15000) => { const page = await t.page(who); await heard(page); const [v, top] = await page.evaluate(([code, id, ms]) => Promise.race([(async () => {
    try {
      const v = await __e(`(async () => { const s = S.servers.get(${JSON.stringify(id)}) || cur(), uid = (x) => ([...s.g.roster.values()].find((r) => r.name === x) || {}).uid, rid = (x) => ([...s.g.roles].find(([, r]) => r.name === x) || [])[0], chan = (x) => [...s.channels.values()].find((c) => c.name === x); ${code} })()`);
      return v === undefined ? null : JSON.parse(JSON.stringify(v));
    } catch (e) { return "ERR " + (e && e.stack || e); }
  })(), new Promise((r) => setTimeout(() => r("(still open)"), ms))]).then((v) => [v, Number(localStorage.getItem("hive-demo-seq-all")) || 0]), [code, t.srv, ms]); t.top = Math.max(t.top || 0, top); return v; };
  t.until = async (who, code, ms = 6000) => { const t0 = Date.now(); let v; do { v = await t.ev(who, code); if (v && !/^ERR/.test(v)) return v; await wait(80); } while (Date.now() - t0 < ms); return v; };
  t.text = async (who, sel) => (await t.page(who)).evaluate((q) => [...document.querySelectorAll(q)].filter((e) => e.getClientRects().length).map((e) => e.innerText.replace(/\s*\n\s*/g, " | ").trim()), sel);
  t.click = async (who, sel, words) => { const l = (await t.page(who)).locator(sel); await (words ? l.filter({ hasText: words }) : l).first().click(); };
  t.server = async ({ protect = false, name: called = "Bench", people = ["bob", "carol", "dave"] } = {}) => {
    const made = await t.ev("alice", `await createServer(${JSON.stringify(called)}, ${protect}); await new Promise((r) => setTimeout(r, 50)); const v = [...S.servers.values()].pop(); return { id: v.id, secret: v.secret };`);
    t.srv = made.id;
    await t.until("alice", protect ? "return !!(s.g && s.g.prot)" : "return !!(s.g && s.current)");
    await t.ev("alice", `for (const d of document.querySelectorAll("dialog[open]")) d.close(); for (const [i, nm] of ["Moderator", "Artist"].entries()) await sendGov(s, { k: "role", rid: rand(9), name: nm, color: ["#3498db", "#e91e63"][i], perms: 0, pv: 1, pn: 1, hoist: !i, mentionable: true }); await sendGov(s, { k: "channel", id: rand(12), name: "design" });`);
    const link = protect ? await t.ev("alice", "return createInvite(s, 3600, 20)") : null;
    for (const who of people) {
      await t.ev(who, protect ? `joinInvite(inviteFrom(${JSON.stringify(link)})).catch(console.error)` : `await addServer(${JSON.stringify(made.secret)}); openServer(${JSON.stringify(made.id)})`);
      await t.until(who, `const v = S.servers.get(${JSON.stringify(made.id)}); return !!(v && v.g && v.current${protect ? " && hasKey(v, v.g.epoch)" : ""})`, 20000);
      await t.until("alice", `return !!uid(${JSON.stringify(NAMES[who])})`);
    }
    if (people.includes("bob")) await t.ev("alice", `await sendGov(s, { k: "member-roles", uid: uid("Bob"), roles: [rid("Moderator"), rid("Artist")] })`);
    for (const who of ["alice", ...people]) await t.ev(who, `for (const d of document.querySelectorAll("dialog[open]")) d.close(); if (S.current !== s.id) openServer(s.id)`);
    return made;
  };
  t.errors = errors;
  return t;
}

for (const a of areas) {
  const { cases } = await import(new URL(a + ".mjs", DIR));
  for (const [name, play] of Object.entries(cases)) {
    if (ONLY && !new RegExp(ONLY, "i").test(name)) continue;
    const errors = [], ctx = await context(browser, { errors, users: Object.keys(NAMES), view: /\(phone\)/.test(name) ? PHONE : null });
    // the app's own functions, by name (the files are one script: tools/build.mjs)
    await ctx.route(/\/app\.js(\?.*)?$/, async (r) => { if (r.request().method() === "HEAD") return r.continue().catch(() => {}); /* (is there a newer version? A case may end just then) */ const res = await r.fetch(), t = await res.text(), i = t.lastIndexOf("main();"); r.fulfill({ response: res, body: t.slice(0, i) + "window.__e = (c) => eval(c);\n" + t.slice(i) }); });
    const t = kit(ctx, errors, name);
    try { await play(t); } catch (e) { t.ok("goes through", false, String(e && e.message || e).split("\n").slice(0, 3).join(" ")); }
    const e = realErrors(errors).filter((x) => !(t.fine && t.fine.test(x))); if (e.length) t.ok("no page errors", false, e.slice(0, 4));
    await ctx.close();
  }
}
await browser.close();
console.log(bad ? `\n${bad} of ${n} failed` : `\nall ${n} fine`);
process.exit(bad ? 1 : 0);
