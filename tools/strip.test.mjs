#!/usr/bin/env node
// Tests for tools/strip.mjs, the deploy's comment and indentation stripper: the hard cases one by one, the checks
// catching a wrong result, the site's real files (built from src/ like the deploy builds them), and the command line.
//
//   node tools/strip.test.mjs

import { readFileSync, writeFileSync, mkdtempSync, rmSync, copyFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { stripJs, stripCss, jsDiff, cssDiff, SITE_FILES } from "./strip.mjs";
import { buildApp, buildStyle } from "./build.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
let passed = 0, failed = 0;
function check(name, ok, detail = "") {
  if (ok) { passed++; console.log("  ok   " + name); }
  else { failed++; console.log("  FAIL " + name + (detail ? "  -> " + (typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 600) : "")); }
}
const section = (t) => console.log("\n" + t);
const lines = (s) => s.split(/\r\n?|[\n\u2028\u2029]/).length;

// ---------- 1. scripts ----------
section("1. scripts: what stripJs leaves, and that it checks out");
const JS = [
  // [what, source, the stripped text]
  ["comments and indentation go", "function f(a) {\n  // a comment\n  return a + 1; /* another */\n}\n", "function f(a){\n\nreturn a+1;\n}\n"],
  ["a comment over lines leaves its line breaks", "let a = 1;\n/* one\n   two\n*/\nlet b = 2;\n", "let a=1;\n\n\n\nlet b=2;\n"],
  ["two words keep a space", "function f() { return typeof x in y, 1 in z }", "function f(){return typeof x in y,1 in z}"],
  ["+ + and - - don't become ++ and --", "a + +b; a - -b; a++ + b; a-- - b", "a+ +b;a- -b;a++ +b;a-- -b"],
  ["a regular expression after / isn't a comment", "x = a / /re/.source.length", "x=a/ /re/.source.length"],
  ["a regular expression's flags don't take the next word", "if (/x/ in o) y = /z/g instanceof RegExp", "if(/x/ in o)y=/z/g instanceof RegExp"],
  ["a number keeps the space before its dot", "a = 1 .toFixed(2) + 2.5 .toFixed(1)", "a=1 .toFixed(2)+2.5 .toFixed(1)"],
  ["< ! -- doesn't become <!--", "if (a < !--b) c()", "if(a< !--b)c()"],
  ["-- > doesn't become -->", "while (x-- > 0) y()", "while(x-- >0)y()"],
  ["a template literal keeps its text", "const t = `a\n    b ${ x } c`;\n", "const t=`a\n    b ${x} c`;\n"],
  ["a string's line continuation stays", 'const s = "a\\\n    b";\n', 'const s="a\\\n    b";\n'],
  ["return and a line break: still two statements", "function f() {\n  return\n    x;\n}\n", "function f(){\nreturn\nx;\n}\n"],
  ["++ on the next line belongs to it", "a = b\n++c\n", "a=b\n++c\n"],
  ["a \\r\\n is one line break", "a = 1\r\nb = 2\r\n", "a=1\nb=2\n"],
  ["names from other scripts", "const π = 1, ab\\u0063 = π; café in x", "const π=1,ab\\u0063=π;café in x"],
  ["\"use strict\" and a wrapper", '(() => {\n"use strict";\n  f();\n})();\n', '(()=>{\n"use strict";\nf();\n})();\n'],
  ["private names and optional chaining", "class A { #x = 1; m(o) { return #x in o && (o?.a ?? .5); } }", "class A{#x=1;m(o){return#x in o&&(o?.a??.5);}}"],
];
for (const [what, src, want] of JS) {
  let got = null, diff = "";
  try { got = stripJs(src); diff = jsDiff(src, got); } catch (e) { diff = e.message; }
  check(what, got === want && diff === "", diff || { got, want });
}
check("stripping twice changes nothing more", JS.every(([, src]) => stripJs(stripJs(src)) === stripJs(src)));
check("jsDiff: a token that changes", jsDiff("a + +b", "a++b") !== "");
const ret = jsDiff("function f() {\nreturn\nx }", "function f() {\nreturn x\n}");
check("jsDiff: a line break that goes (return x)", /moved/.test(ret), ret);
check("jsDiff: a line break that comes", jsDiff("a = b; c()", "a = b;\nc()") !== "");
check("jsDiff: a result that doesn't parse", /doesn't parse/.test(jsDiff("a / /re/", "a//re/\n+")));
check("jsDiff: a string that changes", jsDiff('x = "a  b"', 'x = "a b"') !== "");

// ---------- 2. stylesheets ----------
section("2. stylesheets: what stripCss leaves, and that it checks out");
const CSS = [
  ["comments and indentation go", ".a {\n  color: red; /* why */\n  /* a note */\n  margin: 0;\n}\n", ".a {\ncolor: red;\n\nmargin: 0;\n}\n"],
  ["a comment over lines leaves its line breaks", "/* one\n   two */\n.a { color: red }\n", "\n\n.a { color: red }\n"],
  ["a comment between two touching things stays (div.x isn't div .x)", "div/* x */.x { color: red }\n", "div/**/.x { color: red }\n"],
  ["... over lines too", "div/* x\n y */.x { color: red }\n", "div/*\n*/.x { color: red }\n"],
  ["a string with /* in it stays", '.a::before { content: "/* not a comment */"; }\n', '.a::before { content: "/* not a comment */"; }\n'],
  ["a string with an escaped quote", '.a::before { content: "a\\"/* b"; }\n', '.a::before { content: "a\\"/* b"; }\n'],
  ["url(...) without quotes stays", ".a { background: url(data:x/*y*/z.png); }\n", ".a { background: url(data:x/*y*/z.png); }\n"],
  ["an escape that eats a line break keeps the next line's blanks", ".\\31\n    0 { color: red }\n", ".\\31\n    0 { color: red }\n"],
  ["\\r\\n stays \\r\\n", ".a {\r\n  color: red;\r\n}\r\n", ".a {\r\ncolor: red;\r\n}\r\n"],
  ["an escaped space at the end of a line stays", ".a\\ \n{ color: red }\n.\\31 \n{ color: red }\n", ".a\\ \n{ color: red }\n.\\31 \n{ color: red }\n"],
];
for (const [what, src, want] of CSS) {
  let got = null, diff = "";
  try { got = stripCss(src); diff = cssDiff(src, got); } catch (e) { diff = e.message; }
  check(what, got === want && diff === "", diff || { got, want });
}
check("cssDiff: a comment that became a space (a descendant selector)", cssDiff("div/**/.x{}", "div .x{}") !== "");
check("cssDiff: a comment that went (two tokens became one)", cssDiff("a/**/b", "ab") !== "");
check("cssDiff: an escape's line break and the blanks after it", cssDiff(".\\31\n    0{}", ".\\31\n0{}") !== "");
check("cssDiff: an escaped space that went", cssDiff(".a\\ \n{}", ".a\\\n{}") !== "");
check("cssDiff: a string that changes", cssDiff('a{content:"/* x */"}', 'a{content:""}') !== "");
check("cssDiff: a line that goes", cssDiff("a {}\n\nb {}", "a {}\nb {}") !== "");

// ---------- 3. the site's real files ----------
section("3. the files the site serves stripped (" + SITE_FILES.join(", ") + ")");
const real = { "app.js": buildApp(root), "style.css": buildStyle(root), "theme.js": readFileSync(join(root, "theme.js"), "utf8"), "qr.js": readFileSync(join(root, "qr.js"), "utf8") };
check("SITE_FILES are these four", SITE_FILES.length === 4 && SITE_FILES.every((f) => f in real), SITE_FILES);
const kb = (s) => Math.round(gzipSync(Buffer.from(s)).length / 1024);
for (const f of SITE_FILES) {
  const t0 = Date.now(), src = real[f], out = f.endsWith(".css") ? stripCss(src) : stripJs(src);
  const diff = f.endsWith(".css") ? cssDiff(src, out) : jsDiff(src, out);
  check(`${f}: checks out, ${lines(src)} lines kept, ${kb(src)} → ${kb(out)} KB gzipped (${Date.now() - t0} ms)`, diff === "" && lines(src) === lines(out) && out.length < src.length * 0.9, diff);
}

// ---------- 4. the command line ----------
section("4. node tools/strip.mjs");
const tmp = mkdtempSync(join(tmpdir(), "hive-strip-test-"));
const cli = (...args) => spawnSync(process.execPath, [join(root, "tools/strip.mjs"), ...args], { encoding: "utf8" });
try {
  for (const f of SITE_FILES) writeFileSync(join(tmp, f), real[f]);
  let r = cli(tmp);
  check("a folder: its four files stripped in place", r.status === 0 && SITE_FILES.every((f) => readFileSync(join(tmp, f), "utf8") === (f.endsWith(".css") ? stripCss(real[f]) : stripJs(real[f]))), r.stdout + r.stderr);
  writeFileSync(join(tmp, "good.js"), "let a = 1; // one\n");
  writeFileSync(join(tmp, "bad.js"), "let a = ;\n");
  r = cli(join(tmp, "good.js"), join(tmp, "bad.js"));
  check("a file that doesn't parse: exit 1, and nothing written", r.status === 1 && readFileSync(join(tmp, "good.js"), "utf8") === "let a = 1; // one\n", r.stdout + r.stderr);
  const theme = readFileSync(join(root, "theme.js"), "utf8");
  r = cli(join(root, "theme.js"));
  check("a file in this checkout: refused, left alone", r.status === 1 && readFileSync(join(root, "theme.js"), "utf8") === theme, r.stdout + r.stderr);
  rmSync(join(tmp, "qr.js"));
  r = cli(tmp);
  check("a folder without one of the files: exit 1", r.status === 1 && /qr\.js/.test(r.stdout), r.stdout + r.stderr);
} finally { rmSync(tmp, { recursive: true, force: true }); }

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
