// Checks that the plugin sandbox's Content Security Policy allows exactly its inline runtime.
// Plugin frames are srcdoc frames of plugins/sandbox.txt (an HTML page kept as .txt, so it is never served as a page on
// Hive's own site). Its inline <script> (the runtime) is
// allowed by its SHA-256 hash, for both LF and CRLF line endings (a Windows clone with
// core.autocrlf serves CRLF), in three places that must agree:
//   plugins/sandbox.txt     its own policy
//   src/plugins/plugins.js  PLUGIN_SCRIPTS (the iframe's csp= and the picture-in-picture window's policy)
//   index.html              Hive's page policy, which a srcdoc frame keeps too
// Run after changing the runtime:
//   node plugins/tests/check-sandbox.mjs          (check; exit code 1 when out of date)
//   node plugins/tests/check-sandbox.mjs --fix    (write the new hashes into all three)
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const files = ["plugins/sandbox.txt", "src/plugins/plugins.js", "index.html"].map((f) => join(root, f));
const html = readFileSync(files[0], "utf8");
const m = html.match(/<script>([\s\S]*?)<\/script>/);
if (!m) { console.error("no inline <script> in sandbox.txt"); process.exit(1); }
const lf = m[1].replace(/\r\n/g, "\n");
const h = (s) => "'sha256-" + createHash("sha256").update(s, "utf8").digest("base64") + "'";
const want = `${h(lf)} ${h(lf.replace(/\n/g, "\r\n"))}`;
const re = /'sha256-[A-Za-z0-9+/=]*'(?: 'sha256-[A-Za-z0-9+/=]*')*/g;
let bad = 0;
for (const f of files) {
  const t = readFileSync(f, "utf8");
  const found = t.match(re) || [];
  if (found.length !== 1) { console.error(`${f}: expected one list of sha256 hashes, found ${found.length}`); process.exit(1); }
  if (found[0] === want) continue;
  bad++;
  if (process.argv.includes("--fix")) { writeFileSync(f, t.replace(re, want)); console.log("fixed", f); }
  else console.error(`${f}: sandbox runtime hash out of date (run with --fix)`);
}
if (bad && !process.argv.includes("--fix")) process.exit(1);
if (!bad) console.log("sandbox CSP ok: " + want);
