// tools/bench/speed.mjs: base vs branch timings in demo mode, on a slowed-down CPU (4x by default, like a mid-range
// phone), as medians over several runs. Every run starts base and branch from the same demo state (seed.mjs) in fresh
// browser contexts, one after the other (which one goes first alternates), and does the same steps on both.
//
//   NODE_PATH=<node_modules with playwright> node tools/bench/speed.mjs <base url> <branch url> <state.json> [runs] [out.json]
//   e.g. node tools/bench/speed.mjs http://127.0.0.1:8791/ http://127.0.0.1:8792/ /tmp/seed.json 7 /tmp/speed.json
//   THROTTLE=<n> sets the slowdown (Chromium's CPU throttling, alice's page only; default 4).
//   QUICK=1 stops after the boot, the reactions, the edits and the first openings (#two, server Other and back to
//   Bench, #big): more runs of the noisiest steps in less time.
//
// Needs Playwright with its Chromium (see env.mjs; HIVE_SB there if jsDelivr can't be reached) and both checkouts
// served by tools/serve-dev.mjs (one port each). Demo mode only. Run nothing else heavy on the machine meanwhile.
//
// The numbers, all from alice's page:
//   ms      from the start of a step until the frame that shows its result has been drawn (checked in each
//           requestAnimationFrame; the time is taken in a task right after that frame, so its style, layout and
//           paint are in). Includes what the step itself costs the same on both sides (signing and sealing an event,
//           the demo database in localStorage)
//   busy    main-thread time (Chrome's TaskDuration) from the start of a step until 1.2 s after it, so work a step
//           leaves for later (read scans, seen heads, a redraw on a timer) counts too; "idle" is that window with
//           nothing happening (tickers), the floor under every busy number
//   layout  the part of busy that was style and layout (RecalcStyleDuration + LayoutDuration)
// Steps: boot (?demo=alice opens Bench #general: first rows shown, busy and layout until the page is quiet, DOM
// elements); a reaction (on 3 rows near the bottom); an edit of one of my messages (3); #two opened (not loaded
// yet); back to #general, a loaded channel (twice); server Other (first visit), back to Bench, Other, Bench; #big opened,
// "Load older" twice (600 messages), then one of my messages there deleted, which redraws the whole log on both
// sides (3); bob's page (not slowed) streams 60 events into #general (alice's busy time); 150 rows from bob that
// alice's page didn't get live, then a catch-up.
import { writeFileSync } from "node:fs";
import { launch, context, open, settle, realErrors, median } from "./env.mjs";

const [BASE, BRANCH, STATE, RUNS = "7", OUT] = process.argv.slice(2);
if (!BASE || !BRANCH || !STATE) { console.error("usage: node tools/bench/speed.mjs <base url> <branch url> <state.json> [runs] [out.json]"); process.exit(2); }
const THROTTLE = Number(process.env.THROTTLE) || 4;
const browser = await launch();
const T = { base: {}, branch: {} }; // side -> step -> measure -> [samples]
const errors = { base: [], branch: [] };
const order = [];
const put = (side, key, what, v) => (((T[side][key] ||= {})[what] ||= []).push(v));
const metrics = async (cdp) => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
const busyOf = (m0, m1) => ({ busy: (m1.TaskDuration - m0.TaskDuration) * 1000, layout: (m1.LayoutDuration - m0.LayoutDuration + m1.RecalcStyleDuration - m0.RecalcStyleDuration) * 1000 });

