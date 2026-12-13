// tools/bench/dom.mjs: does a branch draw exactly the DOM that base draws? Base and branch run side by side, each
// in its own browser context started from the same demo state (seed.mjs), and do the same steps; after each step the
// message log (#log, child by child) and the rest of the app (#app without the log's rows) are compared.
//
//   NODE_PATH=<node_modules with playwright> node tools/bench/dom.mjs <base url> <branch url> <state.json> [out.json]
//   e.g. node tools/bench/dom.mjs http://127.0.0.1:8791/ http://127.0.0.1:8792/ /tmp/seed.json
//   THROTTLE=4 runs alice's page with a 4x slower CPU (more rows land in one frame: the frame pin, slide-ins)
//
// Needs Playwright with its Chromium (see env.mjs; HIVE_SB there if jsDelivr can't be reached) and both checkouts
// served by tools/serve-dev.mjs (one port each). Demo mode only. Exit code 1 if anything differs or a page error came.
//
// Steps (alice's page; bob's page, in the same browser, sends): boot; another channel; back to a loaded one; another
// server; back; a channel not loaded yet; a thread opened; another emoji style (pictures) and back; then on Bench
// #general reactions and edits (a branch may redraw only the reacted-to row: that result is also compared with a forced
// full redraw in the same page, and how many rows each side replaced is listed); the message action bar after a hover,
// after focus moved into a row and with a message menu open on the row; bob streaming 40 events into the open channel
// (messages, replies, a custom emoji token, reactions to new and old rows, edits) with alice at the bottom; alice
// sending through the composer while scrolled up (a message, replies); a catch-up of 60 rows alice missed.
//
// What is normalised before comparing, and why: the time-relative text a full redraw would recompute ("5m ago" on
// thread bars, the ticking time left of disappearing / view-once messages), the effect themes' --fx-new-d delay, and
// action bars: a branch that makes a row's bar on first use (actsFill) has empty bars until then, so every bar (main
// log and thread pane) is filled before a dump (the same function a hover calls) and empty ones are counted separately. The "N messages
// scheduled here" chip (send later) is refreshed before each dump: a 1.5 s ticker draws it first, whenever that runs.
// After bob or alice send, the two sides ran at different times: sent times (title and time text) are normalised too.
// Waits that keep timing out of the result: after alice's own messages, 2.5 s for bob's page to acknowledge them
// (delivered acks are batched for 1.5 s); before the catch-up, until alice's page sees bob's newest row in the demo
// table (Chromium passes localStorage writes on to the other pages a moment later) and any catch-up already running.
import { writeFileSync } from "node:fs";
import { launch, context, open, settle, realErrors } from "./env.mjs";

const [BASE, BRANCH, STATE, OUT] = process.argv.slice(2);
if (!BASE || !BRANCH || !STATE) { console.error("usage: node tools/bench/dom.mjs <base url> <branch url> <state.json> [out.json]"); process.exit(2); }
const errors = { base: [], branch: [] };
const browser = await launch();

