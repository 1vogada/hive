// Checks Hive's lazy parts (app.js "lazy parts", parts/*.js, README "Lazy parts"): plain node, no dependencies.
// Run: node tools/parts.test.mjs          (exit code 1 when something is wrong)
//      node tools/parts.test.mjs --fix    (also writes each part's id, its content hash, into the file and app.js)
// It checks that
//   - every part file parses, has the expected shape, and its id matches its content (and app.js PARTS);
//   - every name given to hiveLoad / partCall / partMods has a file, and every file is in PARTS and PART_LABEL;
//   - every name a part takes from H is in app.js's partScope, and every partScope name exists in app.js;
//   - what a part returns is declared in it, and every stub in app.js points at a part that returns it;
//   - app.js no longer uses a moved name directly (only through a stub), and a part uses no app.js name
//     without taking it from H (best effort: a small tokenizer, not a parser).
// It also prints how many bytes of JS and CSS a fresh page load needs before the first screen.
import { readFileSync, writeFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import vm from "node:vm";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const FIX = process.argv.includes("--fix");
const lf = (s) => s.replace(/\r\n/g, "\n");
const read = (f) => lf(readFileSync(join(root, f), "utf8"));
let failed = 0;
const check = (name, ok, extra) => {
  if (ok) console.log("  ok  " + name);
  else { failed++; console.log("  FAIL " + name + (extra === undefined ? "" : "\n       " + (typeof extra === "string" ? extra : JSON.stringify(extra)))); }
};

// ---- a small tokenizer: identifiers outside comments, strings and regex literals, with what comes before/after
function tokens(src) {
  const out = []; // {id, dot, key}
  let i = 0, prev = ""; // prev: the last significant token (for regex vs division)
  const n = src.length;
  const isId = (c) => /[\w$]/.test(c);
  function skipString(q) { i++; while (i < n && src[i] !== q) { if (src[i] === "\\") i++; i++; } i++; }
  function skipTemplate() {
    i++;
    while (i < n && src[i] !== "`") {
      if (src[i] === "\\") { i += 2; continue; }
      if (src[i] === "$" && src[i + 1] === "{") { i += 2; code("}"); i++; continue; }
      i++;
    }
    i++;
  }
  function skipRegex() {
    i++; let cls = false;
    while (i < n) { const c = src[i]; if (c === "\\") { i += 2; continue; } if (c === "[") cls = true; else if (c === "]") cls = false; else if (c === "/" && !cls) break; else if (c === "\n") break; i++; }
    i++; while (i < n && /[a-z]/i.test(src[i])) i++;
  }
  function code(stop) {
    let depth = 0;
    while (i < n) {
      const c = src[i];
      if (stop && c === "}" && depth === 0) return;
      if (c === "/" && src[i + 1] === "/") { while (i < n && src[i] !== "\n") i++; continue; }
      if (c === "/" && src[i + 1] === "*") { i = src.indexOf("*/", i + 2); i = i < 0 ? n : i + 2; continue; }
      if (c === '"' || c === "'") { skipString(c); prev = "str"; continue; }
      if (c === "`") { skipTemplate(); prev = "str"; continue; }
      if (c === "/") {
        const regexOk = prev === "" || /^[(,=:[!&|?{};+\-*%<>~^]$/.test(prev) || /^(return|typeof|case|do|else|in|of|new|delete|void|throw|instanceof|yield|await)$/.test(prev);
        if (regexOk) { skipRegex(); prev = "re"; continue; }
        i++; prev = "/"; continue;
      }
      if (isId(c) && !/\d/.test(c)) {
        let j = i; while (j < n && isId(src[j])) j++;
        const id = src.slice(i, j);
        let k = i - 1; while (k >= 0 && /\s/.test(src[k])) k--;
        const dot = src[k] === "." && src[k - 1] !== "."; // a.b (but not ...b)
        let m = j; while (m < n && /[ \t]/.test(src[m])) m++;
        const key = src[m] === ":" && (prev === "{" || prev === ","); // { key: ... } (also a case label: harmless)
        // a method in an object or class: { name(…) { … } } (after {, , or get / set / async / static)
        let method = false;
        if (src[m] === "(" && (prev === "{" || prev === "," || prev === "}" || prev === ";" || /^(get|set|async|static)$/.test(prev))) {
          let d = 0, q = m;
          for (; q < n; q++) { const ch = src[q]; if (ch === "(") d++; else if (ch === ")" && --d === 0) break; else if (ch === '"' || ch === "'" || ch === "`") { const qq = ch; q++; while (q < n && src[q] !== qq) { if (src[q] === "\\") q++; q++; } } }
          let r = q + 1; while (r < n && /\s/.test(src[r])) r++;
          method = src[r] === "{";
        }
        out.push({ id, dot, key, method });
        prev = id; i = j; continue;
      }
      if (/\d/.test(c)) { while (i < n && /[\w.]/.test(src[i])) i++; prev = "num"; continue; }
      if (/\s/.test(c)) { i++; continue; }
      if (c === "{") depth++;
      if (c === "}") depth--;
      prev = c; i++;
    }
  }
  code(null);
  return out;
}
// names declared at the top of a scope written at column 0 (app.js inside its IIFE, a part inside its function)
function topNames(src) {
  const names = new Set();
  for (const l of src.split("\n")) {
    let m = /^(?:async\s+)?function\*?\s+([\w$]+)/.exec(l) || /^class\s+([\w$]+)/.exec(l);
    if (m) { names.add(m[1]); continue; }
    m = /^(?:const|let|var)\s+(.*)$/.exec(l);
    if (!m) continue;
    // const a = …, b = …   /   const { a, b } = …   (depth-0 names only)
    let rest = m[1], depth = 0, cur = "", expectName = true;
    for (let i = 0; i < rest.length; i++) {
      const c = rest[i];
      if (c === '"' || c === "'" || c === "`") { const q = c; i++; while (i < rest.length && rest[i] !== q) { if (rest[i] === "\\") i++; i++; } continue; }
      if ("([{".includes(c)) { if (depth === 0 && expectName && c !== "(") { /* destructuring */ const end = rest.indexOf(c === "{" ? "}" : "]", i); for (const x of rest.slice(i + 1, end).split(",")) { const nm = x.split(":").pop().split("=")[0].trim().replace(/^\.\.\./, ""); if (/^[\w$]+$/.test(nm)) names.add(nm); } i = end; expectName = false; continue; } depth++; continue; }
      if (")]}".includes(c)) { depth--; continue; }
      if (depth === 0 && c === ",") { expectName = true; continue; }
      if (depth === 0 && expectName && /[\w$]/.test(c)) { let j = i; while (j < rest.length && /[\w$]/.test(rest[j])) j++; names.add(rest.slice(i, j)); i = j - 1; expectName = false; continue; }
      if (depth === 0 && c === ";") break;
    }
  }
  return names;
}
// every name declared anywhere (const / let / var / function / class / catch / simple parameters), for "is it local?"
function anyNames(src) {
  const names = new Set();
  for (const m of src.matchAll(/\b(?:const|let|var|function\*?|class)\s+([\w$]+)/g)) names.add(m[1]);
  for (const m of src.matchAll(/\b(?:const|let|var)\s*[{[]([^}\]=]*)[}\]]\s*=/g)) for (const x of m[1].split(",")) { const nm = x.split(":").pop().trim().replace(/^\.\.\./, ""); if (/^[\w$]+$/.test(nm)) names.add(nm); }
  for (const m of src.matchAll(/\(([\w$\s,=]*?)\)\s*=>|function\s*[\w$]*\s*\(([^)]*)\)|\b([\w$]+)\s*=>/g)) for (const x of (m[1] || m[2] || m[3] || "").split(",")) { const nm = x.split("=")[0].trim(); if (/^[\w$]+$/.test(nm)) names.add(nm); }
  for (const m of src.matchAll(/catch\s*\(\s*([\w$]+)/g)) names.add(m[1]);
  for (const m of src.matchAll(/,\s*([\w$]+)\s*=(?![=>])/g)) names.add(m[1]); // const a = 1, b = 2 (and default parameters)
  // parameter lists with destructuring or defaults: every name in them (generous: a default's names count as local too)
  const ids = (t) => { for (const x of t.replace(/\.\.\./g, " ").matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)\s*(?=[,}\]=:)]|$)/g)) names.add(x[1]); };
  for (const m of src.matchAll(/\(([^()]*(?:\([^()]*\)[^()]*)*)\)\s*=>/g)) ids(m[1]);
  for (const m of src.matchAll(/,\s*([{[][^=;]*?[}\]])\s*=(?![=>])/g)) ids(m[1]); // const a = …, [b, c] = …
  for (const m of src.matchAll(/\bfunction\s*[\w$]*\s*\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g)) ids(m[1]);
  for (const m of src.matchAll(/(?<![\w$.])(?!if\b|for\b|while\b|switch\b|catch\b|return\b)([\w$]+)\s*\(([^()]*(?:\([^()]*\)[^()]*)*)\)\s*\{/g)) ids(m[2]); // methods: name(a, { b }) {
  for (const m of src.matchAll(/\bfor\s*\(\s*(?:const|let|var)\s*([{[][^)]*?)\s+(?:of|in)\b/g)) ids(m[1]);
  return names;
}
// what a browser page has without Hive: the language's own globals and the web platform's names parts use. A free
// name in a part has to be one of these, a name it takes from H, or its own: anything else is a ReferenceError when
// that code runs (the admin page's "mkEl is not defined", 22 Nov 2026)
const ES_GLOBALS = new Set(vm.runInNewContext("Object.getOwnPropertyNames(globalThis)"));
const WEB_GLOBALS = new Set(("window self document location history navigator screen localStorage sessionStorage indexedDB "
  + "console crypto performance fetch Request Response Headers URL URLSearchParams Blob File FileReader FormData "
  + "TextEncoder TextDecoder CompressionStream DecompressionStream setTimeout clearTimeout setInterval clearInterval "
  + "requestAnimationFrame cancelAnimationFrame requestIdleCallback queueMicrotask structuredClone atob btoa "
  + "addEventListener removeEventListener dispatchEvent matchMedia getComputedStyle getSelection alert confirm prompt "
  + "open close print scrollTo innerWidth innerHeight devicePixelRatio isSecureContext origin "
  + "Event CustomEvent KeyboardEvent MouseEvent PointerEvent InputEvent ClipboardItem DOMParser DataTransfer "
  + "Image Audio Option HTMLElement Element Node NodeFilter Notification MessageChannel BroadcastChannel Worker "
  + "AbortController AbortSignal IntersectionObserver ResizeObserver MutationObserver CSS Intl WebSocket "
  + "MediaRecorder AudioContext OffscreenCanvas createImageBitmap ImageData Path2D DOMRect "
  + "documentPictureInPicture caches visualViewport "
  + "HiveTheme HiveQR CHAT_CONFIG supabase hivePart").split(/\s+/));
const KEYWORDS = new Set(("break case catch class const continue debugger default delete do else export extends finally for "
  + "function if import in instanceof let new return super switch this throw try typeof var void while with yield "
  + "await async of get set static true false null undefined arguments NaN Infinity").split(" "));

const appSrc = read("app.js");
console.log("lazy parts");
// ---- PARTS, PART_LABEL, partScope, stubs
const pm = /\nconst PARTS = \{\n([\s\S]*?)\n?\};\n/.exec(appSrc);
check("app.js has the PARTS list", !!pm);
const PARTS = {};
for (const m of (pm ? pm[1] : "").matchAll(/^\s*"([\w-]+)": "(\w+)",$/gm)) PARTS[m[1]] = m[2];
const lm = /\nconst PART_LABEL = \{([\s\S]*?)\};\n/.exec(appSrc);
const labels = new Set([...(lm ? lm[1] : "").matchAll(/"?([\w-]+)"?:\s*"/g)].map((m) => m[1]));
const sm = /\nfunction partScope\(\) \{\n  return \{ \/\/[^\n]*\n([\s\S]*?)\n  \};\n\}/.exec(appSrc);
check("app.js has partScope", !!sm);
const scopeList = (sm ? sm[1] : "").split(/[,\s]+/).filter(Boolean);
const scope = new Set(scopeList);
check("partScope has no name twice", scope.size === scopeList.length);
const stubs = [...appSrc.matchAll(/^function ([\w$]+)\(\.\.\.a\) \{ return partCall\("([\w-]+)", "([\w$]+)", a\); \}$/gm)].map((m) => ({ name: m[1], part: m[2], fn: m[3] }));
const stubNames = new Set(stubs.map((s) => s.name));
const appTop = topNames(appSrc.slice(appSrc.indexOf("\n") + 1));
const appIds = tokens(appSrc);
const appUses = new Set(appIds.filter((t) => !t.dot && !t.key).map((t) => t.id));

const files = existsSync(join(root, "parts")) ? readdirSync(join(root, "parts")).filter((f) => f.endsWith(".js")) : [];
check("every file in parts/ is in PARTS", files.every((f) => Object.prototype.hasOwnProperty.call(PARTS, f.slice(0, -3))), files);
check("every part in PARTS has its file and a label", Object.keys(PARTS).every((p) => existsSync(join(root, "parts", p + ".js")) && labels.has(p)), Object.keys(PARTS));
const missing = [...scope].filter((nm) => !appTop.has(nm));
check("every partScope name exists in app.js (else the part fails to load)", !missing.length, missing);
// names used with the loader
const used = new Set();
const allSrc = [appSrc, ...files.map((f) => read("parts/" + f))].join("\n");
for (const m of allSrc.matchAll(/hiveLoad\("([\w-]+)"\)|partCall\("([\w-]+)"|partMods(?:\.([\w$]+)|\["([\w-]+)"\])/g)) used.add(m[1] || m[2] || m[3] || m[4]);
const unknown = [...used].filter((nm) => !Object.prototype.hasOwnProperty.call(PARTS, nm));
check("every name given to hiveLoad / partCall / partMods is a part", !unknown.length, unknown);

const partTopAll = new Map(); // name -> part
let stubFixes = 0, fixed = 0;
let appOut = appSrc;
for (const f of files) {
  const name = f.slice(0, -3), rel = "parts/" + f;
  console.log("part " + name);
  const raw = readFileSync(join(root, rel), "utf8"), src = lf(raw);
  let parsed = true;
  try { new vm.Script(src, { filename: rel }); } catch (e) { parsed = false; check(rel + " parses", false, e.message); }
  if (parsed) check(rel + " parses", true);
  const m = /^((?:\/\/[^\n]*\n)*)hivePart\("([\w-]+)", "(\w+)", \(H\) => \{\n"use strict";\nconst \{\n([\s\S]*?)\n\} = H;\n\n([\s\S]*)\n\nreturn \{ ([^}]*) \};\n\}\);\n$/.exec(src);
  check(rel + " has the part's shape (header comments, hivePart(name, id, (H) => {…}), const {…} = H, return {…})", !!m);
  if (!m) continue;
  check(rel + " says its own name", m[2] === name, m[2]);
  const id = createHash("sha256").update(src.replace(`hivePart("${name}", "${m[3]}"`, `hivePart("${name}", "0000000000"`)).digest("hex").slice(0, 10);
  if (FIX && (m[3] !== id || PARTS[name] !== id)) {
    writeFileSync(join(root, rel), raw.replace(`hivePart("${name}", "${m[3]}"`, `hivePart("${name}", "${id}"`));
    appOut = appOut.replace(`\n  "${name}": "${PARTS[name]}",\n`, `\n  "${name}": "${id}",\n`);
    console.log("  fixed: id " + id);
    fixed++;
  } else {
    check(rel + " id matches its content (node tools/parts.test.mjs --fix)", m[3] === id, `file ${m[3]}, content ${id}`);
    check("app.js PARTS has the same id for " + name, PARTS[name] === m[3], `app.js ${PARTS[name]}, file ${m[3]}`);
  }
  const takes = m[4].split(/[,\s]+/).filter(Boolean), code = m[5], gives = m[6].split(/[,\s]+/).filter(Boolean);
  const notInScope = takes.filter((t) => !scope.has(t));
  check(name + ": every name it takes from H is in partScope", !notInScope.length, notInScope);
  const top = topNames(code);
  const clash = takes.filter((t) => top.has(t));
  check(name + ": nothing it takes from H is declared in it as well", !clash.length, clash);
  const undeclared = gives.filter((g) => !top.has(g));
  check(name + ": everything it returns is declared in it", !undeclared.length, undeclared);
  for (const t of top) partTopAll.set(t, name);
  // stubs for this part
  const mine = stubs.filter((s) => s.part === name);
  const badStub = mine.filter((s) => s.name !== s.fn || !gives.includes(s.fn));
  check(name + ": every stub in app.js names a function the part returns", !badStub.length, badStub.map((s) => s.name));
  // app.js names used in the part without H (best effort)
  const local = anyNames(code);
  const free = [...new Set(tokens(code).filter((t) => !t.dot && !t.key).map((t) => t.id))]
    .filter((t) => appTop.has(t) && !top.has(t) && !takes.includes(t) && !local.has(t));
  check(name + ": it uses no app.js name without taking it from H", !free.length, free);
  // and nothing else either: every free name is its own, from H, or a real browser / language global
  const unknownFree = [...new Set(tokens(code).filter((t) => !t.dot && !t.key && !t.method).map((t) => t.id))]
    .filter((t) => !KEYWORDS.has(t) && !top.has(t) && !takes.includes(t) && !local.has(t) && !ES_GLOBALS.has(t) && !WEB_GLOBALS.has(t));
  check(name + ": every free name it uses is its own, from H, or a browser global", !unknownFree.length, unknownFree);
}
// app.js: moved names used directly (they'd be ReferenceErrors), unless app.js has a stub (or its own) by that name
const appLocal = anyNames(appSrc); // (a part's generic name like "render" that app.js only uses for its own locals is fine)
const direct = [...partTopAll.keys()].filter((nm) => appUses.has(nm) && !appTop.has(nm) && !appLocal.has(nm));
check("app.js uses no moved name directly (only through its stub)", !direct.length, direct.map((nm) => nm + " (" + partTopAll.get(nm) + ")"));
const shadow = [...partTopAll.keys()].filter((nm) => appTop.has(nm) && !stubNames.has(nm));
check("no name is declared both in app.js and in a part (other than its stub)", !shadow.length, shadow);
if (FIX && fixed) writeFileSync(join(root, "app.js"), readFileSync(join(root, "app.js"), "utf8").includes("\r\n") ? appOut.replace(/\n/g, "\r\n") : appOut);

// ---- what a fresh page load needs before the first screen (index.html's scripts and stylesheets, same origin)
const html = read("index.html");
const first = [...html.matchAll(/<script src="([^"]+)"|<link rel="stylesheet" href="([^"]+)"/g)].map((x) => x[1] || x[2]).filter((u) => !/^https?:/.test(u));
const size = (f) => statSync(join(root, f)).size - (readFileSync(join(root, f), "utf8").match(/\r\n/g) || []).length; // as served (LF)
let js = 0, css = 0;
for (const f of first) (f.endsWith(".css") ? (css += size(f)) : (js += size(f)));
let lazy = 0; for (const f of files) lazy += size("parts/" + f);
console.log(`\nbefore the first screen: ${(js / 1024).toFixed(0)} KB of JS (${first.filter((f) => f.endsWith(".js")).join(", ")}), ${(css / 1024).toFixed(0)} KB of CSS; loaded on first use: ${(lazy / 1024).toFixed(0)} KB in ${files.length} part(s)`);
console.log(failed ? `\n${failed} check(s) failed` : "\nall lazy part checks passed");
process.exit(failed ? 1 : 0);
