// tools/bench/boot.mjs: start-up timing, base vs branch, in demo mode from the same demo state (seed.mjs), as medians
// over several runs (base and branch take turns going first). Each run is a fresh browser context.
//
//   NODE_PATH=<node_modules with playwright> node tools/bench/boot.mjs <base url> <branch url> <state.json> [runs]
//   e.g. LAG=100 node tools/bench/boot.mjs http://127.0.0.1:8791/ http://127.0.0.1:8792/ /tmp/seed-account.json 7
//
//   LAG=<ms>      every read of the demo database (history) waits that long first, like a round trip to the real one
//                 (localStorage "hive-demo-lag", in src/core/transport.js since 13 Dec 2026: an older base doesn't have
//                 it, so compare such a base only with LAG unset). The demo account's calls always take 120 ms.
//   THROTTLE=<n>  slows the CPU down n times (Chromium's throttling; default 1, no slowdown)
//   SECOND=1      a later start of the app: boot once in a tab, close it, then measure a boot in a new tab of the same
//                 browser profile (localStorage kept, sessionStorage new)
//
// Needs Playwright with its Chromium (see env.mjs; HIVE_SB there if jsDelivr can't be reached) and both checkouts
// served by tools/serve-dev.mjs (one port each). Use a state from `ACCOUNT=1 node tools/bench/seed.mjs ...` to have the
// account's read markers and a DM in the boot.
//
// The numbers, all from alice's page (?demo=alice), in ms since the navigation started:
//   rows shown  the first messages are in #log and the frame after that has been drawn
//   DMs ready   a DM is loaded (only with DMs in the state)
//   dcl         DOMContentLoaded
// Then the place boot opened and how many DMs there are, from the first run (they should match).
import { launch, context, settle, realErrors, median } from "./env.mjs";

const [BASE, BRANCH, STATE, RUNS = "5"] = process.argv.slice(2);
if (!BASE || !BRANCH || !STATE) { console.error("usage: node tools/bench/boot.mjs <base url> <branch url> <state.json> [runs]"); process.exit(2); }
const LAG = Number(process.env.LAG) || 0, THROTTLE = Number(process.env.THROTTLE) || 1;
const browser = await launch();
const R = { base: [], branch: [] }, errors = { base: [], branch: [] };

// the clocks, in the page before Hive's code runs
function clocks(lag) {
  if (window !== top || location.protocol === "about:") return;
  try { localStorage.setItem("hive-demo-lag", String(lag)); } catch {}
  const B = window.__boot = {};
  const after = (k) => requestAnimationFrame(() => setTimeout(() => { if (!B[k]) B[k] = performance.now(); }, 0));
  document.addEventListener("readystatechange", () => { // "interactive" comes before deferred scripts (app.js) run
    const log = document.getElementById("log");
    if (document.readyState !== "interactive" || !log) return;
    new MutationObserver(() => { if (!B.rowsAt && log.querySelector(":scope > .msg")) { B.rowsAt = performance.now(); after("rows"); } })
      .observe(log, { childList: true });
  });
  const poll = setInterval(() => {
    const d = window.hiveDm;
    if (d && d.S && !B.dms && [...d.S.servers.values()].some((s) => s.dm && s.ready)) B.dms = performance.now();
    if (B.rows && performance.now() > 20000) clearInterval(poll);
  }, 5);
}

async function boot(page, url) {
  await page.goto(url + "?demo=alice");
  await page.waitForFunction(() => window.__boot && window.__boot.rows, null, { timeout: 60000 });
  await settle(page, 500, 20000);
}

async function one(side, url) {
  const ctx = await context(browser, { state: STATE, errors: errors[side] });
  await ctx.addInitScript(clocks, LAG);
  if (process.env.SECOND) { const p0 = await ctx.newPage(); await boot(p0, url); await settle(p0, 1500, 20000); await p0.close(); }
  const page = await ctx.newPage();
  if (THROTTLE > 1) await (await ctx.newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: THROTTLE });
  await boot(page, url);
  const r = await page.evaluate(() => {
    const d = window.hiveDm, s = d.cur();
    return { ...window.__boot, dcl: performance.getEntriesByType("navigation")[0].domContentLoadedEventStart,
      place: d.S.home && !s ? "Home" : s ? (s.dm ? "DM " : "") + s.name : "-", dmCount: d.dmList().length };
  });
  await ctx.close();
  return r;
}

for (let i = 0; i < +RUNS; i++) {
  for (const side of i % 2 ? ["branch", "base"] : ["base", "branch"]) R[side].push(await one(side, side === "base" ? BASE : BRANCH));
  process.stderr.write(`run ${i + 1}/${RUNS}\r`);
}
await browser.close();
const f = (v) => (Number.isFinite(v) ? String(Math.round(v)) : "-");
console.log(`boot, medians of ${RUNS} runs, LAG ${LAG} ms, THROTTLE ${THROTTLE}x${process.env.SECOND ? ", a later start" : ""}`);
for (const side of ["base", "branch"]) {
  const m = (k) => median(R[side].map((x) => x[k]).filter((v) => v != null));
  console.log(side.padEnd(7), "rows shown", f(m("rows")).padStart(5), "  DMs ready", f(m("dms")).padStart(5), "  dcl", f(m("dcl")).padStart(4),
    "  | runs:", R[side].map((x) => f(x.rows)).join(" "), "|", R[side][0].place + ",", R[side][0].dmCount, "DMs");
}
const bad = Object.fromEntries(Object.entries(errors).map(([k, v]) => [k, realErrors(v)]));
console.log("page errors:", JSON.stringify(bad));
process.exit(bad.base.length || bad.branch.length ? 1 : 0);
