#!/usr/bin/env node
// Keeps the modules in src/ honest (see src/README.md):
//   node tools/check.mjs         check; exit 1 on any problem
//   node tools/check.mjs --fix   first rewrite every module's import lines and `export`s to match what the modules
//                                really use from each other, then check
// What it checks:
//   - every name a module uses is declared in it, imported, or a known global (tools/lib/globals.mjs): a typo or a
//     missing import fails here instead of in someone's browser
//   - imports: from the module that declares the name, only names that are used, in one fixed format and order
//   - exports: exactly the names other modules import, as `export function|const|let|class` at the start of a line
//   - no module assigns to another module's variable (an import can't be assigned; give the owner a setter)
//   - top-level names are unique across src/ (app.js puts every module in one scope)
//   - nothing runs at load time against a const/let/class that app.js only defines further down
//   - src/main.js imports every module once, src/style.css every stylesheet once
//   - every UI icon named in the code (icon: "pin", icon("pin")) is one src/ui/icons.js has
//   - src/shared/ (the rules the MCP server imports too, so Node loads these modules as they are): a module there uses
//     only the src/shared/ modules before it in src/main.js and globals Node has as well, and exports every top-level
//     name; src/package.json says "type": "module"
// --fix can do the imports and exports; it says what is left for you.
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import * as acorn from "./lib/acorn.mjs";
import { analyze } from "./lib/scope.mjs";
import { GLOBALS, NODE_GLOBALS } from "./lib/globals.mjs";
import { ROOT, appFiles, splitModule, styleFiles } from "./build.mjs";

