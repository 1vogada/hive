// Step 5, the MCP side: drop mcp/lib/'s own copies of what src/shared/ now has (each statement with the comment lines
// right above it, section headers aside), then: node tools/check-mcp.mjs --fix
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as acorn from "../../../tools/lib/acorn.mjs";
import { declNames } from "../../../tools/check.mjs";
import { mcpFiles, sharedFiles } from "../../../tools/check-mcp.mjs";
const ROOT = new URL("../../..", import.meta.url).pathname; // the repo
const SHARED = new Set();
for (const f of sharedFiles()) {
  const ast = acorn.parse(readFileSync(join(ROOT, f), "utf8"), { ecmaVersion: "latest", sourceType: "module" });
  for (const st of ast.body) { const d = st.type === "ExportNamedDeclaration" ? st.declaration : st; if (d && /Declaration$/.test(d.type) && d.type !== "ImportDeclaration") for (const n of declNames(d)) SHARED.add(n); }
}
const isComment = (l) => /^\s*\/\//.test(l);
const isSection = (l) => /^\s*\/\/ (-{2,}|>>>|<<<)/.test(l);
const MARKERS = /^\/\/ (>>> bot settings rules|<<< bot settings rules|>>> bot approvals rules|<<< bot approvals rules)/;
let total = 0;
for (const file of mcpFiles()) {
  const text = readFileSync(join(ROOT, file), "utf8"), lines = text.split("\n");
  const ast = acorn.parse(text, { ecmaVersion: "latest", sourceType: "module", locations: true, allowHashBang: true });
  const drop = new Set();
  for (const st of ast.body) {
    if (st.type === "ImportDeclaration" || st.source) continue;
    const d = st.type === "ExportNamedDeclaration" ? st.declaration : st;
    const names = d && /Declaration$/.test(d.type) ? declNames(d) : [];
    const sh = names.filter((n) => SHARED.has(n));
    if (!sh.length) continue;
    if (sh.length !== names.length) throw new Error(`${file}:${st.loc.start.line}: ${names.join(",")} is only partly shared`);
    let a = st.loc.start.line;
    while (a > 1 && isComment(lines[a - 2]) && !isSection(lines[a - 2])) a--;
    for (let i = a; i <= st.loc.end.line; i++) drop.add(i);
    total += names.length;
  }
  lines.forEach((l, i) => { if (MARKERS.test(l)) drop.add(i + 1); });
  if (!drop.size) continue;
  writeFileSync(join(ROOT, file), lines.filter((_, i) => !drop.has(i + 1)).join("\n"));
  console.log(`${file}: ${drop.size} lines out`);
}
console.log(`dropped ${total} names`);
