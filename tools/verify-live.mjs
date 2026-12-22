#!/usr/bin/env node
// Is the code Hive's site serves exactly what this checkout builds? For every file that runs in the browser: build it
// the way the "Deploy Hive" workflow does (tools/build.mjs, then tools/strip.mjs) and compare it byte for byte with the
// live one. The daily "Check the live site" workflow runs it on main; run it yourself on an up to date main:
//   node tools/verify-live.mjs [https://hive.kiripad.dev/]
// Exit code 0: the same. 1: a file differs (it is asked again for ten minutes first: a deploy may be going out, and the
// site's cache keeps a file for that long). It doesn't cover hive-plugins/ (a private repo; the app checks each plugin
// file against the plugin list's SHA-256).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp, buildStyle } from "./build.mjs";
import { stripCss, stripJs } from "./strip.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SITE = new URL(process.argv[2] || "https://hive.kiripad.dev/");
const TRIES = 11, PAUSE = 60e3;
const text = (f) => readFileSync(join(ROOT, f), "utf8");
const want = {
  "index.html": () => text("index.html"),
  "app.js": () => stripJs(buildApp(ROOT)),
  "style.css": () => stripCss(buildStyle(ROOT)),
  "theme.js": () => stripJs(text("theme.js")),
  "qr.js": () => stripJs(text("qr.js")),
  "config.js": () => text("config.js"),
  "sw.js": () => text("sw.js"),
  "manifest.json": () => text("manifest.json"),
  "plugins/sandbox.txt": () => text("plugins/sandbox.txt"),
  "calls/e2ee.js": () => text("calls/e2ee.js"),
  "calls/livekit-client.js": () => text("calls/livekit-client.js"),
  "calls/livekit-e2ee.js": () => text("calls/livekit-e2ee.js"),
};
const sha = (x) => createHash("sha256").update(x).digest("hex");

let left = Object.entries(want).map(([f, make]) => [f, sha(make())]);
for (let i = 1; ; i++) {
  const bad = [];
  for (const [f, h] of left) {
    let got;
    try {
      const r = await fetch(new URL(`${f}?verify=${Date.now()}`, SITE), { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20000) });
      got = r.ok ? sha(Buffer.from(await r.arrayBuffer())) : `HTTP ${r.status}`;
    } catch (e) { got = `no answer (${(e.cause && e.cause.code) || e.message})`; }
    if (got === h) console.log(`same     ${f}  ${h.slice(0, 16)}`);
    else bad.push([f, h, got]);
  }
  if (!bad.length) { console.log(`\n${SITE.href} serves exactly this checkout's code.`); break; }
  if (i === TRIES || process.env.ONCE) {
    for (const [f, h, got] of bad) console.log(`DIFFERS  ${f}: expected ${h.slice(0, 16)}, the site has ${got.slice(0, 40)}`);
    console.log(`\n${SITE.href} does NOT serve this checkout's code. Is the checkout an up to date main, and did the last "Deploy Hive" run work? If so, someone may have changed the site: don't use it, and check the GitHub and Cloudflare logins.`);
    process.exitCode = 1;
    break;
  }
  console.log(`${bad.map((x) => x[0]).join(", ")}: different or no answer, asking again in a minute (${i}/${TRIES - 1})`);
  left = bad.map(([f, h]) => [f, h]);
  await new Promise((r) => setTimeout(r, PAUSE));
}
