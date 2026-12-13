#!/usr/bin/env node
// Makes the code Hive's site serves smaller: comments and indentation out of app.js, theme.js, qr.js and style.css,
// about 30% less to download, gzipped (docs/reports/2026-12-13-strip.md). The "Deploy Hive" workflow runs it on the
// assembled site, after the build:
//   node tools/strip.mjs DIR       strip the site's files (SITE_FILES below) in DIR, in place
//   node tools/strip.mjs FILE...   strip these files in place: .js as a script, .css as a stylesheet
// If any file can't be stripped, or its result doesn't check out (below), none is written and it exits with 1: the
// deploy stops and the site keeps its last good build. It won't touch a file inside this checkout (theme.js and qr.js
// are source files here): strip a copy. To try the site as the deploy serves it: STRIP=1 node tools/serve-dev.mjs.
//
// Every line stays on its line: a line break goes wherever there was one, and a comment over several lines leaves its
// line breaks behind. So line N of the live app.js is line N of the built one, and `node tools/build.mjs --where N`
// still finds the code of a stack trace; only the columns move.
// Each result is read again before it's written, and must come out the same:
//   jsDiff   a script: the same tokens (type and text) in the same order, each on the same line. Where the line breaks
//            are decides where a semicolon is inserted, and whether `return` returns what follows.
//   cssDiff  a stylesheet: the same tokens, apart from comments and how long a run of whitespace is. It reads the CSS
//            with its own tokenizer (a regular expression), not with the scanner that stripped it.
// From other scripts: import { stripJs, stripCss, jsDiff, cssDiff } from "./strip.mjs" (text in, text out; a diff is
// "" when the two are the same, else what differs).
// No dependencies, no npm: acorn is vendored in tools/lib/.
import { readFileSync, writeFileSync, realpathSync, statSync } from "node:fs";
import { resolve, dirname, join, sep, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import * as acorn from "./lib/acorn.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// what the site serves stripped. Not index.html (the CSP pins its inline scripts by hash), plugins/sandbox.txt (the
// same), config.js and sw.js (tiny), or the plugins.
export const SITE_FILES = ["app.js", "theme.js", "qr.js", "style.css"];

// ---------- scripts ----------

const BREAK = /\r\n?|[\n\u2028\u2029]/g; // a line break, as JavaScript counts them
// characters a word can be made of (a name, a keyword, a number, a regular expression's flags): two words can't touch
const WORD = /[\p{ID_Continue}$\u200c\u200d\\]/u;

function tokensOf(src) {
  const tokens = [];
  acorn.parse(src, { ecmaVersion: "latest", sourceType: "script", locations: true, onToken: tokens });
  return tokens;
}

// a script without its comments and indentation: the same tokens, each line break where it was, and a space between
// two tokens only where they would otherwise run together
export function stripJs(src) {
  const out = [];
  let tail = "", prev = null; // the last few characters written, and the token they end with
  const write = (s) => { if (s) { out.push(s); tail = (tail + s).slice(-4); } };
  let end = 0;
  for (const t of tokensOf(src)) {
    if (t.type === acorn.tokTypes.eof) break;
    const gap = src.slice(end, t.start), breaks = (gap.match(BREAK) || []).length;
    if (breaks) write("\n".repeat(breaks));
    else if (gap && touches(tail, prev, src, t.start)) write(" ");
    write(src.slice(t.start, t.end));
    end = t.end;
    prev = t;
  }
  write("\n".repeat((src.slice(end).match(BREAK) || []).length));
  return out.join("");
}

// would the token at src[i] run into what was written last (tail, ending with the token prev) without a space?
function touches(tail, prev, src, i) {
  if (!tail) return false;
  const a = [...tail].pop(), b = String.fromCodePoint(src.codePointAt(i));
  return ((WORD.test(a) || (prev && prev.type === acorn.tokTypes.regexp)) && WORD.test(b)) // `return x`, `1 in y`, `/x/ in y`
    || (a === "+" && b === "+") || (a === "-" && b === "-") // `a + +b`, `a - -b`, `a++ + b`
    || (a === "/" && (b === "/" || b === "*")) // `a / /re/` would start a comment
    || (/[0-9]/.test(a) && b === ".") // `1 .toFixed(2)`
    || (a === "<" && src.startsWith("!--", i)) || (tail.endsWith("<!") && b === "-") // `<!--` starts a comment in a script,
    || (tail.endsWith("--") && b === ">"); // and so does `-->` at the start of a line
}

// "" when b is a as stripJs leaves it: the same tokens (type and text) in the same order, each starting on the same
// line; else what differs
export function jsDiff(a, b) {
  let x, y;
  try { x = tokensOf(a); } catch (e) { return `the original doesn't parse: ${e.message}`; }
  try { y = tokensOf(b); } catch (e) { return `the result doesn't parse: ${e.message}`; }
  const show = (s) => JSON.stringify(s.length > 60 ? s.slice(0, 60) + "…" : s);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (!x[i] || !y[i]) return `${x.length} tokens became ${y.length}`;
    const p = a.slice(x[i].start, x[i].end), q = b.slice(y[i].start, y[i].end), line = x[i].loc.start.line;
    if (x[i].type !== y[i].type || p !== q) return `line ${line}: ${show(p)} became ${show(q)}`;
    if (y[i].loc.start.line !== line) return `${show(p)} moved from line ${line} to line ${y[i].loc.start.line}`;
  }
  const breaks = (s) => (s.match(BREAK) || []).length;
  if (breaks(a) !== breaks(b)) return `${breaks(a)} line breaks became ${breaks(b)}`;
  return "";
}

