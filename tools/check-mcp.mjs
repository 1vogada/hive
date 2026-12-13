#!/usr/bin/env node
// Keeps the MCP server's modules honest (mcp/README.md "The code"): mcp/hive-mcp.mjs and mcp/lib/**/*.mjs.
//   node tools/check-mcp.mjs         check; exit 1 on any problem
//   node tools/check-mcp.mjs --fix   first rewrite every module's import lines and `export`s to match what the modules
//                                    really use, then check
// Unlike src/ (joined into one app.js), these are real ES modules that Node loads as they are. What it checks:
//   - every name a module uses is declared in it, imported, or a Node global (tools/lib/globals.mjs NODE_GLOBALS): a
//     typo or a missing import fails here, not when a tool call first reaches that line
//   - imports: only names that are used, from the module that declares them (or, for Node's modules and other files,
//     from where the other modules import them), in one format and order: Node's and other files' first, then the
//     rules the server shares with the app (src/shared/, see src/README.md), then the server's own modules, each
//     sorted by path
//   - exports of mcp/lib/: exactly the names other modules import, as `export function|const|let|class` at the start of
//     a line. mcp/hive-mcp.mjs is the one module the tests and tools/ import: whatever they use from mcp/lib/ it
//     re-exports (`export { … } from "./lib/…";` lines, which --fix keeps pointing at the module that declares each name)
//   - top-level names are unique across these modules and src/shared/ (so --fix knows where a name comes from); a
//     name src/shared/ has is imported from there, never declared again here
//   - no module assigns to another module's variable (an import can't be assigned to; give the owner a setter)
//   - nothing reads, while the modules load, a const/let/class of a module that Node runs later (an import cycle)
//   - mcp/lib/ never imports mcp/hive-mcp.mjs (tools/demo-users.mjs loads it more than once; mcp/lib/ is loaded once),
//     and mcp/hive-mcp.mjs reaches every module in it
// --fix does the imports and exports; it says what is left for you.
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import * as acorn from "./lib/acorn.mjs";
import { analyze } from "./lib/scope.mjs";
import { NODE_GLOBALS } from "./lib/globals.mjs";
import { ROOT } from "./build.mjs";
import { appFiles } from "./build.mjs";
import { byName, declKind, declNames, importLine, isShared, relPath } from "./check.mjs";

export const ENTRY = "mcp/hive-mcp.mjs";
const LIB = "mcp/lib";
const read = (f) => readFileSync(join(ROOT, f), "utf8").replace(/^﻿/, "").replace(/\r\n/g, "\n");

// the app's modules the server imports too (src/shared/: one copy of the rules for both), in src/main.js's order
export function sharedFiles() {
  try { return appFiles().filter(isShared); } catch { return []; }
}

// the server's modules: the entry, then mcp/lib/ (sorted, subfolders too)
export function mcpFiles() {
  const out = [];
  const walk = (d) => {
    let ents;
    try { ents = readdirSync(join(ROOT, d), { withFileTypes: true }); } catch { return; }
    for (const e of ents.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = posix.join(d, e.name);
      if (e.isDirectory()) walk(p); else if (e.name.endsWith(".mjs")) out.push(p);
    }
  };
  walk(LIB);
  return [ENTRY, ...out.sort()];
}

const isHead = (st) => st.type === "ImportDeclaration" || ((st.type === "ExportNamedDeclaration" || st.type === "ExportAllDeclaration") && !!st.source);
const resolveFrom = (file, from) => (from.startsWith(".") ? posix.normalize(posix.join(posix.dirname(file), from)) : from);
const fromOf = (file, target) => (target.startsWith("mcp/") || target.startsWith("tools/") ? relPath(file, target) : target);

