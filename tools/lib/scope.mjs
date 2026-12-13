// Names in a JavaScript file: what each scope declares, which declaration every name refers to, and the names the
// file uses without declaring them (its free names: globals, or names another module has to provide).
// Works on an acorn AST (tools/lib/acorn.mjs). Written for Hive's code, so strict mode only: block-scoped function
// declarations, no `with`, no direct eval. tools/check.mjs uses it to keep src/'s imports and exports honest.
//
//   const { top, free } = analyze(ast)
//   top    the module (or script) scope: top.vars is a Map name → { kind, id, refs }
//            kind: "import", "function", "class", "const", "let", "var"; id: the declaring Identifier;
//            refs: every use [{ id, write, load }] (write: assigned to, or ++ / --; load: not inside any function,
//            so it runs while the file loads)
//   free   Map name → [{ id, write, load }], the uses of names no scope of the file declares

class Scope {
  constructor(upper, isFn) { this.upper = upper; this.isFn = isFn; this.vars = new Map(); }
  fnScope() { let s = this; while (!s.isFn) s = s.upper; return s; }
  declare(name, kind, id) { if (!this.vars.has(name)) this.vars.set(name, { kind, id, refs: [] }); }
}

const SKIP = new Set(["type", "start", "end", "loc", "range"]);