async function side(name, url) {
  const ctx = await context(browser, { state: STATE, errors: errors[name] });
  const { page } = await open(ctx, url, "alice", { throttle: Number(process.env.THROTTLE) || 1 }); // THROTTLE=4: alice at 4x slower CPU
  await page.waitForFunction(() => document.querySelectorAll("#log .msg").length > 50, null, { timeout: 60000 });
  await settle(page, 500);
  await page.evaluate(() => {
    const log = document.getElementById("log");
    const norm = (h, times) => {
      h = h.replace(/\b\d+[mhd] ago\b|\bjust now\b/g, "<ago>")
        .replace(/(<span class="exp-left">)[^<]*/g, "$1<left>").replace(/(class="exp-tag[^"]*"[^>]*title=")[^"]*/g, "$1<left>")
        .replace(/(class="vo-left"[^>]*>)[^<]*/g, "$1<left>")
        .replace(/\s*--fx-new-d:[^;"]*;?/g, "").replace(/ style=""/g, "");
      return times ? h.replace(/title="\d+\/\d+\/\d+, [^"]*"/g, 'title="<when>"').replace(/(class="(?:time|side-time|mb-time)"[^>]*>)[^<]*/g, "$1<t>") : h;
    };
    window.__mut = { rem: 0, add: 0 };
    new MutationObserver((recs) => { for (const r of recs) if (r.target === log) { __mut.rem += r.removedNodes.length; __mut.add += r.addedNodes.length; } }).observe(log, { childList: true });
    window.__dump = (times = false) => {
      if (window.hiveLater) hiveLater.laterChips(); // (a 1.5 s ticker: "0 messages scheduled here" shows up whenever it first runs)
      const bars = document.querySelectorAll(".msg > .actions"); // (#log and the thread pane's #threadLog)
      const empty = [...bars].filter((a) => !a.childElementCount && a._fill).length;
      for (const a of bars) if (a._fill) a._fill();
      const rows = [...log.children].map((c) => norm(c.outerHTML, times));
      const app = document.getElementById("app").cloneNode(true);
      app.querySelector("#log").textContent = "";
      for (const t of app.querySelectorAll("#toast")) t.remove(); // (a toast's fade is timing)
      return { rows, app: norm(app.outerHTML, times), empty, nodes: document.getElementsByTagName("*").length, top: log.scrollTop, dist: log.scrollHeight - log.scrollTop - log.clientHeight };
    };
    window.__ctx = () => { const s = hiveGov.S.servers.get(hiveGov.S.current); return { s, chId: s.current, box: hiveChan.boxFor(s, s.current) }; };
    window.__by = (srvName, chName) => {
      const s = [...hiveGov.S.servers.values()].find((x) => x.name === srvName);
      const c = s && [...s.channels.values()].find((x) => x.name === chName);
      return { s, c };
    };
    window.__full = async () => { hiveIcons.setEmojiStyle(hiveGov.S.emoji); await __frame(); }; // a forced full redraw
  });
  return { name, ctx, page };
}

const sides = [await side("base", BASE), await side("branch", BRANCH)];
const results = [];
let allOk = true;
function compare(step, a, b, extra = {}) {
  const diffs = [];
  for (let i = 0; i < Math.max(a.rows.length, b.rows.length); i++) if (a.rows[i] !== b.rows[i]) diffs.push(i);
  const r = { step, rows: [a.rows.length, b.rows.length], diffRows: diffs.length, appSame: a.app === b.app, emptyBars: [a.empty, b.empty], nodes: [a.nodes, b.nodes], top: [a.top, b.top], ...extra };
  if (diffs.length) { // the first differing row, around where it starts to differ
    const x = a.rows[diffs[0]] || "", y = b.rows[diffs[0]] || "";
    let k = 0; while (k < x.length && x[k] === y[k]) k++;
    r.first = { i: diffs[0], at: k, a: x.slice(Math.max(0, k - 150), k + 350), b: y.slice(Math.max(0, k - 150), k + 350) };
  }
  if (!r.appSame) { let k = 0; while (a.app[k] === b.app[k]) k++; r.appAt = { a: a.app.slice(Math.max(0, k - 200), k + 300), b: b.app.slice(Math.max(0, k - 200), k + 300) }; }
  results.push(r);
  const ok = !diffs.length && r.appSame && r.top[0] === r.top[1];
  console.log(`${ok ? "same" : "DIFF"}  ${step}: rows ${r.rows.join("/")}, differing rows ${diffs.length}, rest of app ${r.appSame ? "same" : "differs"}, scrollTop ${r.top.join("/")}, empty bars before filling ${r.emptyBars.join("/")}` + (extra.note ? `, ${extra.note}` : ""));
  if (r.first) console.log("   first differing row", r.first.i, "at char", r.first.at, "\n   base:   ", r.first.a, "\n   branch: ", r.first.b);
  if (r.appAt) console.log("   app differs near\n   base:   ", r.appAt.a, "\n   branch: ", r.appAt.b);
  allOk = ok && allOk;
  return ok;
}
const both = (fn, arg) => Promise.all(sides.map(async (x) => { const v = await x.page.evaluate(fn, arg); await settle(x.page, 300); return v; }));
const dumps = (times = false) => Promise.all(sides.map((x) => x.page.evaluate((t) => __dump(t), times)));
async function step(name, fn, arg) {
  await both(fn, arg);
  const [a, b] = await dumps();
  compare(name, a, b);
}

// ---- boot and switches
await step("boot (Bench #general, 6 unread: the new line)", () => 0);
await step("channel switch to #two", async () => { const { s, c } = __by("Bench", "two"); await hiveChan.openChannel(s, c.id); });
await step("back to #general (loaded)", async () => { const { s, c } = __by("Bench", "general"); await hiveChan.openChannel(s, c.id); });
await step("server switch to Other", async () => { const { s } = __by("Other", "general"); await hiveGov.openServer(s.id); });
await step("server switch back to Bench", async () => { const { s } = __by("Bench", "general"); await hiveGov.openServer(s.id); });
await step("open #big (not loaded yet)", async () => { const { s, c } = __by("Bench", "big"); await hiveChan.openChannel(s, c.id); });
await step("back to #general", async () => { const { s, c } = __by("Bench", "general"); await hiveChan.openChannel(s, c.id); });
await step("thread \"Side chat\" opened (the thread pane is in the rest of the app)", async () => {
  const { s } = __by("Bench", "general");
  const t = [...s.thr.byId.values()].find((x) => x.name === "Side chat");
  await hiveChan.openThread(s, t.id);
  await new Promise((r) => setTimeout(r, 300));
});
await step("emoji style Twemoji (pictures; their downloads are blocked here)", () => hiveIcons.setEmojiStyle("twitter"));
await step("emoji style back to the system's", () => hiveIcons.setEmojiStyle("native"));

// ---- reactions and edits: base vs branch after the event, and (each page) the result vs a forced full redraw
const PICKS = {
  contRow: (rows) => rows.filter((r) => r.classList.contains("cont")).slice(-2)[0],
  mbnxFirst: (rows) => rows.filter((r) => r.classList.contains("mb-nx") && r.classList.contains("first")).slice(-1)[0],
  replyRow: (rows, box) => rows.filter((r) => (box.byId.get(r.dataset.id) || {}).re).slice(-1)[0],
  withMine: (rows) => rows.filter((r) => r.querySelector(".react.on")).slice(-1)[0],
  ownNotQuoted: (rows, box, s) => rows.filter((r) => { const m = box.byId.get(r.dataset.id); return m && m.s === s.me && m.t && !box.rows.some((x) => x.re === m.id); }).slice(-1)[0],
  ownQuoted: (rows, box, s) => rows.filter((r) => { const m = box.byId.get(r.dataset.id); return m && m.s === s.me && m.t && box.rows.some((x) => x.re === m.id); }).slice(-1)[0],
  topInView: (rows) => rows.find((r) => r.getBoundingClientRect().top > 80),
  lastRow: (rows) => rows[rows.length - 1],
};
const EVENTS = [
  ["reaction on a continued row", "contRow", { k: "react", e: "👍", on: true }],
  ["reaction on a first row with mb-nx", "mbnxFirst", { k: "react", e: "🎉", on: true }],
  ["reaction on a reply", "replyRow", { k: "react", e: "😀", on: true }],
  ["reaction taken back", "withMine", { k: "react", e: "👍", on: false }],
  ["reaction on the top row in view", "topInView", { k: "react", e: "👀", on: true }],
  ["reaction on the last row", "lastRow", { k: "react", e: "🔥", on: true }],
  ["edit of my message (no reply quotes it)", "ownNotQuoted", { k: "edit", t: "edited: **bold**, `code` and an emoji 🙂" }],
  ["edit of my message that a reply quotes", "ownQuoted", { k: "edit", t: "edited, and a reply quotes this" }],
];
for (const [name, pick, payload] of EVENTS) {
  const out = await Promise.all(sides.map(async (x) => {
    const r = await x.page.evaluate(async ([pick, payload]) => {
      const { s, chId, box } = __ctx();
      const log = document.getElementById("log");
      const rows = [...log.querySelectorAll(":scope > .msg[data-id]")];
      const el = new Function("rows", "box", "s", "return (" + pick + ")(rows, box, s)")(rows, box, s);
      if (!el) return { err: "no row for " + pick };
      __mut.rem = 0; __mut.add = 0;
      await hiveChan.sendEvent(s, chId, { ...payload, ref: el.dataset.id });
      await new Promise((r) => setTimeout(r, 120)); await __frame();
      return { id: el.dataset.id, mut: { ...__mut } };
    }, [PICKS[pick].toString(), payload]);
    await settle(x.page, 300);
    const after = await x.page.evaluate(() => __dump());
    await x.page.evaluate(() => __full());
    await settle(x.page, 300);
    const full = await x.page.evaluate(() => __dump());
    return { r, after, full };
  }));
  const [A, B] = out;
  if (A.r.err || B.r.err) { console.log("SKIP ", name, A.r.err || B.r.err); allOk = false; continue; }
  compare(`${name}: base vs branch`, A.after, B.after, { note: `rows replaced by the event: base ${A.r.mut.rem}, branch ${B.r.mut.rem}`, ids: [A.r.id, B.r.id], replaced: [A.r.mut.rem, B.r.mut.rem] });
  compare(`${name}: branch, after the event vs a forced full redraw`, B.after, B.full);
}

// ---- the action bar: hover, focus, a menu on the row
const barOf = (x) => x.page.evaluate(async () => {
  await __full(); // the dumps above filled every bar
  const log = document.getElementById("log");
  const rows = [...log.querySelectorAll(":scope > .msg[data-id]")];
  const r = rows[rows.length - 4];
  r.scrollIntoView({ block: "center" });
  await __frame();
  const b = r.getBoundingClientRect();
  return { id: r.dataset.id, x: b.left + Math.min(300, b.width / 2), y: b.top + 12 };
});
for (const how of ["hover", "focus", "menu"]) {
  const got = await Promise.all(sides.map(async (x) => {
    const t = await barOf(x);
    const before = await x.page.evaluate((id) => document.querySelector(`#log .msg[data-id="${id}"] > .actions`).childElementCount, t.id);
    if (how === "hover") await x.page.mouse.move(t.x, t.y);
    else if (how === "focus") await x.page.evaluate((id) => { const r = document.querySelector(`#log .msg[data-id="${id}"]`); const f = r.querySelector("button, a, [tabindex]"); (f || r).focus(); }, t.id);
    else await x.page.mouse.click(t.x, t.y, { button: "right" });
    await x.page.waitForTimeout(150);
    const bar = await x.page.evaluate((id) => {
      const r = document.querySelector(`#log .msg[data-id="${id}"]`), a = r.querySelector(":scope > .actions");
      return { html: a.outerHTML, display: getComputedStyle(a).display, cls: r.className, n: a.childElementCount };
    }, t.id);
    await x.page.keyboard.press("Escape");
    await x.page.mouse.move(5, 5);
    await x.page.waitForTimeout(100);
    return { before, bar };
  }));
  const [A, B] = got;
  const ok = A.bar.html === B.bar.html && A.bar.display === B.bar.display && A.bar.cls === B.bar.cls;
  allOk = ok && allOk;
  console.log(`${ok ? "same" : "DIFF"}  action bar after ${how}: buttons ${A.bar.n}/${B.bar.n} (before: ${A.before}/${B.before}), display ${A.bar.display}/${B.bar.display}, row class "${A.bar.cls}" / "${B.bar.cls}"`);
  results.push({ step: "action bar after " + how, same: ok, base: A, branch: B });
}

// ---- bob, in the same browser: a stream into the open channel, then rows alice misses (a catch-up)
for (const x of sides) {
  x.bob = (await open(x.ctx, x.page.url().replace(/\?.*$/, ""), "bob")).page;
  await x.bob.waitForFunction(() => [...hiveGov.S.servers.values()].some((v) => v.name === "Bench" && v.channels && v.channels.size), null, { timeout: 60000 });
  await x.bob.evaluate(async () => {
    const s = [...hiveGov.S.servers.values()].find((v) => v.name === "Bench");
    const ch = [...s.channels.values()].find((c) => c.name === "general").id;
    if (hiveGov.S.current !== s.id) await hiveGov.openServer(s.id, ch); else if (s.current !== ch) await hiveChan.openChannel(s, ch);
  });
  await settle(x.bob, 500);
  await x.page.bringToFront();
  await x.page.evaluate(async () => { await __full(); const log = document.getElementById("log"); log.scrollTop = log.scrollHeight; await __frame(); });
  await settle(x.page, 300);
}
// the same events on both sides: a fixed sequence, picked from bob's rows (the same on both)
const bobRun = (x, n, seed, mute) => x.bob.evaluate(async ([n, seed, mute]) => {
  const s = [...hiveGov.S.servers.values()].find((v) => v.name === "Bench");
  const ch = [...s.channels.values()].find((c) => c.name === "general").id;
  const box = hiveChan.boxFor(s, ch);
  const real = BroadcastChannel.prototype.postMessage;
  if (mute) BroadcastChannel.prototype.postMessage = function (m) { if (!(m && m.type === "row")) return real.call(this, m); }; // alice misses these rows
  try {
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const ids = () => box.rows.filter((m) => !m.local && !m.deleted).map((m) => m.id);
    for (let i = 0; i < n; i++) {
      const all = ids(), r = rnd();
      if (i === 3) await hiveGov.sendEvent(s, ch, { k: "msg", t: "a custom emoji token <:blob:123456789012345678> here" });
      else if (r < 0.55) await hiveGov.sendEvent(s, ch, { k: "msg", t: "stream " + i + (i % 3 ? "" : " with a longer line that may wrap in the log at this width, and 🎉") });
      else if (r < 0.65) await hiveGov.sendEvent(s, ch, { k: "msg", t: "a reply " + i, re: all[all.length - 1 - Math.floor(rnd() * 5)] });
      else if (r < 0.8) await hiveGov.sendEvent(s, ch, { k: "react", ref: all[all.length - 1 - Math.floor(rnd() * 4)], e: ["👍", "🔥", "😂"][i % 3], on: true });
      else if (r < 0.9) await hiveGov.sendEvent(s, ch, { k: "react", ref: all[Math.floor(rnd() * (all.length - 60))], e: "👀", on: rnd() < 0.7 });
      else { const mine = box.rows.filter((m) => m.s === s.me && m.t && !m.local).slice(-3); if (mine.length) await hiveGov.sendEvent(s, ch, { k: "edit", ref: mine[0].id, t: "bob edited " + i + " " + "x".repeat(Math.floor(rnd() * 120)) }); }
      if (!mute && i % 5 === 4) await new Promise((r) => setTimeout(r, 30));
    }
  } finally { BroadcastChannel.prototype.postMessage = real; }
  const db = JSON.parse(localStorage.getItem("hive-demo-rows-" + s.id) || "[]");
  return db.length ? db[db.length - 1].id : 0; // the newest row in the demo table, as bob's page sees it
}, [n, seed, mute]);
async function afterBob(name) {
  const out = await Promise.all(sides.map(async (x) => {
    await settle(x.page, 800, 20000);
    const after = await x.page.evaluate(() => __dump(true));
    await x.page.evaluate(() => __full());
    await settle(x.page, 300);
    return { after, full: await x.page.evaluate(() => __dump(true)) };
  }));
  compare(`${name}: base vs branch`, out[0].after, out[1].after, { note: `distance from the bottom ${Math.round(out[0].after.dist)}/${Math.round(out[1].after.dist)}` });
  compare(`${name}: branch vs a forced full redraw`, out[1].after, out[1].full);
}
await Promise.all(sides.map((x) => bobRun(x, 40, 7, false)));
await afterBob("bob streams 40 events, alice at the bottom");

// alice sends through the composer while scrolled up: a message goes to the bottom, a reply stays where it was
for (const [label, up, reply] of [["a message, 600 px up", 600, false], ["a reply, 600 px up", 600, true], ["a reply, 80 px up", 80, true]]) {
  const d = await Promise.all(sides.map(async (x) => {
    const A = x.page;
    await A.evaluate((up) => { const log = document.getElementById("log"); log.scrollTop = log.scrollHeight - log.clientHeight - up; }, up);
    await settle(A, 300);
    if (reply) await A.evaluate(() => { // Reply on the last row fully in view (its bar's button: a hover first makes it in a branch with lazy bars)
      const log = document.getElementById("log"), lr = log.getBoundingClientRect();
      const r = [...log.querySelectorAll(":scope > .msg[data-id]")].filter((y) => { const b = y.getBoundingClientRect(); return b.top > lr.top + 30 && b.bottom < lr.bottom - 10; }).slice(-1)[0];
      r.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      r.querySelector(':scope > .actions button[title="Reply"]').click();
    });
    await A.click("#text");
    await A.keyboard.type((reply ? "my reply, " : "my message, ") + label);
    await A.keyboard.press("Enter");
    await A.mouse.move(5, 5);
    await settle(A, 600);
    return A.evaluate(() => { const log = document.getElementById("log"); return Math.round(log.scrollHeight - log.scrollTop - log.clientHeight); });
  }));
  const ok = d[0] === d[1];
  allOk = ok && allOk;
  console.log(`${ok ? "same" : "DIFF"}  alice sends ${label}: distance from the bottom after it ${d.join("/")}`);
  results.push({ step: "alice sends " + label, dist: d, same: ok });
}
{
  // bob's page acknowledges alice's rows in batches (ACK_DLV_MS, 1.5 s; reads after 0.5 s): "Sent" turns into
  // "Delivered" / "Seen" whenever that comes, so wait for it on both sides
  await Promise.all(sides.map(async (x) => { await x.page.waitForTimeout(2500); await settle(x.page, 300); }));
  const [a, b] = await dumps(true);
  compare("after alice's messages: base vs branch", a, b);
}

// a catch-up: 60 rows alice's page didn't get live, then catchUp (as when the socket comes back)
await Promise.all(sides.map(async (x) => { await x.page.evaluate(async () => { const log = document.getElementById("log"); log.scrollTop = log.scrollHeight; await __frame(); }); await settle(x.page, 300); }));
const lastIds = await Promise.all(sides.map((x) => bobRun(x, 60, 11, true)));
// Chromium hands localStorage writes to the browser's other pages a moment later, not at once: wait until alice's page
// sees bob's newest row in the demo table. A catch-up of its own may be running already (focus or visibility while
// bob sent): wait for it, then one more, so every row is in on both sides.
await Promise.all(sides.map((x, i) => x.page.evaluate(async (last) => {
  const { s } = __by("Bench", "general");
  const seen = () => { const db = JSON.parse(localStorage.getItem("hive-demo-rows-" + s.id) || "[]"); return db.length && db[db.length - 1].id >= last; };
  for (let t = 0; !seen() && t < 500; t++) await new Promise((r) => setTimeout(r, 20));
  const idle = async () => { while (s.catching) await new Promise((r) => setTimeout(r, 20)); };
  await idle(); await hiveProt.catchUp(s); await idle();
}, lastIds[i])));
await afterBob("catch-up of 60 missed rows");

const errs = { base: realErrors(errors.base), branch: realErrors(errors.branch) };
console.log("page errors:", JSON.stringify(errs));
const blocked = (list) => list.filter((e) => e.startsWith("blocked")).reduce((m, e) => { const h = (/https?:\/\/([^/]+)/.exec(e) || [0, "(console line)"])[1]; m[h] = (m[h] || 0) + 1; return m; }, {});
console.log("blocked requests (left out above):", JSON.stringify({ base: blocked(errors.base), branch: blocked(errors.branch) }));
if (errs.base.length || errs.branch.length) allOk = false;
if (OUT) writeFileSync(OUT, JSON.stringify({ results, errors: errs }, null, 1));
console.log(allOk ? "ALL SAME" : "SOME DIFFERENCES (see above)");
await browser.close();
process.exit(allOk ? 0 : 1);
