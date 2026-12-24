// Shared Playwright setup for the demo-mode benches and DOM checks in tools/bench/ (seed.mjs, dom.mjs, speed.mjs).
//
// Needs Playwright and its Chromium, which are not dependencies of this repo (nothing is added to it): run the
// scripts with NODE_PATH pointing at a node_modules that has playwright, for example
//   NODE_PATH=$(npm root -g) node tools/bench/seed.mjs ...
// Each Hive checkout is served by its own tools/serve-dev.mjs on its own port (base and branch side by side).
// Demo mode only (?demo=alice): the "database" is the browser's localStorage, nothing touches the real one.
//
// HIVE_SB=<file>: serve supabase-js from that file (its UMD build, dist/umd/supabase.js of @supabase/supabase-js
// 2.118.0) instead of jsDelivr, for machines that can't reach jsDelivr; index.html's integrity attribute is stripped
// for that. Other jsDelivr requests (emoji pictures) and video / GIF hosts are aborted either way, so every run
// sees the same thing; DOM dumps turn an emoji picture back into its character (see dumpNorm).
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const SB = process.env.HIVE_SB ? readFileSync(process.env.HIVE_SB) : null;
export const VIEW = { width: 1280, height: 800 };

export function launch(args = []) { return chromium.launch({ args: ["--js-flags=--expose-gc", ...args] }); }

// a browser context with the routes above. state: a storageState file (seed.mjs) or null. users: demo names whose
// setup wizard is skipped. view: more for newContext (a phone's size, touch). errors: every page error, console error
// and failed request goes in (aborted requests to the blocked hosts are listed as "blocked:" so a report can leave
// them out)
export async function context(browser, { state = null, users = ["alice", "bob"], errors = [], view = null } = {}) {
  const ctx = await browser.newContext({ viewport: VIEW, ...(view || {}), ...(state ? { storageState: state } : {}) });
  if (SB) {
    await ctx.route(/cdn\.jsdelivr\.net\/npm\/@supabase/, (r) => r.fulfill({ status: 200, contentType: "text/javascript", body: SB }));
    await ctx.route(/\/index\.html$|\/(\?.*)?$/, async (r) => {
      const res = await r.fetch();
      r.fulfill({ response: res, body: (await res.text()).replace(/\s+integrity="[^"]*"/g, "") });
    });
  }
  await ctx.route((u) => /cdn\.jsdelivr\.net|klipy|giphy|ytimg|tenor|youtube/.test(u.href) && !(SB && /npm\/@supabase/.test(u.href)), (r) => r.abort());
  await ctx.addInitScript((us) => {
    for (const u of us) try { localStorage.setItem("hive-as-" + u + ":hive-setup-done", "1"); } catch {}
    // the frame helper the scripts use: resolves once the next frame has been drawn (two frames, then a task)
    window.__frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0))));
  }, users);
  ctx.on("page", (p) => watch(p, errors));
  return ctx;
}
const BLOCKED = /cdn\.jsdelivr\.net|klipy|giphy|ytimg|tenor|youtube/;
function watch(page, errors) {
  const tag = () => { try { return new URL(page.url()).search; } catch { return ""; } };
  page.on("pageerror", (e) => errors.push(`pageerror ${tag()}: ${e.message}`));
  page.on("requestfailed", (r) => errors.push((BLOCKED.test(r.url()) ? "blocked: " : "requestfailed: ") + r.url().slice(0, 160)));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const t = m.text();
    // Chromium logs each aborted request once more as a console error, without its address
    if (/^Failed to load resource: net::ERR_FAILED$/.test(t)) return errors.push("blocked (console): " + t);
    errors.push(`console ${tag()}: ${t.slice(0, 300)}`);
  });
}
// what a report should call a failure: everything but the aborted requests to blocked hosts
export const realErrors = (errors) => errors.filter((e) => !e.startsWith("blocked"));

// open ?demo=<user> on base and wait until Hive's demo hooks are there and the open server is drawn
export async function open(ctx, base, user = "alice", { throttle = 1, page = null } = {}) {
  page = page || await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  if (throttle > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: throttle });
  await page.goto(base + "?demo=" + user);
  await page.waitForFunction(() => window.hiveGov && window.hiveGov.S && window.hiveChan, null, { timeout: 60000 });
  return { page, cdp };
}

// wait until the main thread has been quiet for `quiet` ms (a 10 ms timer kept coming on time), at most `max` ms
export async function settle(page, quiet = 400, max = 15000) {
  await page.evaluate(async ([quiet, max]) => {
    const t0 = performance.now();
    let prev = t0, calm = t0;
    await new Promise((done) => {
      const tick = () => {
        const n = performance.now();
        if (n - prev > 40) calm = n; // this tick came late: something ran in between
        prev = n;
        if (n - calm >= quiet || n - t0 > max) return done();
        setTimeout(tick, 10);
      };
      setTimeout(tick, 10);
    });
  }, [quiet, max]);
}

export const median = (a) => { const v = [...a].sort((x, y) => x - y); return v.length ? v[Math.floor(v.length / 2)] : NaN; };
export const fmt = (v) => (Number.isFinite(v) ? Math.round(v) : "-");
