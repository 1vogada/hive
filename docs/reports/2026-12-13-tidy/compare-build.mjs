// Was a refactor a pure move? Compares an older app.js (a build of main: node -e 'import("./tools/build.mjs").then((m)
// => process.stdout.write(m.buildApp()))' > /tmp/app.before.js) with a build of this checkout:
//   - top-level declarations by name: gone, new, and the ones whose text changed (-v: the changed lines)
//   - the statements that run at load and aren't plain declarations (listeners, calls, consts computed from other
//     values): the same ones, in the same order? Functions and consts of literals or arrows can move freely in one
//     scope (tools/check.mjs checks that nothing uses a const before its line runs)
//   node docs/reports/2026-12-13-tidy/compare-build.mjs /tmp/app.before.js [-v]
import { readFileSync } from "node:fs";
import { buildApp } from "../../../tools/build.mjs";
import * as acorn from "../../../tools/lib/acorn.mjs";

const [OLD, V] = process.argv.slice(2);
const before = readFileSync(OLD, "utf8"), after = buildApp();
const body = (t) => acorn.parse(t, { ecmaVersion: "latest" }).body[0].expression.callee.body.body;
function decls(t) {
  const m = new Map();
  for (const s of body(t)) {
    const text = t.slice(s.start, s.end);
    if (s.type === "FunctionDeclaration" || s.type === "ClassDeclaration") m.set(s.id.name, text);
    else if (s.type === "VariableDeclaration") m.set(s.declarations.map((d) => t.slice(d.id.start, d.id.end)).join(","), text);
  }
  return m;
}
const a = decls(before), b = decls(after);
const changed = [...a.keys()].filter((k) => b.has(k) && a.get(k) !== b.get(k));
console.log(`top-level declarations: ${a.size} before, ${b.size} after`);
console.log("  gone: " + ([...a.keys()].filter((k) => !b.has(k)).join(" ") || "-"));
console.log("  new: " + ([...b.keys()].filter((k) => !a.has(k)).join(" ") || "-"));
console.log("  text changed: " + (changed.join(" ") || "-"));
if (V === "-v") for (const k of changed) {
  const x = a.get(k).split("\n"), y = b.get(k).split("\n");
  console.log("== " + k);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if (x[i] !== y[i]) console.log("  - " + (x[i] ?? "").slice(0, 160) + "\n  + " + (y[i] ?? "").slice(0, 160));
}
const pure = (s) => /^(Function|Class)Declaration$/.test(s.type)
  || (s.type === "VariableDeclaration" && s.declarations.every((d) => !d.init || /^(Literal|ArrowFunctionExpression|FunctionExpression)$/.test(d.init.type)));
const runs = (t) => body(t).filter((s) => !pure(s)).map((s) => t.slice(s.start, s.end));
const ra = runs(before), rb = runs(after);
const head = (x) => x.slice(0, 40).split("\n")[0];
const gone = ra.filter((x) => !rb.includes(x)), added = rb.filter((x) => !ra.includes(x));
// the same order: what both have, in the order each runs it
const ca = ra.filter((x) => rb.includes(x)), cb = rb.filter((x) => ra.includes(x));
console.log(`statements that run at load: ${ra.length} before, ${rb.length} after; the ones both have run in the same order: ${ca.length === cb.length && ca.every((x, i) => x === cb[i])}`);
for (const x of gone) console.log("  only before: " + head(x));
for (const x of added) console.log("  only after: " + head(x));