export function analyze(ast) {
  const top = new Scope(null, true);
  const refs = []; // { id, scope, write }, resolved once every declaration is known (hoisting)

  const ref = (id, scope, write = false) => refs.push({ id, scope, write });

  // a binding pattern (declarations, parameters, catch): its names go in `into`; default values and computed keys
  // are expressions evaluated in `scope`
  function bind(p, into, kind, scope) {
    switch (p.type) {
      case "Identifier": into.declare(p.name, kind, p); break;
      case "ObjectPattern":
        for (const pr of p.properties) {
          if (pr.type === "RestElement") bind(pr.argument, into, kind, scope);
          else { if (pr.computed) expr(pr.key, scope); bind(pr.value, into, kind, scope); }
        }
        break;
      case "ArrayPattern": for (const e of p.elements) if (e) bind(e, into, kind, scope); break;
      case "RestElement": bind(p.argument, into, kind, scope); break;
      case "AssignmentPattern": bind(p.left, into, kind, scope); expr(p.right, scope); break;
      default: throw new Error("unexpected binding pattern " + p.type);
    }
  }

  // an assignment target: names in it are written, member expressions are read
  function target(p, scope) {
    switch (p.type) {
      case "Identifier": ref(p, scope, true); break;
      case "MemberExpression": expr(p, scope); break;
      case "ObjectPattern":
        for (const pr of p.properties) {
          if (pr.type === "RestElement") target(pr.argument, scope);
          else { if (pr.computed) expr(pr.key, scope); target(pr.value, scope); }
        }
        break;
      case "ArrayPattern": for (const e of p.elements) if (e) target(e, scope); break;
      case "RestElement": target(p.argument, scope); break;
      case "AssignmentPattern": target(p.left, scope); expr(p.right, scope); break;
      case "ParenthesizedExpression": target(p.expression, scope); break;
      default: throw new Error("unexpected assignment target " + p.type);
    }
  }

  function fn(node, outer) {
    const s = new Scope(outer, true);
    if (node.type === "FunctionExpression" && node.id) s.declare(node.id.name, "function", node.id);
    if (node.type !== "ArrowFunctionExpression") s.declare("arguments", "arguments", null);
    for (const p of node.params) bind(p, s, "param", s);
    if (node.body.type === "BlockStatement") for (const st of node.body.body) stmt(st, s);
    else expr(node.body, s);
  }

  function cls(node, outer, declareIn) {
    if (node.id && declareIn) declareIn.declare(node.id.name, "class", node.id);
    const s = new Scope(outer, false);
    if (node.id) s.declare(node.id.name, "class", node.id);
    if (node.superClass) expr(node.superClass, s);
    for (const el of node.body.body) {
      if (el.type === "StaticBlock") { const b = new Scope(s, true); for (const st of el.body) stmt(st, b); continue; }
      if (el.computed) expr(el.key, s);
      if (el.type === "MethodDefinition") fn(el.value, s);
      else if (el.value) expr(el.value, new Scope(s, true)); // a field's initializer: a function of its own
    }
  }

  function vars(d, scope) {
    const into = d.kind === "var" ? scope.fnScope() : scope;
    for (const v of d.declarations) { bind(v.id, into, d.kind, scope); if (v.init) expr(v.init, scope); }
  }

  function block(body, scope) { const s = new Scope(scope, false); for (const st of body) stmt(st, s); }

  function stmt(n, scope) {
    switch (n.type) {
      case "ImportDeclaration":
        for (const sp of n.specifiers) scope.declare(sp.local.name, "import", sp.local);
        return;
      case "ExportNamedDeclaration":
        if (n.declaration) return stmt(n.declaration, scope);
        if (!n.source) for (const sp of n.specifiers) ref(sp.local, scope);
        return;
      case "ExportDefaultDeclaration": {
        const d = n.declaration;
        if (d.type === "FunctionDeclaration" || d.type === "ClassDeclaration") return stmt(d, scope);
        return expr(d, scope);
      }
      case "ExportAllDeclaration": return;
      case "FunctionDeclaration":
        if (n.id) scope.declare(n.id.name, "function", n.id);
        return fn(n, scope);
      case "ClassDeclaration": return cls(n, scope, scope);
      case "VariableDeclaration": return vars(n, scope);
      case "BlockStatement": return block(n.body, scope);
      case "StaticBlock": return block(n.body, scope);
      case "ForStatement": {
        const s = n.init && n.init.type === "VariableDeclaration" && n.init.kind !== "var" ? new Scope(scope, false) : scope;
        if (n.init) { if (n.init.type === "VariableDeclaration") vars(n.init, s); else expr(n.init, s); }
        if (n.test) expr(n.test, s);
        if (n.update) expr(n.update, s);
        return stmt(n.body, s);
      }
      case "ForInStatement": case "ForOfStatement": {
        const l = n.left;
        const s = l.type === "VariableDeclaration" && l.kind !== "var" ? new Scope(scope, false) : scope;
        if (l.type === "VariableDeclaration") for (const v of l.declarations) bind(v.id, l.kind === "var" ? scope.fnScope() : s, l.kind, s);
        else target(l, s);
        expr(n.right, s);
        return stmt(n.body, s);
      }
      case "CatchClause": {
        const s = new Scope(scope, false);
        if (n.param) bind(n.param, s, "catch", s);
        return block(n.body.body, s);
      }
      case "SwitchStatement": {
        expr(n.discriminant, scope);
        const s = new Scope(scope, false);
        for (const c of n.cases) { if (c.test) expr(c.test, s); for (const st of c.consequent) stmt(st, s); }
        return;
      }
      case "LabeledStatement": return stmt(n.body, scope);
      case "BreakStatement": case "ContinueStatement": case "EmptyStatement": case "DebuggerStatement": return;
      default: return generic(n, scope);
    }
  }

  function expr(n, scope) {
    switch (n.type) {
      case "Identifier": return ref(n, scope);
      case "FunctionExpression": case "ArrowFunctionExpression": return fn(n, scope);
      case "ClassExpression": return cls(n, scope, null);
      case "MemberExpression":
        expr(n.object, scope);
        if (n.computed) expr(n.property, scope);
        return;
      case "Property":
        if (n.computed) expr(n.key, scope);
        return expr(n.value, scope);
      case "AssignmentExpression":
        if (n.left.type === "Identifier" || /Pattern$/.test(n.left.type)) target(n.left, scope);
        else expr(n.left, scope);
        return expr(n.right, scope);
      case "UpdateExpression":
        if (n.argument.type === "Identifier") return ref(n.argument, scope, true);
        return expr(n.argument, scope);
      case "MetaProperty": case "ThisExpression": case "Super": case "Literal": case "PrivateIdentifier": return;
      default: return generic(n, scope);
    }
  }

  // every other node: its children are statements or expressions
  function generic(n, scope) {
    for (const k in n) {
      if (SKIP.has(k)) continue;
      const c = n[k];
      if (Array.isArray(c)) { for (const x of c) if (x && typeof x.type === "string") child(x, scope); }
      else if (c && typeof c.type === "string") child(c, scope);
    }
  }
  const child = (x, scope) => (/Statement$|Declaration$|^CatchClause$|^StaticBlock$/.test(x.type) ? stmt(x, scope) : expr(x, scope));

  if (ast.type !== "Program") throw new Error("analyze() wants a Program");
  for (const st of ast.body) stmt(st, top);

  const free = new Map();
  for (const r of refs) {
    let load = true;
    for (let s = r.scope; s && s !== top; s = s.upper) if (s.isFn) { load = false; break; }
    let s = r.scope, v = null;
    while (s && !(v = s.vars.get(r.id.name))) s = s.upper;
    const use = { id: r.id, write: r.write, load };
    if (v) v.refs.push(use);
    else { if (!free.has(r.id.name)) free.set(r.id.name, []); free.get(r.id.name).push(use); }
  }
  return { top, free };
}