// ---------- stylesheets ----------
// CSS keeps three things exactly as they are: strings, url(...) without quotes, and escapes (`\26 ` is one character,
// together with the one whitespace character after it). Outside them a run of whitespace is one token however long it
// is, so a line can lose its leading and trailing blanks. A comment goes, unless it sits between two things that would
// then touch: `a/**/b`, or `div/**/.x` (not a space instead: in a selector a space means something else).

const CSS_WS = /[ \t\n\r\f]/;
const CSS_BREAK = /\r\n|[\n\r\f]/g;

// an escape that starts at s[i] (a backslash): where it ends. A backslash and a line break is no escape (outside a
// string): only the backslash then
function escapeEnd(s, i) {
  return i + /^\\(?:[0-9a-fA-F]{1,6}(?:\r\n|[ \t\n\r\f])?|[^\n\r\f])?/.exec(s.slice(i, i + 9))[0].length;
}

// what starts at s[i] and is kept as it is (a string, an escape, an unquoted url(...)): where it ends; -1 for none
function keptEnd(s, i) {
  const c = s[i];
  if (c === '"' || c === "'") { // to the closing quote; a line break that isn't escaped ends it (a bad string) before it
    for (let j = i + 1; j < s.length; j++) {
      if (s[j] === "\\") j += s.startsWith("\r\n", j + 1) ? 2 : 1;
      else if (s[j] === c) return j + 1;
      else if (s[j] === "\n" || s[j] === "\r" || s[j] === "\f") return j;
    }
    return s.length;
  }
  if (c === "\\") return escapeEnd(s, i);
  if ((c === "u" || c === "U") && /^url\([ \t\n\r\f]*[^ \t\n\r\f"')]/i.test(s.slice(i, i + 40)) && !/[\w\-\\\u0080-\uffff]/.test(s[i - 1] || "")) {
    for (let j = i + 4; j < s.length; j++) {
      if (s[j] === "\\") j = escapeEnd(s, j) - 1;
      else if (s[j] === ")") return j + 1;
    }
    return s.length;
  }
  return -1;
}

// a stylesheet without its comments and its lines' leading and trailing blanks, each line break where it was
export function stripCss(s) {
  const out = [];
  // the line so far (its first `kept` characters end with something kept as it is: no trimming there), and whether
  // this is still its start, where blanks are left out
  let line = "", kept = 0, atStart = true;
  const endLine = (br) => { out.push(line.slice(0, kept) + line.slice(kept).replace(/[ \t]+$/, ""), br); line = ""; kept = 0; atStart = true; };
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (c === "\n" || c === "\r" || c === "\f") { const br = s.startsWith("\r\n", i) ? "\r\n" : c; endLine(br); i += br.length; continue; }
    if (atStart && (c === " " || c === "\t")) { i++; continue; }
    atStart = false;
    if (c === "/" && s[i + 1] === "*") {
      const close = s.indexOf("*/", i + 2), e = close < 0 ? s.length : close + 2;
      const breaks = s.slice(i, e).match(CSS_BREAK) || [];
      const keep = i > 0 && e < s.length && !CSS_WS.test(s[i - 1]) && !CSS_WS.test(s[e]);
      if (keep) line += "/*";
      for (const br of breaks) endLine(br);
      if (keep) { line += "*/"; atStart = false; }
      i = e;
      continue;
    }
    const e = keptEnd(s, i);
    if (e > 0) { line += s.slice(i, e); kept = line.length; i = e; continue; } // (an escape that ends in a line break: the next line's blanks stay)
    line += c;
    i++;
  }
  endLine("");
  return out.join("");
}

// a stylesheet's tokens, roughly, read by a regular expression (not by keptEnd above): runs of characters between
// whitespace and comments (strings, escapes and url(...) whole inside them), each run of whitespace as one " "
const CSS_TOKEN = new RegExp([
  /\/\*[\s\S]*?(?:\*\/|$)/, // a comment
  /"(?:[^"\\\n]|\\[\s\S])*(?:"|(?=\n)|$)/, /'(?:[^'\\\n]|\\[\s\S])*(?:'|(?=\n)|$)/, // a string, or a bad one
  /\\(?:[0-9a-fA-F]{1,6}[ \t\n]?|[^\n])?/, // an escape
  /(?<![\w\-\\\u0080-\uffff])url\([ \t\n]*(?=[^ \t\n"')])(?:[^\\)]|\\[\s\S])*\)?/, // url(...) without quotes
  /[ \t\n]+/, // whitespace
  /[\s\S]/,
].map((r) => r.source).join("|"), "giy");
function cssUnits(src) {
  const s = src.replace(/\r\n|[\r\f]/g, "\n"); // as CSS reads a stylesheet
  const units = [];
  let run = "";
  const end = () => { if (run) units.push(run); run = ""; };
  CSS_TOKEN.lastIndex = 0;
  for (let m; (m = CSS_TOKEN.exec(s));) {
    const t = m[0];
    if (t.startsWith("/*")) end();
    else if (/^[ \t\n]+$/.test(t)) { end(); if (units.length && units[units.length - 1] !== " ") units.push(" "); }
    else run += t;
  }
  end();
  if (units[units.length - 1] === " ") units.pop();
  return units;
}

// "" when b is a as stripCss leaves it: the same tokens, apart from comments and the length of whitespace, and the same
// number of lines; else what differs
export function cssDiff(a, b) {
  const x = cssUnits(a), y = cssUnits(b);
  const show = (s) => JSON.stringify(s === undefined ? "(the end)" : s.length > 60 ? s.slice(0, 60) + "…" : s);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if (x[i] !== y[i]) return `token ${i + 1}: ${show(x[i])} became ${show(y[i])}`;
  const breaks = (s) => (s.match(CSS_BREAK) || []).length;
  if (breaks(a) !== breaks(b)) return `${breaks(a)} line breaks became ${breaks(b)}`;
  return "";
}

// ---------- files ----------

// a file's text stripped and checked: { text, problem } (problem "" when it checked out)
export function stripFile(name, text) {
  const css = extname(name) === ".css";
  if (!css && extname(name) !== ".js") return { text, problem: "only .js and .css files" };
  let out;
  try { out = css ? stripCss(text) : stripJs(text); } catch (e) { return { text, problem: `can't be read: ${e.message}` }; }
  return { text: out, problem: css ? cssDiff(text, out) : jsDiff(text, out) };
}

function main(args) {
  if (!args.length || args.includes("--help")) {
    console.log("usage: node tools/strip.mjs DIR | FILE...  (see the top of tools/strip.mjs)");
    return args.length ? 0 : 2;
  }
  let files = args;
  if (args.length === 1 && statSync(args[0], { throwIfNoEntry: false })?.isDirectory()) files = SITE_FILES.map((f) => join(args[0], f));
  const done = [];
  let bad = 0;
  for (const f of files) {
    let text, path;
    try { path = realpathSync(f); text = readFileSync(path, "utf8"); } catch (e) { bad++; console.log(`${f}: can't read it (${e.code || e.message})`); continue; }
    if (path.startsWith(ROOT + sep)) { bad++; console.log(`${f}: in this checkout, not stripped (strip a copy: the deploy strips the assembled site)`); continue; }
    const r = stripFile(f, text);
    if (r.problem) { bad++; console.log(`${f}: not stripped: ${r.problem}`); continue; }
    done.push({ f, path, before: text, after: r.text });
  }
  if (bad) { console.log(`nothing written: ${bad} of ${files.length} file${files.length === 1 ? "" : "s"} failed`); return 1; }
  const kb = (s) => { const b = Buffer.from(s); return `${(b.length / 1024).toFixed(0)} KB (${(gzipSync(b).length / 1024).toFixed(0)} KB gzipped)`; };
  for (const d of done) {
    writeFileSync(d.path, d.after);
    console.log(`${d.f}: ${kb(d.before)} → ${kb(d.after)}, same tokens on the same lines`);
  }
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