export function checkMcp({ fix = false } = {}) {
  const problems = [];
  const say = (file, line, msg) => problems.push(`${file}${line ? ":" + line : ""}: ${msg}`);
  const files = mcpFiles();
  const inSet = new Set(files);
  const shared = new Map(); // src/shared/ file → Map(name → { exported, line })
  for (const file of sharedFiles()) {
    let ast;
    try { ast = acorn.parse(read(file), { ecmaVersion: "latest", sourceType: "module", locations: true }); }
    catch (e) { say(file, e.loc && e.loc.line, `can't be read or parsed (${e.message}): run node tools/check.mjs`); continue; }
    const names = new Map();
    for (const st of ast.body) {
      if (st.type === "ImportDeclaration") continue;
      const d = st.type === "ExportNamedDeclaration" ? st.declaration : st;
      if (d) for (const nm of declNames(d)) names.set(nm, { exported: st.type === "ExportNamedDeclaration", line: st.loc.start.line });
    }
    shared.set(file, names);
  }
  const known = (from) => inSet.has(from) || shared.has(from); // the server's own modules, or src/shared/

  // every module: its text, head (imports and re-exports), AST, top-level declarations
  const mods = new Map();
  for (const file of files) {
    let text, ast;
    try { text = read(file); } catch (e) { say(file, 0, `can't be read (${e.code || e.message})`); continue; }
    try { ast = acorn.parse(text, { ecmaVersion: "latest", sourceType: "module", locations: true, allowHashBang: true }); }
    catch (e) { say(file, e.loc && e.loc.line, `doesn't parse: ${e.message}`); continue; }
    let n = 0;
    while (n < ast.body.length && isHead(ast.body[n])) n++;
    const head = ast.body.slice(0, n), rest = ast.body.slice(n);
    for (const st of rest) if (isHead(st)) say(file, st.loc.start.line, "imports (and re-exports) go at the top, before the code");
    const prefix = head.length ? text.slice(0, head[0].start) : "";
    if (file !== ENTRY && prefix.trim()) say(file, 1, "a module of mcp/lib/ starts with its imports (put the comment under them)");
    const body = head.length ? text.slice(head.at(-1).end).replace(/^\n+/, "") : text;
    const imports = [], reexports = [];
    for (const st of head) {
      const from = resolveFrom(file, st.source.value), internal = known(from);
      if (st.type === "ExportAllDeclaration") { say(file, st.loc.start.line, "no `export * from`: name what is re-exported"); continue; }
      if (st.type === "ExportNamedDeclaration") {
        if (file !== ENTRY) { say(file, st.loc.start.line, "only mcp/hive-mcp.mjs re-exports (it is the module the tests and tools/ import)"); continue; }
        if (!internal) { say(file, st.loc.start.line, `re-exports from ${st.source.value}, which isn't one of the server's modules (or src/shared/)`); continue; }
        for (const s of st.specifiers) {
          if (s.local.name !== s.exported.name) say(file, st.loc.start.line, `re-export "${s.local.name}" under its own name (no \`as\`)`);
          reexports.push({ name: s.local.name, from, line: st.loc.start.line });
        }
        continue;
      }
      const names = [];
      let plain = true;
      for (const s of st.specifiers) {
        if (s.type !== "ImportSpecifier" || s.imported.name !== s.local.name) plain = false;
        else names.push(s.local.name);
      }
      if (!plain) {
        if (internal) say(file, st.loc.start.line, "import the server's own modules and src/shared/ as `import { a, b } from \"./x.mjs\";` (no default, no `* as`, no `as`)");
        imports.push({ from, internal, text: text.slice(st.start, st.end), names: null });
      } else imports.push({ from, internal, names, line: st.loc.start.line });
    }
    const decls = new Map();
    for (const st of rest) {
      if (st.type === "ExportDefaultDeclaration" || (st.type === "ExportNamedDeclaration" && !st.declaration)) {
        say(file, st.loc.start.line, "only `export function|const|let|class ...` (no export default, no `export { }` list)");
        continue;
      }
      const exported = st.type === "ExportNamedDeclaration";
      const d = exported ? st.declaration : st;
      for (const nm of declNames(d)) decls.set(nm, { kind: declKind(d), stmt: st, exported, line: st.loc.start.line, start: d.start });
      if (exported && text.slice(st.start, d.start) !== "export ") say(file, st.loc.start.line, "write an export as `export ` and the declaration, with one space");
    }
    mods.set(file, { file, text, ast, prefix, body, bodyStart: text.length - body.length, imports, reexports, decls, an: analyze(ast) });
  }

  // who declares each top-level name (src/shared/ first); where the modules get each name of Node's (or another
  // file's) from
  const owner = new Map();
  for (const [file, names] of shared) for (const nm of names.keys()) owner.set(nm, file);
  for (const m of mods.values()) for (const [nm, d] of m.decls) {
    if (owner.has(nm)) say(m.file, d.line, shared.has(owner.get(nm)) ? `"${nm}" is in ${owner.get(nm)} already: import it from there instead (one copy of the rules for the app and this server)`
      : `"${nm}" is also declared in ${owner.get(nm)} (top-level names are unique across the MCP server's modules)`);
    else owner.set(nm, m.file);
  }
  const outside = new Map(); // name → source ("node:fs", "mcp/realtime.mjs")
  for (const m of mods.values()) for (const imp of m.imports) if (!imp.internal && imp.names) for (const nm of imp.names) {
    if (owner.has(nm)) say(m.file, imp.line, `imports "${nm}" from ${imp.from}, but ${owner.get(nm)} declares a "${nm}" too`);
    else if (outside.has(nm) && outside.get(nm) !== imp.from) say(m.file, imp.line, `imports "${nm}" from ${imp.from}, another module from ${outside.get(nm)}`);
    else outside.set(nm, imp.from);
  }

  // what each module needs: from the server's modules (file → Map(source → names)) and from outside (Map(source → names))
  const need = new Map(), needOut = new Map(), loadUses = [];
  for (const m of mods.values()) {
    const want = new Map(), wantOut = new Map();
    const add = (map, src, nm) => { if (!map.has(src)) map.set(src, new Set()); map.get(src).add(nm); };
    const use = (nm, uses) => {
      const src = owner.get(nm);
      if (src && src !== m.file) {
        if (src === ENTRY) { say(m.file, uses[0].id.loc.start.line, `uses "${nm}", which mcp/hive-mcp.mjs declares: mcp/lib/ can't import it (move it into mcp/lib/)`); return; }
        const w = uses.find((r) => r.write);
        if (w) say(m.file, w.id.loc.start.line, `assigns to "${nm}", which belongs to ${src}: an import can't be assigned to (add a setter function in ${src} and call that)`);
        if (shared.has(src) && !shared.get(src).get(nm).exported) say(src, shared.get(src).get(nm).line, `${m.file} uses "${nm}", but this module doesn't export it: run node tools/check.mjs --fix`);
        add(want, src, nm);
        if (uses.some((r) => r.load)) loadUses.push({ file: m.file, name: nm, src, line: uses.find((r) => r.load).id.loc.start.line });
        return;
      }
      if (src === m.file) return;
      if (outside.has(nm)) { add(wantOut, outside.get(nm), nm); return; }
      if (!NODE_GLOBALS.has(nm)) say(m.file, uses[0].id.loc.start.line, `"${nm}" is not defined in any of the MCP server's modules or src/shared/ (a typo? a Node global goes in tools/lib/globals.mjs)`);
    };
    for (const [nm, v] of m.an.top.vars) {
      if (v.kind === "import") {
        if (!v.refs.length) continue;
        const imp = m.imports.find((i) => i.names && i.names.includes(nm));
        if (imp && !imp.internal) { if (v.refs.some((r) => r.write)) say(m.file, v.refs.find((r) => r.write).id.loc.start.line, `assigns to "${nm}", an import`); add(wantOut, imp.from, nm); continue; }
        if (!imp) continue; // (a default or namespace import of another file: kept as written)
        if (!owner.has(nm)) { say(m.file, imp.line, `imports "${nm}", but no module of the MCP server (or src/shared/) declares it`); continue; }
        use(nm, v.refs);
      } else if (v.refs.length && m.decls.has(nm)) {
        const d = m.decls.get(nm);
        if (d.kind !== "function" && d.kind !== "var") {
          const early = v.refs.find((u) => u.load && u.id.start < d.start);
          if (early) say(m.file, early.id.loc.start.line, `"${nm}" is used while the module loads, before its ${d.kind} declaration has run (move the use into a function, or the declaration up)`);
        }
      }
    }
    for (const [nm, uses] of m.an.free) use(nm, uses);
    need.set(m.file, want);
    needOut.set(m.file, wantOut);
  }

  // what each module of mcp/lib/ has to export: what the others import, and what the entry re-exports
  const exportsOf = new Map([...mods.keys()].map((f) => [f, new Set()]));
  for (const want of need.values()) for (const [src, names] of want) for (const nm of names) exportsOf.get(src) && exportsOf.get(src).add(nm);
  const entry = mods.get(ENTRY), pub = new Map(); // re-exported name → the module that declares it
  if (entry) for (const r of entry.reexports) {
    const src = owner.get(r.name);
    if (!src) say(ENTRY, r.line, `re-exports "${r.name}", but no module of the MCP server (or src/shared/) declares it`);
    else if (src === ENTRY) say(ENTRY, r.line, `re-exports "${r.name}", which it declares itself (export the declaration)`);
    else { pub.set(r.name, src); if (exportsOf.has(src)) exportsOf.get(src).add(r.name); }
  }

  // the canonical text of each module; differences are problems, or fixes with --fix
  const fixed = [], deps = new Map();
  for (const m of mods.values()) {
    const want = need.get(m.file), wantOut = needOut.get(m.file);
    const lines = [];
    // Node's modules and other files, sorted by where from; a default or `* as` import stays as written
    const outs = new Map([...wantOut].map(([src, names]) => [src, { names }]));
    for (const imp of m.imports) if (!imp.internal && !imp.names) outs.set(imp.from + "\0" + imp.text, { text: imp.text });
    for (const [src, o] of [...outs].sort((a, b) => (a[0] < b[0] ? -1 : 1))) lines.push(o.text || importLine([...o.names].sort(byName), fromOf(m.file, src)));
    // the rules shared with the app (src/shared/), then the server's own modules, each sorted by path
    const own = [...want.keys()].sort((a, b) => (shared.has(a) !== shared.has(b) ? (shared.has(a) ? -1 : 1) : a < b ? -1 : 1));
    for (const src of own) lines.push(importLine([...want.get(src)].sort(byName), relPath(m.file, src)));
    // the entry's re-exports, by the module that declares them
    const re = new Map();
    if (m.file === ENTRY) for (const [nm, src] of pub) { if (!re.has(src)) re.set(src, []); re.get(src).push(nm); }
    const reSrcs = [...re.keys()].sort((a, b) => (shared.has(a) !== shared.has(b) ? (shared.has(a) ? -1 : 1) : a < b ? -1 : 1));
    for (const src of reSrcs) lines.push(importLine(re.get(src).sort(byName), relPath(m.file, src), "export"));
    deps.set(m.file, [...own, ...reSrcs.filter((s) => !own.includes(s))].filter((s) => s !== m.file && !shared.has(s))); // (src/shared/ never imports the server)
    const block = lines.length ? lines.join("\n") + "\n\n" : "";

    // exports (mcp/lib/ only: the entry's own exports are what the tests and tools/ use)
    const edits = [];
    if (m.file !== ENTRY) {
      const exp = exportsOf.get(m.file);
      const stmts = new Map();
      for (const [nm, d] of m.decls) { if (!stmts.has(d.stmt)) stmts.set(d.stmt, { d, names: [] }); stmts.get(d.stmt).names.push(nm); }
      for (const [st, { d, names }] of stmts) {
        const should = names.some((nm) => exp.has(nm));
        const at = st.start - m.bodyStart;
        if (d.exported && !should) edits.push([at, d.start - st.start, ""]);
        else if (!d.exported && should) {
          if (st.loc.start.column !== 0) { say(m.file, d.line, `"${names[0]}" has to be exported, but its declaration doesn't start a line (put it on a line of its own)`); continue; }
          edits.push([at, 0, "export "]);
        }
        if (d.exported && should && st.loc.start.column !== 0) say(m.file, d.line, "an export has to start its line");
      }
    }
    let body = m.body;
    for (const [at, del, ins] of edits.sort((a, b) => b[0] - a[0])) body = body.slice(0, at) + ins + body.slice(at + del);
    const text = m.prefix + block + body.replace(/\n*$/, "\n");
    if (text !== m.text) {
      if (fix) { writeFileSync(join(ROOT, m.file), text); fixed.push(m.file); }
      else {
        const why = [];
        if (m.prefix + block !== m.text.slice(0, m.bodyStart)) why.push("its imports aren't what it uses (or not in the usual order and format)");
        if (edits.length) why.push(`its exports aren't what the other modules import (${edits.length} to change)`);
        if (!why.length) why.push("it doesn't end with exactly one line break");
        say(m.file, 0, why.join("; ") + ": run node tools/check-mcp.mjs --fix");
      }
    }
  }

  // the order Node runs the modules in (each one's imports first, in order; a module already on the way is skipped):
  // a const / let / class read while a module loads must belong to a module that ran before it
  const ran = new Map(), state = new Map();
  const visit = (f) => {
    state.set(f, 1);
    for (const d of deps.get(f) || []) if (!state.has(d)) visit(d);
    ran.set(f, ran.size);
  };
  if (entry) visit(ENTRY);
  for (const f of mods.keys()) if (!ran.has(f)) say(f, 0, "nothing imports it (mcp/hive-mcp.mjs doesn't reach it)");
  for (const u of loadUses) {
    const d = mods.get(u.src) && mods.get(u.src).decls.get(u.name);
    if (!d || d.kind === "function" || d.kind === "var") continue;
    if (ran.has(u.src) && ran.has(u.file) && ran.get(u.src) > ran.get(u.file))
      say(u.file, u.line, `"${u.name}" is read while the modules load, but Node runs ${u.src} after this module (an import cycle): move the use into a function, or ${u.name} to a module this one doesn't lead back to`);
  }

  return { problems, fixed, modules: mods.size, names: owner.size, shared: shared.size };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const fix = process.argv.includes("--fix");
  let r = checkMcp({ fix });
  if (fix && r.fixed.length) {
    console.log(`fixed the imports and exports of ${r.fixed.length} file${r.fixed.length > 1 ? "s" : ""}:\n  ` + r.fixed.join("\n  "));
    r = checkMcp();
  }
  if (r.problems.length) {
    console.log(r.problems.join("\n"));
    console.log(`\n${r.problems.length} problem${r.problems.length > 1 ? "s" : ""} in the MCP server's modules`);
    process.exitCode = 1;
  } else console.log(`mcp/: ${r.modules} modules (and the ${r.shared} of src/shared/), ${r.names} top-level names; imports, exports and names all check out`);
}
