#!/usr/bin/env node
// Builds the two files the browser loads, app.js and style.css, from the source in src/ (see src/README.md).
//   node tools/build.mjs              write app.js and style.css at the top of the repo
//   node tools/build.mjs --out DIR    write them into DIR instead
//   node tools/build.mjs --check      build in memory and compare with the app.js and style.css there (exit 1 if not the same)
//   node tools/build.mjs --where N    which file of src/ line N of app.js comes from
// From other scripts: import { buildApp, buildStyle } from "./build.mjs" (strings; nothing is written). Both take
// (root, get): get(path) gives a file's text (path from the repo root, "src/main.js"); default: read it from disk.
//
// app.js: every module that src/main.js imports, in that order, then main.js itself. A module's import lines and the
// blank line after them stay out, and so does the `export ` in front of its declarations; the rest is copied as it
// is. The modules follow each other with one blank line between them, all inside one function:
// `(() => { "use strict"; ... })();`. So the built app.js is one script with one shared scope, exactly as Hive
// always was, and the imports and exports in src/ are there for people and for tools/check.mjs, not for the browser.
// style.css: src/style.css's @import lines replaced by those files, in order, one blank line between them.
// No dependencies, no npm: plain Node 18+.
import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname, resolve, posix } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const HEAD = '(() => {\n"use strict";\n';
const FOOT = "})();\n";

const read = (f) => readFileSync(f, "utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
const disk = (root) => (f) => read(join(root, f));
const getText = (get, f, by) => {
  try { return get(f).replace(/^\uFEFF/, "").replace(/\r\n/g, "\n"); }
  catch (e) { throw new Error(`${f}: can't read it (${e.code || e.message}); ${by} imports it`); }
};

// A module's import block: the import declarations at its very top and the one blank line after them.
// Returns { imports: [{ from, names, line }], body } (from: the path as written, line: where the import starts).
export function splitModule(text, file = "module") {
  const lines = text.split("\n");
  const imports = [];
  let i = 0;
  while (i < lines.length && /^import[\s{"]/.test(lines[i])) {
    const start = i;
    let decl = lines[i];
    while (!/;\s*$/.test(lines[i])) {
      if (++i >= lines.length) throw new Error(`${file}:${start + 1}: an import that never ends (no ";")`);
      decl += "\n" + lines[i];
    }
    const m = /^import\s*(?:\{([^}]*)\}\s*from\s*)?"([^"]+)";\s*$/.exec(decl);
    if (!m) throw new Error(`${file}:${start + 1}: only \`import { a, b } from "./x.js";\` (or \`import "./x.js";\` in main.js) goes here`);
    const names = m[1] === undefined ? null : m[1].split(",").map((s) => s.trim()).filter(Boolean);
    imports.push({ from: m[2], names, line: start + 1 });
    i++;
  }
  if (imports.length) {
    if (lines[i] !== "") throw new Error(`${file}:${i + 1}: one blank line goes between the imports and the code`);
    i++;
  }
  return { imports, body: lines.slice(i).join("\n") };
}

const EXPORT = /^export (?=(?:async\s+function|function|const|let|var|class)\b)/gm;

// a module's code as it goes into app.js
export function moduleBody(text, file) {
  let body = splitModule(text, file).body.replace(EXPORT, "");
  const odd = /^(?:import[\s{"]|export\b)/m.exec(body);
  if (odd) {
    const line = body.slice(0, odd.index).split("\n").length;
    throw new Error(`${file}: a line starting with "${odd[0].trim()}" in the code (line ${line} after the imports). ` +
      "Imports go at the top; exports only as `export function|const|let|class` at the start of a line.");
  }
  // exactly one newline at the end: the blank line between two modules comes from the join below
  return body.replace(/\n*$/, "\n");
}

// src/main.js's imports in order, as paths from the repo root ("src/core/helpers.js"), main.js last
export function appFiles(root = ROOT, get = disk(root)) {
  const main = getText(get, "src/main.js", "the build");
  const seen = new Set();
  for (const im of splitModule(main, "src/main.js").imports) {
    if (!im.from.startsWith("./")) throw new Error(`src/main.js:${im.line}: import paths start with ./ (got ${im.from})`);
    seen.add(posix.join("src", im.from));
  }
  return [...seen, "src/main.js"];
}

// the parts of app.js: [{ file, text, lines }] where text is what goes in (lines: how many lines it has)
export function appParts(root = ROOT, get = disk(root)) {
  return appFiles(root, get).map((file) => {
    const text = moduleBody(getText(get, file, "src/main.js"), file);
    return { file, text, lines: text.split("\n").length - 1 };
  });
}

export function buildApp(root = ROOT, get = disk(root)) {
  return HEAD + appParts(root, get).map((p) => p.text).join("\n") + FOOT;
}

export function styleFiles(root = ROOT, get = disk(root)) {
  const out = [];
  for (const line of getText(get, "src/style.css", "the build").split("\n")) {
    const m = /^@import\s+(?:url\()?"([^"]+)"\)?\s*;\s*$/.exec(line);
    if (m) out.push(posix.join("src", m[1]));
    else if (line.trim() && !/^\/\*.*\*\/$/.test(line.trim())) throw new Error(`src/style.css: only @import "./css/x.css"; lines and /* comments */ go here (got: ${line.slice(0, 60)})`);
  }
  return out;
}

export function buildStyle(root = ROOT, get = disk(root)) {
  return styleFiles(root, get).map((f) => getText(get, f, "src/style.css").replace(/\n*$/, "\n")).join("\n");
}

// line n of the built app.js → { file, line } in src/
export function whereIs(n, root = ROOT) {
  if (n <= 2) return { file: "(the wrapper tools/build.mjs adds)", line: n };
  let at = 3; // the first module starts on line 3, after `(() => {` and `"use strict";`
  for (const p of appParts(root)) {
    if (n < at + p.lines) {
      const src = read(join(root, p.file));
      const skip = src.split("\n").length - splitModule(src, p.file).body.split("\n").length;
      return { file: p.file, line: n - at + 1 + skip };
    }
    at += p.lines + 1; // + the blank line between modules
  }
  return { file: "(the wrapper tools/build.mjs adds)", line: n };
}

function main(argv) {
  const arg = (k) => { const i = argv.indexOf(k); return i < 0 ? null : argv[i + 1]; };
  if (argv.includes("--where")) {
    const n = Number(arg("--where"));
    const w = whereIs(n);
    console.log(`app.js:${n} → ${w.file}:${w.line}`);
    return 0;
  }
  const out = { "app.js": buildApp(), "style.css": buildStyle() };
  if (argv.includes("--check")) {
    let bad = 0;
    for (const [name, text] of Object.entries(out)) {
      let have = null;
      try { have = read(join(ROOT, name)); } catch {}
      if (have === text) console.log(`${name}: the same as a fresh build`);
      else { bad++; console.log(`${name}: ${have === null ? "missing" : "differs from a fresh build"} (run node tools/build.mjs)`); }
    }
    return bad ? 1 : 0;
  }
  const dir = resolve(arg("--out") || ROOT);
  for (const [name, text] of Object.entries(out)) writeFileSync(join(dir, name), text);
  console.log(`built ${join(dir, "app.js")} (${out["app.js"].length} bytes) and style.css (${out["style.css"].length} bytes)`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exitCode = 1; }
}
