import { chanLinks } from "../channels/names.js";
import { texNode } from "./tex.js";
import { fillLines, fillPlain } from "./markdown.js";

// --- syntax highlighting for ``` blocks (```rust, ```js, ```py …) and code file previews. A small tokenizer per
// language: every token becomes a <span> with textContent (never innerHTML), so code can't inject anything.
// Colours: --hl-* in style.css. Unknown language: a quick guess from the code (hlGuess), else plain text.
const HL_W = (s) => new Set(s.split(" "));
const HL_C_KW = "break case const continue default do else enum extern for goto if inline return sizeof static struct switch typedef union volatile while";
const HL_C_TY = "auto char double float int long register short signed unsigned void bool size_t uint8_t uint16_t uint32_t uint64_t int8_t int16_t int32_t int64_t";
const HL_JS_KW = "break case catch class const continue debugger default delete do else export extends finally for from function if import in instanceof let new of return static super switch this throw try typeof var void while with yield async await get set";
const HL_LANGS = {
  rust: { kw: "as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type unsafe use where while macro_rules",
    ty: "i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize f32 f64 bool char str", lit: "true false None Some Ok Err",
    line: "//", block: true, q: "\"", rust: true },
  js: { kw: HL_JS_KW, lit: "true false null undefined NaN Infinity", line: "//", block: true, q: "\"'`", deco: true },
  ts: { kw: HL_JS_KW + " interface type enum implements private public protected readonly declare namespace abstract keyof infer is satisfies as",
    ty: "string number boolean any unknown never object symbol bigint", lit: "true false null undefined NaN Infinity", line: "//", block: true, q: "\"'`", deco: true },
  py: { kw: "and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case",
    ty: "int float str bool list dict set tuple bytes object type", lit: "True False None self cls", line: "#", q: "\"'", triple: true, deco: true },
  c: { kw: HL_C_KW, ty: HL_C_TY, lit: "NULL true false", line: "//", block: true, q: "\"'", pre: true },
  cpp: { kw: HL_C_KW + " class namespace template typename public private protected virtual override final new delete this using try catch throw operator friend explicit constexpr noexcept mutable",
    ty: HL_C_TY + " std string vector map", lit: "nullptr NULL true false", line: "//", block: true, q: "\"'", pre: true },
  java: { kw: "abstract assert break case catch class continue default do else enum extends final finally for if implements import instanceof interface native new package private protected public return static super switch synchronized this throw throws transient try volatile while var record",
    ty: "boolean byte char double float int long short void String", lit: "true false null", line: "//", block: true, q: "\"'", deco: true },
  kotlin: { kw: "as break class continue do else for fun if import in interface is object package return super this throw try typealias val var when while by companion data enum open override private protected public internal sealed suspend lateinit inline",
    ty: "Int Long Double Float Boolean String Char Unit Any", lit: "true false null", line: "//", block: true, q: "\"'", deco: true },
  cs: { kw: "abstract as base break case catch checked class const continue default delegate do else enum event explicit extern finally fixed for foreach goto if implicit in interface internal is lock namespace new operator out override params private protected public readonly ref return sealed sizeof static struct switch this throw try typeof unchecked unsafe using virtual volatile while async await var get set record",
    ty: "bool byte char decimal double float int long object sbyte short string uint ulong ushort void", lit: "true false null", line: "//", block: true, q: "\"'" },
  go: { kw: "break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var",
    ty: "bool byte complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr any", lit: "true false nil iota", line: "//", block: true, q: "\"'`" },
  swift: { kw: "as break case catch class continue default defer do else enum extension fallthrough for func guard if import in init inout internal is let private protocol public repeat return self static struct subscript super switch throw throws try var where while async await",
    ty: "Int Double Float Bool String Character Void", lit: "true false nil", line: "//", block: true, q: "\"", deco: true },
  php: { kw: "abstract and as break case catch class clone const continue declare default do echo else elseif empty endforeach endif extends final finally fn for foreach function global if implements include instanceof interface isset list namespace new or print private protected public require require_once return static switch throw trait try unset use var while yield",
    lit: "true false null TRUE FALSE NULL", line: "//", hash: true, block: true, q: "\"'", vars: true },
  rb: { kw: "alias and begin break case class def defined? do else elsif end ensure for if in module next not or redo rescue retry return self super then undef unless until when while yield require attr_accessor puts",
    lit: "true false nil", line: "#", q: "\"'", sym: true },
  lua: { kw: "and break do else elseif end for function goto if in local not or repeat return then until while", lit: "true false nil", line: "--", q: "\"'" },
  sh: { kw: "if then else elif fi for while until do done case esac in function return local export readonly declare echo exit set unset source alias sudo cd shift trap eval exec printf read test",
    line: "#", q: "\"'", vars: true },
  ps: { kw: "begin break catch class continue data do dynamicparam else elseif end exit filter finally for foreach from function if in param process return switch throw trap try until using var while",
    lit: "$true $false $null", line: "#", q: "\"'", vars: true, ci: true },
  sql: { kw: "select from where insert into values update set delete create table alter drop index view join left right inner outer full cross on group by order having limit offset as and or not null is in exists distinct union all primary key foreign references default unique check constraint returns return function procedure language begin end if then else elsif case when declare grant revoke policy using with trigger execute for each row before after replace security definer revoke to public schema extension cascade like ilike between asc desc count sum avg min max coalesce",
    ty: "int integer bigint smallint serial bigserial text varchar char boolean bool uuid jsonb json timestamptz timestamp date time numeric real double precision bytea void", lit: "true false null", line: "--", block: true, q: "'\"", ci: true },
  json: { lit: "true false null", q: "\"", keys: true },
  yaml: { lit: "true false null yes no on off ~", line: "#", q: "\"'", keys: true },
  toml: { lit: "true false", line: "#", q: "\"'", keys: true },
  css: { line: "", block: true, q: "\"'", css: true },
  html: { markup: true },
  diff: { diff: true },
};
const HL_ALIAS = { rs: "rust", javascript: "js", jsx: "js", mjs: "js", cjs: "js", node: "js", typescript: "ts", tsx: "ts", python: "py", python3: "py", py3: "py", gd: "py", gdscript: "py",
  h: "c", "c++": "cpp", cc: "cpp", cxx: "cpp", hpp: "cpp", hh: "cpp", ino: "cpp", kt: "kotlin", kts: "kotlin", csharp: "cs", golang: "go", ruby: "rb", bash: "sh", shell: "sh", zsh: "sh", console: "sh", shellsession: "sh",
  powershell: "ps", ps1: "ps", pwsh: "ps", psql: "sql", pgsql: "sql", plpgsql: "sql", postgres: "sql", postgresql: "sql", mysql: "sql", sqlite: "sql", jsonc: "json", json5: "json", yml: "yaml", ini: "toml", cfg: "toml", conf: "toml",
  scss: "css", sass: "css", less: "css", xml: "html", svg: "html", htm: "html", vue: "html", svelte: "html", xhtml: "html", patch: "diff", "c#": "cs", psm1: "ps", fish: "sh", dockerfile: "sh", makefile: "sh" };