// alice's page, slowed down, with the boot clock and the "shown" helper in it before Hive's code runs
async function alice(side, url) {
  const ctx = await context(browser, { state: STATE, errors: errors[side] });
  await ctx.addInitScript(() => {
    // boot: when rows were first in #log and when the frame after that was drawn (and the same for its last change
    // before the measuring ends, which so far has always been that same drawing)
    const B = window.__boot = { first: 0, firstShown: 0, last: 0, lastShown: 0 };
    const after = (k) => requestAnimationFrame(() => setTimeout(() => { B[k] = performance.now(); }, 0));
    document.addEventListener("readystatechange", () => { // "interactive" comes before deferred scripts (app.js) run
      const log = document.getElementById("log");
      if (document.readyState !== "interactive" || !log) return;
      new MutationObserver(() => {
        B.last = performance.now(); after("lastShown");
        if (!B.first && log.querySelector(":scope > .msg")) { B.first = B.last; after("firstShown"); }
      }).observe(log, { childList: true });
    });
    // resolves with the time right after the first frame in which done() holds
    window.__shown = (done = () => true, max = 60000) => new Promise((resolve) => {
      const t0 = performance.now();
      const tick = () => {
        if (done()) return setTimeout(() => resolve(performance.now()), 0);
        if (performance.now() - t0 > max) return resolve(NaN);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    window.__here = () => { const s = hiveGov.S.servers.get(hiveGov.S.current); return { s, chId: s.current, box: hiveChan.boxFor(s, s.current) }; };
    window.__by = (srvName, chName) => {
      const s = [...hiveGov.S.servers.values()].find((x) => x.name === srvName);
      return { s, c: s && chName ? [...s.channels.values()].find((x) => x.name === chName) : null };
    };
  });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Performance.enable");
  if (THROTTLE > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: THROTTLE });
  await page.goto(url + "?demo=alice");
  return { side, url, ctx, page, cdp };
}

// one measured step: fn runs in alice's page and returns { ms } (or { err })
async function step(x, key, fn, arg) {
  await settle(x.page, 300);
  await x.page.evaluate(() => window.gc && gc());
  const m0 = await metrics(x.cdp);
  const r = await x.page.evaluate(fn, arg);
  await x.page.waitForTimeout(1200);
  const m1 = await metrics(x.cdp);
  if (!r || r.err) throw new Error(`${x.side}, ${key}: ${r ? r.err : "nothing back"}`);
  const b = busyOf(m0, m1);
  if (r.ms != null) put(x.side, key, "ms", r.ms);
  put(x.side, key, "busy", b.busy);
  put(x.side, key, "layout", b.layout);
  for (const [k, v] of Object.entries(r)) if (k !== "ms") put(x.side, key, k, v);
  return r;
}

// page side of the steps
const react = async ([k, e]) => {
  const { s, chId } = __here();
  const rows = [...document.querySelectorAll("#log > .msg[data-id]")];
  const row = rows[rows.length - 1 - k * 4];
  if (!row) return { err: "no row" };
  const sel = `#log > .msg[data-id="${CSS.escape(row.dataset.id)}"]`;
  const t0 = performance.now();
  await hiveChan.sendEvent(s, chId, { k: "react", ref: row.dataset.id, e, on: true });
  const t1 = await __shown(() => { const r = document.querySelector(sel); return !!r && [...r.querySelectorAll(".react")].some((b) => b.textContent.includes(e)); });
  return { ms: t1 - t0 };
};
const edit = async ([k, t]) => {
  const { s, chId, box } = __here();
  const mine = box.rows.filter((m) => m.s === s.me && m.t && !m.deleted && !m.local && !box.rows.some((x) => x.re === m.id)
    && document.querySelector(`#log > .msg[data-id="${CSS.escape(m.id)}"] .text`));
  const m = mine[mine.length - 1 - k];
  if (!m) return { err: "no message of mine to edit" };
  const sel = `#log > .msg[data-id="${CSS.escape(m.id)}"] .text`;
  const t0 = performance.now();
  await hiveChan.sendEvent(s, chId, { k: "edit", ref: m.id, t });
  const t1 = await __shown(() => { const r = document.querySelector(sel); return !!r && r.textContent.includes(t); });
  return { ms: t1 - t0 };
};
const toChannel = async ([srv, ch]) => {
  const { s, c } = __by(srv, ch);
  const t0 = performance.now();
  await hiveChan.openChannel(s, c.id);
  const t1 = await __shown();
  return { ms: t1 - t0, rows: document.querySelectorAll("#log > .msg").length };
};
const toServer = async (srv) => {
  const { s } = __by(srv);
  const t0 = performance.now();
  await hiveGov.openServer(s.id);
  const t1 = await __shown();
  return { ms: t1 - t0, rows: document.querySelectorAll("#log > .msg").length };
};
const del = async (k) => { // one of my messages in view, deleted: a full redraw (scheduleRender) on both sides
  const { s, chId, box } = __here();
  const log = document.getElementById("log"), lr = log.getBoundingClientRect();
  const mine = box.rows.filter((m) => m.s === s.me && !m.deleted && !m.local).filter((m) => {
    const r = document.querySelector(`#log > .msg[data-id="${CSS.escape(m.id)}"]`);
    if (!r) return false;
    const b = r.getBoundingClientRect();
    return b.bottom > lr.top && b.top < lr.bottom;
  });
  const m = mine[mine.length - 1 - k];
  if (!m) return { err: "no message of mine in view" };
  const sel = `#log > .msg[data-id="${CSS.escape(m.id)}"]`;
  const rows = log.querySelectorAll(":scope > .msg").length;
  const t0 = performance.now();
  await hiveChan.sendEvent(s, chId, { k: "del", ref: m.id });
  const t1 = performance.now();
  const t2 = await __shown(() => !document.querySelector(sel));
  return { ms: t2 - t0, redraw: t2 - t1, rows };
};
const catchUp = async (lastId) => {
  const { s } = __by("Bench");
  while (s.catching) await new Promise((r) => setTimeout(r, 20)); // (one of its own, from focus)
  if (document.querySelector(`#log > .msg[data-id="${lastId}"]`)) return { err: "the rows came in before the catch-up" };
  const t0 = performance.now();
  await hiveProt.catchUp(s);
  const t1 = await __shown(() => !!document.querySelector(`#log > .msg[data-id="${lastId}"]`));
  return { ms: t1 - t0, rows: document.querySelectorAll("#log > .msg").length };
};

// bob (not slowed down): n events into Bench #general, a fixed sequence; mute: alice's page doesn't get the rows live
const bobRun = (bob, n, seed, mute, tag) => bob.evaluate(async ([n, seed, mute, tag]) => {
  const s = [...hiveGov.S.servers.values()].find((v) => v.name === "Bench");
  const ch = [...s.channels.values()].find((c) => c.name === "general").id;
  const box = hiveChan.boxFor(s, ch);
  const real = BroadcastChannel.prototype.postMessage;
  if (mute) BroadcastChannel.prototype.postMessage = function (m) { if (!(m && m.type === "row")) return real.call(this, m); };
  try {
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const ids = () => box.rows.filter((m) => !m.local && !m.deleted).map((m) => m.id);
    for (let i = 0; i < n; i++) {
      const all = ids(), r = rnd();
      if (r < 0.55) await hiveGov.sendEvent(s, ch, { k: "msg", t: tag + " " + i + (i % 3 ? "" : " with a longer line that may wrap in the log at this width, and 🎉") });
      else if (r < 0.65) await hiveGov.sendEvent(s, ch, { k: "msg", t: "a reply " + i, re: all[all.length - 1 - Math.floor(rnd() * 5)] });
      else if (r < 0.8) await hiveGov.sendEvent(s, ch, { k: "react", ref: all[all.length - 1 - Math.floor(rnd() * 4)], e: ["👍", "🔥", "😂"][i % 3], on: true });
      else if (r < 0.9) await hiveGov.sendEvent(s, ch, { k: "react", ref: all[Math.floor(rnd() * (all.length - 60))], e: "👀", on: rnd() < 0.7 });
      else { const mine = box.rows.filter((m) => m.s === s.me && m.t && !m.local).slice(-3); if (mine.length) await hiveGov.sendEvent(s, ch, { k: "edit", ref: mine[0].id, t: "bob edited " + i + " " + "x".repeat(Math.floor(rnd() * 120)) }); }
      if (!mute && i % 5 === 4) await new Promise((r) => setTimeout(r, 30));
    }
    const end = await hiveGov.sendEvent(s, ch, { k: "msg", t: tag + " end" });
    return String(end.id);
  } finally { BroadcastChannel.prototype.postMessage = real; }
}, [n, seed, mute, tag]);

async function run(side, url, i) {
  const x = await alice(side, url);
  const { page } = x;
  // ---- boot
  await page.waitForFunction(() => window.hiveGov && document.querySelectorAll("#log > .msg").length > 50, null, { timeout: 120000 });
  await settle(page, 1000, 60000);
  const boot = await page.evaluate(() => ({ ...__boot, nodes: document.getElementsByTagName("*").length, rows: document.querySelectorAll("#log > .msg").length }));
  const mb = await metrics(x.cdp);
  put(side, "boot: first rows shown (from navigation)", "ms", boot.firstShown);
  if (Math.abs(boot.lastShown - boot.firstShown) > 50) console.log(`  (${side}: the log was drawn again after the first rows, ${Math.round(boot.lastShown)} ms)`);
  put(side, "boot: main thread until quiet", "busy", mb.TaskDuration * 1000);
  put(side, "boot: main thread until quiet", "layout", (mb.LayoutDuration + mb.RecalcStyleDuration) * 1000);
  put(side, "boot: DOM elements in the page", "n", boot.nodes);
  put(side, "boot: rows in #log", "n", boot.rows);
  await page.evaluate(async () => { const log = document.getElementById("log"); log.scrollTop = log.scrollHeight; });
  await step(x, "idle: 1.2 s with nothing happening", () => ({}));
  // ---- reactions and edits (Bench #general, at the bottom)
  for (const [k, e] of [[0, "🍕"], [1, "🚀"], [2, "🌟"]]) await step(x, "reaction", react, [k, e]);
  for (const k of [0, 1, 2]) await step(x, "edit of my message", edit, [k, "edited for the bench, " + k + " 🙂"]);
  // ---- channels and servers
  if (process.env.QUICK) {
    await step(x, "open a channel not loaded yet (#two)", toChannel, ["Bench", "two"]);
    await step(x, "server switch, first visit (Other)", toServer, "Other");
    await step(x, "server switch back to a loaded one (Bench, to #two)", toServer, "Bench");
    await step(x, "open a channel not loaded yet (#big)", toChannel, ["Bench", "big"]);
    return x.ctx.close();
  }
  await step(x, "open a channel not loaded yet (#two)", toChannel, ["Bench", "two"]);
  await step(x, "back to a loaded channel (#general)", toChannel, ["Bench", "general"]);
  await step(x, "to a loaded channel (#two)", toChannel, ["Bench", "two"]);
  await step(x, "back to a loaded channel (#general)", toChannel, ["Bench", "general"]);
  await step(x, "server switch, first visit (Other)", toServer, "Other");
  await step(x, "server switch back to a loaded one (Bench)", toServer, "Bench");
  await step(x, "server switch to a loaded one (Other)", toServer, "Other");
  await step(x, "server switch back to a loaded one (Bench)", toServer, "Bench");
  // ---- a 600-row log: #big, "Load older" twice; deleting one of my messages redraws it all
  await step(x, "open a channel not loaded yet (#big)", toChannel, ["Bench", "big"]);
  for (let k = 0; k < 2; k++) {
    await page.evaluate(async () => {
      const { box } = __here(), n = box.rows.length;
      document.querySelector("#log > button.older").click();
      for (let t = 0; box.rows.length === n && t < 600; t++) await new Promise((r) => setTimeout(r, 50));
    });
    await settle(page, 500, 30000);
  }
  await page.evaluate(async () => { const log = document.getElementById("log"); log.scrollTop = log.scrollHeight; });
  await settle(page, 500);
  put(side, "#big after two Load older: rows in #log", "n", await page.evaluate(() => document.querySelectorAll("#log > .msg").length));
  put(side, "#big after two Load older: DOM elements in the page", "n", await page.evaluate(() => document.getElementsByTagName("*").length));
  for (const k of [0, 1, 2]) await step(x, "full redraw of #big (600 messages): a delete", del, k);
  // ---- bob: a live stream, then rows alice misses and a catch-up (Bench #general)
  await step(x, "back to a loaded channel (#general), after #big", toChannel, ["Bench", "general"]);
  const bob = (await open(x.ctx, url, "bob")).page;
  await bob.waitForFunction(() => [...hiveGov.S.servers.values()].some((v) => v.name === "Bench" && v.ready && v.channels && v.channels.size), null, { timeout: 60000 });
  await bob.evaluate(async () => { // bob in Bench #general too (his rows to reply and react to)
    const s = [...hiveGov.S.servers.values()].find((v) => v.name === "Bench");
    const ch = [...s.channels.values()].find((c) => c.name === "general").id;
    if (hiveGov.S.current !== s.id) await hiveGov.openServer(s.id, ch); else if (s.current !== ch) await hiveChan.openChannel(s, ch);
  });
  await settle(bob, 500);
  await page.bringToFront();
  await page.evaluate(async () => { const log = document.getElementById("log"); log.scrollTop = log.scrollHeight; });
  await settle(page, 500);
  {
    await page.evaluate(() => window.gc && gc());
    const m0 = await metrics(x.cdp);
    const last = await bobRun(bob, 60, 7 + i, false, "stream");
    await page.waitForFunction((id) => !!document.querySelector(`#log > .msg[data-id="${id}"]`), last, { timeout: 60000 });
    await page.waitForTimeout(1200);
    const b = busyOf(m0, await metrics(x.cdp));
    put(side, "a live stream of 60 events from bob", "busy", b.busy);
    put(side, "a live stream of 60 events from bob", "layout", b.layout);
    put(side, "a live stream of 60 events from bob", "rows", await page.evaluate(() => document.querySelectorAll("#log > .msg").length));
  }
  await page.evaluate(async () => { const log = document.getElementById("log"); log.scrollTop = log.scrollHeight; });
  const last = await bobRun(bob, 150, 11 + i, true, "missed");
  // Chromium passes localStorage writes on to the browser's other pages a moment later: wait until alice's sees the last
  await page.waitForFunction((id) => {
    const { s } = __by("Bench"), db = JSON.parse(localStorage.getItem("hive-demo-rows-" + s.id) || "[]");
    return db.length && Number(db[db.length - 1].id) >= Number(id);
  }, last, { timeout: 60000 });
  await step(x, "catch-up of 150 missed events", catchUp, last);
  await x.ctx.close();
}

const t0 = Date.now();
const N = Number(RUNS);
for (let i = 0; i < N; i++) {
  const two = i % 2 ? [["branch", BRANCH], ["base", BASE]] : [["base", BASE], ["branch", BRANCH]];
  for (const [side, url] of two) { await run(side, url, i); order.push(side); }
  console.log(`run ${i + 1}/${N} done (${Math.round((Date.now() - t0) / 1000)} s)`);
}

// ---- the table: medians, base vs branch
const rows = [];
for (const key of Object.keys(T.base)) for (const what of Object.keys(T.base[key])) {
  const a = T.base[key][what] || [], b = (T.branch[key] || {})[what] || [];
  const ma = median(a.filter(Number.isFinite)), mbr = median(b.filter(Number.isFinite));
  const q = (v, p) => { v = v.filter(Number.isFinite).sort((x, y) => x - y); return v.length ? v[Math.min(v.length - 1, Math.floor(p * v.length))] : NaN; };
  rows.push({ step: key, what, base: ma, branch: mbr, change: ma ? (mbr - ma) / ma * 100 : NaN, n: [a.length, b.length], mid: [[q(a, 0.25), q(a, 0.75)], [q(b, 0.25), q(b, 0.75)]] });
}
const f = (v) => (Number.isFinite(v) ? (Math.abs(v) >= 100 ? Math.round(v) : Math.round(v * 10) / 10) : "-");
console.log(`\nCPU slowed down ${THROTTLE}x, medians of ${N} runs (samples per side in the last column)\n`);
console.log("| step | measure | base | branch | change | samples | base middle half | branch middle half |\n|---|---|---:|---:|---:|---:|---:|---:|");
for (const r of rows) console.log(`| ${r.step} | ${r.what} | ${f(r.base)} | ${f(r.branch)} | ${Number.isFinite(r.change) ? (r.change > 0 ? "+" : "") + Math.round(r.change) + " %" : "-"} | ${r.n.join("/")} | ${r.mid[0].map(f).join("–")} | ${r.mid[1].map(f).join("–")} |`);
const errs = { base: realErrors(errors.base), branch: realErrors(errors.branch) };
console.log("\npage errors:", JSON.stringify(errs));
if (OUT) writeFileSync(OUT, JSON.stringify({ throttle: THROTTLE, runs: N, order, rows, samples: T, errors: errs }, null, 1));
await browser.close();
process.exit(errs.base.length || errs.branch.length ? 1 : 0);
