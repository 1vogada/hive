#!/usr/bin/env node
// Runs Hive's checks and Node tests, one after another, and sums them up (exit 1 if any failed).
//   node tools/test.mjs          everything below except theme-codes (about 3.5 minutes on its own)
//   node tools/test.mjs --all    with theme-codes
//   node tools/test.mjs mcp demo only the suites whose name contains one of these words
// Not in here, because they need a browser: the plugin attack tests (plugins/tests/run.js, in a ?demo tab) and the
// demo-mode benches and DOM checks (tools/bench/, Playwright).
import { spawn } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SUITES = [
  ["check: src/ modules, imports and names", ["tools/check.mjs"]],
  ["check: mcp/ modules, imports and names", ["tools/check-mcp.mjs"]],
  ["check: plugin sandbox CSP hashes", ["plugins/tests/check-sandbox.mjs"]],
  ["check: links and #anchors in the Markdown files", ["tools/check-links.mjs"]],
  ["strip-meta: location out of photos", ["tools/strip-meta.test.mjs"]],
  ["keys: changing the shortcuts", ["tools/keys.test.mjs"]],
  ["names: a channel's name in any alphabet", ["tools/names.test.mjs"]],
  ["settings: one set of them on several devices", ["tools/settings-merge.test.mjs"]],
  ["strip: the smaller files the deploy serves", ["tools/strip.test.mjs"]],
  ["calls: the ticket service and the worker's rules", ["tools/calls-server/test.mjs"]],
  ["push: the Edge Function that wakes closed Hives", ["tools/push.test.mjs"]],
  ["pace: presence updates never go over the limit that closes a channel", ["tools/pace.test.mjs"]],
  ["mcp: the MCP server vs app.js", ["mcp/test.mjs", "--offline"]],
  ["demo-users", ["tools/demo-users.test.mjs"]],
  ["jira-bot", ["tools/jira-bot.test.mjs"]],
  ["claude-bot", ["tools/claude-bot.test.mjs"]],
  ["theme-codes", ["tools/theme-codes.test.mjs"], { slow: true }],
];

const args = process.argv.slice(2);
const all = args.includes("--all");
const words = args.filter((a) => !a.startsWith("--"));
const run = SUITES.filter(([name, , o]) => (words.length ? words.some((w) => name.includes(w)) : all || !(o && o.slow)));

const results = [];
for (const [name, argv] of run) {
  const t0 = Date.now();
  console.log(`\n=== ${name} (node ${argv.join(" ")})`);
  const code = await new Promise((done) => {
    const p = spawn(process.execPath, argv, { cwd: root, stdio: "inherit" });
    p.on("exit", (c, sig) => done(sig ? 1 : c));
    p.on("error", () => done(1));
  });
  results.push({ name, ok: code === 0, s: ((Date.now() - t0) / 1000).toFixed(1) });
}
console.log("\n=== summary");
for (const r of results) console.log(`${r.ok ? "ok  " : "FAIL"}  ${r.name} (${r.s} s)`);
const bad = results.filter((r) => !r.ok).length;
console.log(bad ? `\n${bad} of ${results.length} failed` : `\nall ${results.length} passed`);
process.exitCode = bad ? 1 : 0;