Object.setPrototypeOf(HL_LANGS, null); Object.setPrototypeOf(HL_ALIAS, null); // a fence's name from a message ("```constructor", "```__proto__") finds nothing
const hlLang = (name) => { const n = String(name || "").toLowerCase(); return HL_LANGS[n] ? n : HL_ALIAS[n] || null; };
const HL_ESC = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const hlRe = new Map(), HL_END = "(?![\\s\\S])"; // HL_END: the very end of the code ($ is a line end: flag m)
// one regex per language, named groups: c comment, s string, x extra (attribute, decorator, $var, macro…), n number, w word
function hlRegex(k) {
  let re = hlRe.get(k);
  if (re) return re;
  const L = HL_LANGS[k], c = [], s = [], x = [];
  if (L.block) c.push("\\/\\*[\\s\\S]*?(?:\\*\\/|" + HL_END + ")");
  if (L.line) c.push(HL_ESC(L.line) + ".*");
  if (L.hash) c.push("#(?!\\[).*");
  if (L.rust) { x.push("#!?\\[[^\\]\\n]*\\]?", "'(?:\\\\.|[^\\\\'\\n])'", "'[A-Za-z_]\\w*"); s.push("b?r#*\"[\\s\\S]*?\"#*", "b'(?:\\\\.|[^\\\\'\\n])'"); }
  if (L.pre) x.push("^[ \\t]*#[ \\t]*\\w+");
  if (L.deco) x.push("@[A-Za-z_][\\w.]*");
  if (L.vars) x.push("\\$\\{[^}\\n]*\\}?", "\\$[A-Za-z_]\\w*", "\\$[0-9#?@!*$-]");
  if (L.sym) x.push(":[A-Za-z_]\\w*[?!]?");
  if (L.css) x.push("#[0-9a-fA-F]{3,8}\\b", "@[\\w-]+", "--[\\w-]+", "(?<![\\w-])[\\w-]+(?=\\s*:[^:{};\\n]*[;}])");
  if (L.keys && k !== "json") x.push("^[ \\t]*(?:-[ \\t]*)?[\\w.\"'-]+(?: +[\\w.\"'-]+)*(?=[ \\t]*[:=](?:\\s|$))", "^\\[[^\\]\\n]*\\]");
  if (L.triple) s.push("[rbfu]{0,2}\"\"\"[\\s\\S]*?(?:\"\"\"|" + HL_END + ")", "[rbfu]{0,2}'''[\\s\\S]*?(?:'''|" + HL_END + ")");
  for (const q of L.q || "") {
    const e = HL_ESC(q), pre = L.triple ? "[rbfu]{0,2}" : "";
    s.push(q === "`" ? "`(?:\\\\[\\s\\S]|[^`\\\\])*`?" : pre + e + "(?:\\\\.|[^" + e + "\\\\\\n])*" + e + "?");
  }
  const num = "\\b(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\\d[\\d_]*(?:\\.\\d[\\d_]*)?(?:[eE][+-]?\\d+)?)(?:[a-zA-Z_]\\w*|%)?";
  const word = L.vars && k === "ps" ? "\\$?[A-Za-z_][\\w-]*" : k === "rb" ? "[A-Za-z_]\\w*[?!]?" : "[A-Za-z_$][\\w$]*";
  const g = [];
  if (c.length) g.push("(?<c>" + c.join("|") + ")");
  if (x.length) g.push("(?<x>" + x.join("|") + ")");
  if (s.length) g.push("(?<s>" + s.join("|") + ")");
  g.push("(?<n>" + num + ")", "(?<w>" + word + ")");
  re = new RegExp(g.join("|"), "gm");
  hlRe.set(k, re);
  return re;
}
const hlSets = new Map();
function hlWords(k) {
  let w = hlSets.get(k);
  if (!w) {
    const L = HL_LANGS[k], f = (s) => HL_W(L.ci ? (s || "").toLowerCase() : s || "");
    hlSets.set(k, (w = { kw: f(L.kw), ty: f(L.ty), lit: f(L.lit) }));
  }
  return w;
}
const hlSpan = (cls, t) => { const e = document.createElement("span"); e.className = "hl-" + cls; e.textContent = t; return e; };
// fills el (a <code>) with text highlighted as lang (a name or alias); false (el untouched) when it can't
const HL_MAX = 60000, HL_NEXT = /\s*(.)/y; // HL_NEXT: the next character after a word (a "(" makes it a function call)
export function highlightInto(el, text, lang) {
  const k = hlLang(lang);
  if (!k || text.length > HL_MAX) return false;
  const L = HL_LANGS[k];
  if (L.diff) {
    text.split("\n").forEach((ln, i) => {
      if (i) el.append("\n");
      const c = /^(\+\+\+|---)/.test(ln) ? "k" : ln[0] === "+" ? "add" : ln[0] === "-" ? "del" : ln.startsWith("@@") ? "x" : null;
      el.append(c ? hlSpan(c, ln) : ln);
    });
    return true;
  }
  if (L.markup) { hlMarkup(el, text); return true; }
  const re = hlRegex(k), W = hlWords(k);
  let i = 0, buf = "";
  const put = (n) => { if (buf) { el.append(buf); buf = ""; } el.append(n); };
  for (const m of text.matchAll(re)) {
    if (m.index > i) buf += text.slice(i, m.index);
    const t = m[0], gr = m.groups;
    i = m.index + t.length;
    if (gr.c) put(hlSpan("c", t));
    else if (gr.x) put(hlSpan(L.css && /^[\w-]/.test(t) || L.keys ? "a" : "x", t));
    else if (gr.s) put(hlSpan(L.keys && /^\s*:/.test(text.slice(i, i + 40)) ? "a" : "s", t));
    else if (gr.n) put(hlSpan("n", t));
    else {
      HL_NEXT.lastIndex = i;
      const w = L.ci ? t.toLowerCase() : t, nx = HL_NEXT.exec(text);
      const c = W.kw.has(w) ? "k" : W.lit.has(w) ? "l" : W.ty.has(w) ? "t" : L.rust && text[i] === "!" ? "x"
        : nx && nx[1] === "(" ? "f" : /^[A-Z][a-z0-9]/.test(t) && !L.ci ? "t" : null;
      if (c) put(hlSpan(c, t)); else buf += t;
    }
  }
  buf += text.slice(i);
  if (buf) el.append(buf);
  return true;
}
// html / xml: comments, tags, attribute names, attribute values (the text between tags stays plain)
function hlMarkup(el, text) {
  const re = /(<!--[\s\S]*?(?:-->|$))|(<\/?[A-Za-z][\w:.-]*|\/?>|<!\w+|<\?\w*|\?>)|(?<![\w:.-])([A-Za-z_:][\w:.-]*)(?==)|("[^"]*"?|'[^']*'?)/g;
  let i = 0, inTag = false;
  for (const m of text.matchAll(re)) {
    if (!inTag && !m[1] && !(m[2] && m[2][0] === "<")) continue; // attributes, quotes and ">" only count inside a tag
    if (m.index > i) el.append(text.slice(i, m.index));
    i = m.index + m[0].length;
    if (m[1]) el.append(hlSpan("c", m[0]));
    else if (m[2]) { inTag = m[0][0] === "<"; el.append(hlSpan("k", m[0])); }
    else el.append(hlSpan(m[3] ? "a" : "s", m[0]));
  }
  if (i < text.length) el.append(text.slice(i));
}
// no language after the ```: a rough guess, or null (stays plain)
function hlGuess(t) {
  if (t.length < 12) return null;
  if (/^\s*[{[][\s\S]*[}\]]\s*$/.test(t) && /"[^"\n]*"\s*:/.test(t)) return "json"; // (both quick on any text)
  t = t.slice(0, 4000); // enough to tell, and keeps every test below quick on huge or hostile text
  if (/^\s*<(?:!doctype|\w+\b[^>]*>)/i.test(t)) return "html";
  if (/^(?:diff --git|@@ |--- a\/)/m.test(t)) return "diff";
  if (/\bfn\s+\w+\s*[(<]|\blet\s+mut\b|\bimpl\b.*\{|println!|use\s+std::/.test(t)) return "rust";
  if (/^[ \t]*(?:def|class)\s+\w+.*:\s*$|^[ \t]*(?:from\s+\S+\s+)?import\s+\w+(?:\s+as\s+\w+)?\s*$|\bprint\(|\belif\b/m.test(t) && !/[;{]\s*$/m.test(t)) return "py";
  if (/^[ \t]*#include\s*[<"]/m.test(t)) return /\bstd::|\bclass\b|\bcout\b/.test(t) ? "cpp" : "c";
  if (/\bpackage\s+main\b|\bfunc\s+\w+\(|:=/.test(t) && /\bfunc\b/.test(t)) return "go";
  if (/\bpublic\s+(?:static\s+)?(?:class|void)\b|System\.out\./.test(t)) return "java";
  if (/\b(?:select|insert\s+into|create\s+(?:table|or\s+replace|policy|function))\b/i.test(t) && /;\s*$/m.test(t)) return "sql";
  if (/\b(?:const|let|var)\s+\w+\s*=|\bfunction\s*\w*\s*\(|=>|console\.log|\bdocument\.|\bawait\b/.test(t)) return /:\s*(?:string|number|boolean)\b|\binterface\s+\w+/.test(t) ? "ts" : "js";
  if (/^[ \t]*(?:\$\s|sudo\s|npm\s|git\s|cd\s|echo\s|export\s+\w+=)/m.test(t)) return "sh";
  return null;
}
// one ``` block: the part between the fences. "```rust\n…" names the language; the language and a Copy button sit
// in the block's top right corner (shown on hover; always on touch screens)
function codeBlock(src) {
  const m = src.match(/^([\w+#.-]{0,20})[ \t]*\r?\n/);
  const lang = m ? m[1] : "", body = (m ? src.slice(m[0].length) : src).replace(/\r?\n$/, "");
  const code = document.createElement("code"), pre = document.createElement("pre"), wrap = document.createElement("div");
  const k = hlLang(lang) || (lang ? null : hlGuess(body));
  if (k && highlightInto(code, body, k)) code.dataset.lang = k;
  else code.textContent = body;
  pre.append(code);
  wrap.className = "codeblock";
  const bar = document.createElement("div"), btn = document.createElement("button");
  bar.className = "codeblock-bar";
  if (lang || k) { const l = document.createElement("span"); l.className = "cb-lang"; l.textContent = (lang || k).toLowerCase(); bar.append(l); }
  btn.type = "button"; btn.className = "cb-copy"; btn.textContent = "Copy"; btn.title = "Copy the code";
  let t = 0;
  btn.onclick = async (e) => {
    e.stopPropagation();
    try { await navigator.clipboard.writeText(body); btn.textContent = "Copied"; }
    catch { btn.textContent = "Couldn't copy"; }
    clearTimeout(t); t = setTimeout(() => { btn.textContent = "Copy"; }, 1500);
  };
  btn.ondblclick = (e) => e.stopPropagation();
  bar.append(btn);
  wrap.append(bar, pre);
  return wrap;
}
// o: {gt, md: false (as typed: only links and @mentions), box, me, s: the server it was written in, for its #channels} (chat
// box settings: msgFmt)
export function fillText(el, text, o = {}) {
  if (o.md === false) fillPlain(el, text); else fillParts(el, text, o);
  if (o.s && text.includes("#")) chanLinks(el, o.s);
}
function fillParts(el, text, o) {
  const parts = text.split(/```/);
  parts.forEach((part, idx) => {
    if (idx % 2 === 1 && idx < parts.length - 1) el.append(/^(math|tex)\n/.test(part) ? texNode(part.replace(/^\w+\n/, ""), true) : codeBlock(part)); // ```math: a formula; else highlighted, with a Copy button
    else {
      fillLines(el, idx % 2 === 1 ? "```" + part : part, o);
    }
  });
}