const WIDTH = 120;
// the modules the MCP server imports as well (mcp/lib/): pure rules, no DOM, nothing from the rest of src/
export const SHARED = "src/shared/";
export const isShared = (f) => f.startsWith(SHARED);
const read = (f) => readFileSync(join(ROOT, f), "utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
export const byName = (a, b) => { const x = a.toLowerCase(), y = b.toLowerCase(); return x < y ? -1 : x > y ? 1 : a < b ? -1 : a > b ? 1 : 0; };

function listFiles(dir, ext) {
  const out = [];
  const walk = (d) => {
    let ents;
    try { ents = readdirSync(join(ROOT, d), { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = posix.join(d, e.name);
      if (e.isDirectory()) walk(p); else if (e.name.endsWith(ext)) out.push(p);
    }
  };
  walk(dir);
  return out.sort();
}

export function relPath(from, to) {
  const r = posix.relative(posix.dirname(from), to);
  return r.startsWith(".") ? r : "./" + r;
}

// kw "export": a re-export line (tools/check-mcp.mjs)
export function importLine(names, from, kw = "import") {
  const one = `${kw} { ${names.join(", ")} } from "${from}";`;
  if (one.length <= WIDTH) return one;
  const rows = [];
  let row = " ";
  for (const n of names) {
    const add = " " + n + ",";
    if (row.length + add.length > WIDTH && row.trim()) { rows.push(row); row = " "; }
    row += add;
  }
  rows.push(row);
  return `${kw} {\n${rows.join("\n")}\n} from "${from}";`;
}

// the names a declaration statement binds
export function declNames(d) {
  if (d.type === "FunctionDeclaration" || d.type === "ClassDeclaration") return d.id ? [d.id.name] : [];
  if (d.type !== "VariableDeclaration") return [];
  const out = [];
  const pat = (p) => {
    if (!p) return;
    if (p.type === "Identifier") out.push(p.name);
    else if (p.type === "ObjectPattern") p.properties.forEach((x) => pat(x.type === "RestElement" ? x.argument : x.value));
    else if (p.type === "ArrayPattern") p.elements.forEach(pat);
    else if (p.type === "RestElement") pat(p.argument);
    else if (p.type === "AssignmentPattern") pat(p.left);
  };
  d.declarations.forEach((x) => pat(x.id));
  return out;
}
export const declKind = (d) => (d.type === "FunctionDeclaration" ? "function" : d.type === "ClassDeclaration" ? "class" : d.kind);

// every node of a syntax tree
function walk(n, fn) {
  if (!n || typeof n.type !== "string") return;
  fn(n);
  for (const k of Object.keys(n)) if (k !== "loc") { const v = n[k]; if (Array.isArray(v)) v.forEach((x) => walk(x, fn)); else if (v && typeof v === "object") walk(v, fn); }
}
// the plain words an expression can be: "pin", on ? "bell" : "bell-off"
function wordsOf(n) {
  if (!n) return [];
  if (n.type === "ConditionalExpression") return [...wordsOf(n.consequent), ...wordsOf(n.alternate)];
  if (n.type === "LogicalExpression") return [...(n.operator === "&&" ? [] : wordsOf(n.left)), ...wordsOf(n.right)];
  return n.type === "Literal" && typeof n.value === "string" && /^[a-z][a-z0-9-]*$/.test(n.value) ? [n] : [];
}
function iconNames(m) {
  const out = new Set();
  for (const st of m ? m.ast.body : []) for (const x of (st.declaration || st).declarations || []) if (x.id.name === "ICON_SVG") for (const p of x.init.properties) out.add(p.key.name || p.key.value);
  return out;
}

export function check({ fix = false } = {}) {
  const problems = [];
  const say = (file, line, msg) => problems.push(`${file}${line ? ":" + line : ""}: ${msg}`);
  let order;
  try { order = appFiles(); } catch (e) { return { problems: [e.message], fixed: [] }; }
  const pos = new Map(order.map((f, i) => [f, i]));

  // every module: its text, imports, AST, top-level declarations
  const mods = new Map();
  for (const file of order) {
    let text;
    try { text = read(file); } catch (e) { say(file, 0, `src/main.js imports it, but it can't be read (${e.code || e.message})`); continue; }
    let split, ast;
    try { split = splitModule(text, file); } catch (e) { problems.push(e.message); continue; }
    try { ast = acorn.parse(text, { ecmaVersion: "latest", sourceType: "module", locations: true }); }
    catch (e) { say(file, e.loc && e.loc.line, `doesn't parse: ${e.message}`); continue; }
    const bodyStart = text.length - split.body.length;
    const decls = new Map(); // name → { kind, stmt (the statement to export), exported, line }
    for (const st of ast.body) {
      if (st.type === "ImportDeclaration") {
        if (st.start >= bodyStart) say(file, st.loc.start.line, "imports go at the top of the file, before the code");
        continue;
      }
      if (st.type === "ExportDefaultDeclaration" || st.type === "ExportAllDeclaration" || (st.type === "ExportNamedDeclaration" && !st.declaration)) {
        say(file, st.loc.start.line, "only `export function|const|let|class ...` (no export default, export { }, export *)");
        continue;
      }
      const exported = st.type === "ExportNamedDeclaration";
      const d = exported ? st.declaration : st;
      for (const n of declNames(d)) decls.set(n, { kind: declKind(d), stmt: st, exported, line: st.loc.start.line, start: d.start });
      if (exported && text.slice(st.start, d.start) !== "export ") say(file, st.loc.start.line, "write an export as `export ` and the declaration, with one space");
    }
    mods.set(file, { file, text, split, ast, bodyStart, decls, an: analyze(ast) });
  }

  // who declares each top-level name
  const owner = new Map();
  for (const m of mods.values()) for (const n of m.decls.keys()) {
    if (owner.has(n)) say(m.file, m.decls.get(n).line, `"${n}" is also declared in ${owner.get(n)} (app.js puts every module in one scope, so top-level names must be unique)`);
    else owner.set(n, m.file);
  }

  // what each module needs from the others
  const need = new Map(); // file → Map(source file → Set(names))
  for (const m of mods.values()) {
    const want = new Map();
    const add = (src, n, line) => {
      if (isShared(m.file) && !isShared(src)) say(m.file, line, `uses "${n}" from ${src}: a module in src/shared/ uses only the other ones there (the MCP server loads them in Node, without the rest of the app)`);
      else if (isShared(m.file) && pos.get(src) > pos.get(m.file)) say(m.file, line, `uses "${n}" from ${src}, which src/main.js imports later: a module in src/shared/ uses only the ones before it (Node loads them one by one)`);
      if (!want.has(src)) want.set(src, new Set()); want.get(src).add(n);
    };
    const loadCheck = (n, uses, src) => {
      const d = mods.get(src) && mods.get(src).decls.get(n);
      if (!d || d.kind === "function" || d.kind === "var") return;
      const early = uses.find((u) => u.load && (pos.get(src) > pos.get(m.file) || (src === m.file && u.id.start < d.start)));
      if (early) say(m.file, early.id.loc.start.line, `"${n}" is used while app.js loads, before ${src === m.file ? "its" : src + "'s"} ${d.kind} declaration has run (move the use into a function, or the declaration up)`);
    };
    for (const [n, v] of m.an.top.vars) {
      if (v.kind === "import") {
        const imp = m.split.imports.find((i) => i.names && i.names.includes(n));
        const src = owner.get(n);
        if (!src) { say(m.file, imp && imp.line, `imports "${n}", but no module in src/ declares it`); continue; }
        if (src === m.file) continue;
        const w = v.refs.find((r) => r.write);
        if (w) say(m.file, w.id.loc.start.line, `assigns to "${n}", which belongs to ${src}: an import can't be assigned to (add a setter function in ${src} and call that)`);
        if (v.refs.length) { add(src, n, v.refs[0].id.loc.start.line); loadCheck(n, v.refs, src); }
      } else if (v.refs.length && m.decls.has(n)) loadCheck(n, v.refs, m.file);
    }
    for (const [n, uses] of m.an.free) {
      const src = owner.get(n);
      if (src && src !== m.file) {
        const w = uses.find((r) => r.write);
        if (w) say(m.file, w.id.loc.start.line, `assigns to "${n}", which belongs to ${src}: an import can't be assigned to (add a setter function in ${src} and call that)`);
        add(src, n, uses[0].id.loc.start.line);
        loadCheck(n, uses, src);
      } else if (!GLOBALS.has(n)) {
        say(m.file, uses[0].id.loc.start.line, `"${n}" is not defined anywhere in src/ (a typo? a new browser global goes in tools/lib/globals.mjs)`);
      } else if (isShared(m.file) && !NODE_GLOBALS.has(n)) {
        say(m.file, uses[0].id.loc.start.line, `"${n}" is a browser global that Node doesn't have: src/shared/ runs in the MCP server too`);
      }
    }
    need.set(m.file, want);
  }

  // what each module has to export (in src/shared/: everything, the MCP server imports from there too)
  const exportsOf = new Map([...mods.values()].map((m) => [m.file, new Set(isShared(m.file) ? m.decls.keys() : [])]));
  for (const want of need.values()) for (const [src, names] of want) for (const n of names) exportsOf.get(src) && exportsOf.get(src).add(n);

  // the canonical text of each module; differences are problems, or fixes with --fix
  const fixed = [];
  for (const m of mods.values()) {
    const want = need.get(m.file);
    const srcs = m.file === "src/main.js" ? order.filter((f) => f !== m.file) : [...want.keys()].sort((a, b) => pos.get(a) - pos.get(b));
    const lines = srcs.map((src) => {
      const names = want.get(src);
      return names && names.size ? importLine([...names].sort(byName), relPath(m.file, src)) : `import "${relPath(m.file, src)}";`;
    });
    const block = lines.length ? lines.join("\n") + "\n\n" : "";
    // exports: add or drop `export ` at the start of each top-level declaration
    const edits = []; // [offset in body, remove count, insert]
    const exp = exportsOf.get(m.file);
    const stmts = new Map();
    for (const [n, d] of m.decls) { if (!stmts.has(d.stmt)) stmts.set(d.stmt, { d, names: [] }); stmts.get(d.stmt).names.push(n); }
    for (const [st, { d, names }] of stmts) {
      const should = names.some((n) => exp.has(n));
      const at = st.start - m.bodyStart;
      if (d.exported && !should) edits.push([at, d.start - st.start, ""]);
      else if (!d.exported && should) {
        if (st.loc.start.column !== 0) { say(m.file, d.line, `"${names[0]}" has to be exported, but its declaration doesn't start a line (put it on a line of its own)`); continue; }
        edits.push([at, 0, "export "]);
      }
      if (d.exported && should && st.loc.start.column !== 0) say(m.file, d.line, "an export has to start its line");
    }
    let body = m.split.body;
    for (const [at, del, ins] of edits.sort((a, b) => b[0] - a[0])) body = body.slice(0, at) + ins + body.slice(at + del);
    const want2 = block + body.replace(/\n*$/, "\n");
    if (want2 !== m.text) {
      if (fix) { writeFileSync(join(ROOT, m.file), want2); fixed.push(m.file); }
      else {
        const why = [];
        if (block !== (m.text.slice(0, m.bodyStart))) why.push("its imports aren't what it uses (or not in the usual order and format)");
        if (edits.length) why.push(`its exports aren't what other modules import (${edits.length} to change)`);
        if (!why.length) why.push("it doesn't end with exactly one line break");
        say(m.file, 0, why.join("; ") + ": run node tools/check.mjs --fix");
      }
    }
  }

  // a UI icon that doesn't exist would show as its name, in words ("icon" itself: a list of field names)
  const icons = iconNames(mods.get("src/ui/icons.js"));
  if (icons.size) for (const m of mods.values()) walk(m.ast, (n) => {
    const at = n.type === "Property" && !n.computed && ["icon", "ico"].includes(n.key.name || n.key.value) ? n.value
      : n.type === "CallExpression" && n.callee.name === "icon" ? n.arguments[0] : n.type === "CallExpression" && n.callee.name === "setIcon" ? n.arguments[1] : null;
    for (const x of wordsOf(at)) if (!icons.has(x.value) && x.value !== "icon") say(m.file, x.loc.start.line, `there is no icon "${x.value}" (src/ui/icons.js)`);
  });

  // Node loads src/shared/ for the MCP server: src/package.json makes src/'s .js files ES modules there
  if (order.some(isShared)) {
    let type = null;
    try { type = JSON.parse(read("src/package.json")).type; } catch {}
    if (type !== "module") say("src/package.json", 0, 'has to say "type": "module" (Node loads src/shared/ for the MCP server, as ES modules)');
  }

  // the page may only reach the Supabase project in config.js (index.html's CSP): with *.supabase.co, code that got
  // into the page could send what it reads to a project of its own
  const proj = /supabaseUrl:\s*"https:\/\/([^"/]+)"/.exec(read("config.js")), conn = /connect-src ([^;"]*)/.exec(read("index.html"));
  const sb = conn ? conn[1].split(/\s+/).filter((x) => /supabase|\*/.test(x)).sort().join(" ") : "";
  if (proj && sb !== `https://${proj[1]} wss://${proj[1]}`) say("index.html", 0, `connect-src has to allow exactly https://${proj[1]} and wss://${proj[1]} (config.js), not "${sb}"`);
  // the same for the call server (callsUrl): that one and no other, and none while calls are off
  const calls = /callsUrl:\s*"([^"]*)"/.exec(read("config.js")), host = calls && calls[1].replace(/^https:\/\//, "");
  const inCsp = conn ? conn[1].split(/\s+/).filter((x) => /^wss:/.test(x) && !/supabase/.test(x)).join(" ") : "";
  if (calls && inCsp !== (host ? "wss://" + host : "")) say("index.html", 0, `connect-src has to match callsUrl in config.js ("${calls[1]}"): https:// and wss:// of it, not "${inCsp}"`);
  if (host && !conn[1].split(/\s+/).includes("https://" + host)) say("index.html", 0, `connect-src needs https://${host} too (callsUrl in config.js)`);

  // every file in src/ is part of the build
  for (const f of listFiles("src", ".js")) if (!pos.has(f)) say(f, 0, "src/main.js doesn't import it, so it isn't in app.js (add an import line where it should run)");
  let css = [];
  try { css = styleFiles(); } catch (e) { problems.push(e.message); }
  const cssSet = new Set(css);
  if (cssSet.size !== css.length) problems.push("src/style.css imports a stylesheet twice");
  for (const f of css) { try { read(f); } catch { say(f, 0, "src/style.css imports it, but it isn't there"); } }
  // menus, dialogs and settings use the shared sizes and corners (docs/menu-style.md), so they can't drift apart again
  const OWN_SIZES = new Set(["base", "layout", "messages", "message-style", "motion", "scrollbars", "voice", "icons"].map((x) => `src/css/${x}.css`));
  for (const f of css) if (!OWN_SIZES.has(f)) read(f).split("\n").forEach((line, i) => {
    const m = /font-size: (12|13|14|15|17)px|border-radius: (6|8|12)px/.exec(line);
    if (m) say(f, i + 1, `"${m[0]}": use the token (--fs-*, --r-*; docs/menu-style.md)`);
  });
  for (const f of listFiles("src", ".css")) if (f !== "src/style.css" && !cssSet.has(f)) say(f, 0, "src/style.css doesn't import it, so it isn't in style.css");

  return { problems, fixed, modules: mods.size, names: owner.size };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const fix = process.argv.includes("--fix");
  let r = check({ fix });
  if (fix && r.fixed.length) {
    console.log(`fixed the imports and exports of ${r.fixed.length} file${r.fixed.length > 1 ? "s" : ""}:\n  ` + r.fixed.join("\n  "));
    r = check();
  }
  if (r.problems.length) {
    console.log(r.problems.join("\n"));
    console.log(`\n${r.problems.length} problem${r.problems.length > 1 ? "s" : ""} in src/`);
    process.exitCode = 1;
  } else console.log(`src/: ${r.modules} modules, ${r.names} top-level names; imports, exports and names all check out`);
}
