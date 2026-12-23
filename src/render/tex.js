// ---------- maths in messages ----------
// "$x^2$" inside a line, "$$…$$" or a ```math block on its own: a small TeX reader that builds MathML, which every
// current browser draws itself (no library, nothing loaded). It only ever makes the elements below and text, so a
// message can't bring markup along. What it doesn't know shows as typed, in the "unknown" look; a broken formula shows
// as far as it could be read. Limits: TEX_MAX characters, TEX_DEEP levels, TEX_NODES elements.
const TEX_MAX = 1500;
const TEX_DEEP = 40, TEX_NODES = 2500;
const NS_MATH = "http://www.w3.org/1998/Math/MathML";
const words = (t) => Object.fromEntries(t.trim().split(/\s+/).map((x) => { const i = x.indexOf(":"); return [x.slice(0, i), x.slice(i + 1)]; }));
const TEX_ID = words(`alpha:α beta:β gamma:γ delta:δ epsilon:ϵ varepsilon:ε zeta:ζ eta:η theta:θ vartheta:ϑ iota:ι kappa:κ lambda:λ mu:μ nu:ν xi:ξ
  omicron:ο pi:π varpi:ϖ rho:ρ varrho:ϱ sigma:σ varsigma:ς tau:τ upsilon:υ phi:ϕ varphi:φ chi:χ psi:ψ omega:ω Gamma:Γ Delta:Δ Theta:Θ Lambda:Λ Xi:Ξ
  Pi:Π Sigma:Σ Upsilon:Υ Phi:Φ Psi:Ψ Omega:Ω infty:∞ partial:∂ nabla:∇ hbar:ℏ ell:ℓ Re:ℜ Im:ℑ aleph:ℵ emptyset:∅ varnothing:∅ imath:ı jmath:ȷ
  angle:∠ degree:° triangle:△ square:□ checkmark:✓ top:⊤ bot:⊥ wp:℘ dagger:† ddagger:‡ euro:€ pounds:£`);
const TEX_OP = words(`times:× div:÷ cdot:⋅ pm:± mp:∓ ast:∗ star:⋆ circ:∘ bullet:∙ oplus:⊕ ominus:⊖ otimes:⊗ odot:⊙ wedge:∧ land:∧ vee:∨ lor:∨ cap:∩
  cup:∪ setminus:∖ leq:≤ le:≤ geq:≥ ge:≥ neq:≠ ne:≠ approx:≈ equiv:≡ sim:∼ simeq:≃ cong:≅ propto:∝ ll:≪ gg:≫ in:∈ notin:∉ ni:∋ subset:⊂ supset:⊃
  subseteq:⊆ supseteq:⊇ forall:∀ exists:∃ nexists:∄ neg:¬ lnot:¬ to:→ rightarrow:→ leftarrow:← gets:← leftrightarrow:↔ Rightarrow:⇒ Leftarrow:⇐
  Leftrightarrow:⇔ iff:⟺ implies:⟹ impliedby:⟸ mapsto:↦ longrightarrow:⟶ longleftarrow:⟵ uparrow:↑ downarrow:↓ rightleftharpoons:⇌ hookrightarrow:↪
  ldots:… dots:… cdots:⋯ vdots:⋮ ddots:⋱ colon:: mid:∣ nmid:∤ parallel:∥ perp:⟂ models:⊨ vdash:⊢ therefore:∴ because:∵ prime:′ langle:⟨ rangle:⟩
  lfloor:⌊ rfloor:⌋ lceil:⌈ rceil:⌉ lbrace:{ rbrace:} lvert:| rvert:| vert:| lVert:‖ rVert:‖ Vert:‖ backslash:∖ prec:≺ succ:≻ doteq:≐ triangleq:≜ asymp:≍`);
const TEX_BIG = words("sum:∑ prod:∏ coprod:∐ bigcup:⋃ bigcap:⋂ bigoplus:⨁ bigotimes:⨂ bigvee:⋁ bigwedge:⋀ int:∫ iint:∬ iiint:∭ oint:∮");
const TEX_FN = new Set("sin cos tan cot sec csc sinh cosh tanh coth arcsin arccos arctan log ln lg exp det dim ker deg gcd arg hom Pr".split(" "));
const TEX_LIM = new Set("lim max min sup inf limsup liminf argmax argmin".split(" "));
const TEX_SPACE = { ",": "0.167em", ":": "0.222em", ";": "0.278em", "!": "-0.167em", " ": "0.25em", quad: "1em", qquad: "2em", enspace: "0.5em", thinspace: "0.167em" };
const TEX_ACC = { hat: "^", widehat: "^", bar: "¯", overline: "¯", vec: "→", overrightarrow: "→", dot: "˙", ddot: "¨", tilde: "~", widetilde: "~", check: "ˇ", breve: "˘", overbrace: "⏞" };
const TEX_UNDER = { underline: "_", underbrace: "⏟" };
const TEX_ENV = { matrix: ["", ""], pmatrix: ["(", ")"], bmatrix: ["[", "]"], Bmatrix: ["{", "}"], vmatrix: ["|", "|"], Vmatrix: ["‖", "‖"], cases: ["{", ""], array: ["", ""], smallmatrix: ["", ""],
  aligned: ["", ""], align: ["", ""], "align*": ["", ""], split: ["", ""], gathered: ["", ""], gather: ["", ""], "gather*": ["", ""], equation: ["", ""], "equation*": ["", ""] };
// letters of another alphabet: [capitals, small letters, digits] start in Unicode's mathematical block, and its holes
const TEX_ALPHA = {
  mathbb: [0x1d538, 0x1d552, 0x1d7d8, { C: "ℂ", H: "ℍ", N: "ℕ", P: "ℙ", Q: "ℚ", R: "ℝ", Z: "ℤ" }],
  mathcal: [0x1d49c, 0x1d4b6, 0, { B: "ℬ", E: "ℰ", F: "ℱ", H: "ℋ", I: "ℐ", L: "ℒ", M: "ℳ", R: "ℛ", e: "ℯ", g: "ℊ", o: "ℴ" }],
  mathfrak: [0x1d504, 0x1d51e, 0, { C: "ℭ", H: "ℌ", I: "ℑ", R: "ℜ", Z: "ℨ" }],
  mathbf: [0x1d400, 0x1d41a, 0x1d7ce, {}], mathsf: [0x1d5a0, 0x1d5ba, 0x1d7e2, {}], mathtt: [0x1d670, 0x1d68a, 0x1d7f6, {}],
};
for (const t of [TEX_ID, TEX_OP, TEX_BIG, TEX_SPACE, TEX_ACC, TEX_UNDER, TEX_ENV, TEX_ALPHA]) Object.setPrototypeOf(t, null); // ("\constructor" is no sign that Hive knows)
TEX_ALPHA.mathscr = TEX_ALPHA.mathcal; TEX_ALPHA.boldsymbol = TEX_ALPHA.bm = TEX_ALPHA.mathbf;
const texAlpha = (t, a) => [...t].map((c) => {
  if (a[3][c]) return a[3][c];
  const base = c >= "A" && c <= "Z" ? a[0] + c.charCodeAt(0) - 65 : c >= "a" && c <= "z" ? a[1] + c.charCodeAt(0) - 97 : c >= "0" && c <= "9" && a[2] ? a[2] + c.charCodeAt(0) - 48 : 0;
  return base ? String.fromCodePoint(base) : c;
}).join("");

// tex → a <math> element (display: on its own line, limits above and below)
function texMath(src, display = false) {
  const tex = src.slice(0, TEX_MAX);
  const toks = tex.match(/\\operatorname\*|\\[a-zA-Z]+|\\[\s\S]|\s+|[\s\S]/gu) || [];
  let i = 0, made = 0, deep = 0, end = ""; // end: what the last list() stopped at ("": something it doesn't take, or the end)
  const el = (tag, attrs, ...kids) => {
    if (++made > TEX_NODES) throw new RangeError("too big");
    const n = document.createElementNS(NS_MATH, tag);
    for (const k in attrs || {}) if (attrs[k] != null) n.setAttribute(k, attrs[k]);
    for (const x of kids) if (x != null) n.append(x);
    return n;
  };
  const row = (list) => (list.length === 1 ? list[0] : el("mrow", null, ...list));
  const fence = (c, o = {}) => el("mo", { fence: "true", form: o.form, stretchy: o.size || o.stretch ? "true" : "false", minsize: o.size, maxsize: o.size, symmetric: "true" }, c);
  const space = () => { while (i < toks.length && /^\s/.test(toks[i])) i++; };
  const peek = () => { space(); return toks[i]; };
  const opt = () => { // [..] after a command
    if (peek() !== "[") return null;
    i++;
    return row(list((t) => t === "]"));
  };
  const raw = () => { // {…} as plain text
    if (peek() !== "{") { const t = toks[i++] || ""; return t; }
    let d = 0, out = "";
    for (; i < toks.length; i++) {
      const t = toks[i];
      if (t === "{") { if (d++) out += t; } else if (t === "}") { if (!--d) { i++; break; } out += t; } else out += /^\\[{}$%&#_ ]$/.test(t) ? t[1] : t;
    }
    return out;
  };
  const arg = () => { // one argument: {…} or the next thing
    const t = peek();
    if (t === undefined || t === "}") return el("mrow");
    if (t === "{") { i++; return row(list((x) => x === "}")); }
    if (/^\d$/.test(t)) { i++; return el("mn", null, t); } // \frac12 is a half, x^12 is x¹2
    return (atom() || {}).el || el("mrow");
  };
  const delim = () => { const t = peek() || ""; i++; if (t === ".") return ""; if (t[0] === "\\") { const n = t.slice(1); return TEX_OP[n] || (n === "|" ? "‖" : n); } return t; };
  function env(name) {
    const e = TEX_ENV[name], rows = [[]], al = /^(align|split)/.test(name), gather = /^(gather|equation)/.test(name);
    let cols = "";
    if (name === "array") cols = raw().replace(/[^lcr]/g, "");
    for (;;) {
      const cell = list((t) => t === "&" || t === "\\\\" || t === "\\end");
      rows[rows.length - 1].push(cell);
      const t = end;
      if (t === "&") continue;
      if (t === "\\\\") { opt(); rows.push([]); continue; }
      if (t === "\\end") raw();
      break;
    }
    if (rows.length > 1 && rows[rows.length - 1].every((c) => !c.length)) rows.pop();
    const side = (j) => (al ? (j % 2 ? "left" : "right") : name === "cases" ? "left" : cols ? { l: "left", c: "center", r: "right" }[cols[j]] || "center" : "center");
    const t = el("mtable", { displaystyle: al || gather ? "true" : null, class: "tex-table" + (al ? " al" : "") }, ...rows.map((r) => el("mtr", null, ...r.map((c, j) => el("mtd", { style: "text-align:" + side(j) }, ...c)))));
    if (!e[0] && !e[1]) return t;
    return el("mrow", null, fence(e[0], { stretch: true, form: "prefix" }), t, e[1] ? fence(e[1], { stretch: true, form: "postfix" }) : null);
  }
  // the next thing, without its ^ and _ → {el, lim: its scripts go above and below}, or null (nothing drawn)
  function atom() {
    const t = toks[i++];
    if (t === "{") return { el: row(list((x) => x === "}")) };
    if (/^\d$/.test(t) || (t === "." && /^\d$/.test(toks[i] || ""))) {
      let n = t;
      while (i < toks.length && (/^\d$/.test(toks[i]) || (/^[.,]$/.test(toks[i]) && /^\d$/.test(toks[i + 1] || "")))) n += toks[i++];
      return { el: el("mn", null, n) };
    }
    if (/^\p{L}$/u.test(t)) return { el: el("mi", null, t) };
    if (t === "~") return { el: el("mspace", { width: "0.25em" }) };
    if (t[0] !== "\\") {
      if ("()[]|".includes(t)) return { el: fence(t) };
      return { el: el("mo", null, { "-": "−", "*": "∗", "'": "′" }[t] || t) };
    }
    const n = t.slice(1);
    if (n in TEX_ID) return { el: el("mi", { mathvariant: /^[A-Z]/.test(n) ? "normal" : null }, TEX_ID[n]) };
    if (n in TEX_BIG) return { el: el("mo", { largeop: "true", movablelimits: "false" }, TEX_BIG[n]), lim: display && !/int$/.test(n) };
    if (n in TEX_OP) return { el: el("mo", { stretchy: "false" }, TEX_OP[n]) };
    if (n in TEX_SPACE) return { el: el("mspace", { width: TEX_SPACE[n] }) };
    if (TEX_FN.has(n)) return { el: el("mi", null, n), fn: true };
    if (TEX_LIM.has(n)) return { el: el("mi", { mathvariant: "normal" }, { limsup: "lim sup", liminf: "lim inf", argmax: "arg max", argmin: "arg min" }[n] || n), lim: display, fn: true };
    if (/^[dtc]?frac$/.test(n)) { const a = arg(), b = arg(), f = el("mfrac", null, a, b); return { el: n === "dfrac" || n === "cfrac" ? el("mstyle", { displaystyle: "true" }, f) : n === "tfrac" ? el("mstyle", { displaystyle: "false" }, f) : f }; }
    if (/^[dt]?binom$/.test(n)) { const a = arg(), b = arg(); return { el: el("mrow", null, fence("(", { stretch: true }), el("mfrac", { linethickness: "0" }, a, b), fence(")", { stretch: true })) }; }
    if (n === "sqrt") { const r = opt(), a = arg(); return { el: r ? el("mroot", null, a, r) : el("msqrt", null, a) }; }
    if (n in TEX_ACC) { const a = arg(), wide = /^(over|wide)/.test(n); return { el: el("mover", { accent: "true" }, a, el("mo", { stretchy: String(wide) }, TEX_ACC[n])), lim: n === "overbrace" }; }
    if (n in TEX_UNDER) { const a = arg(); return { el: el("munder", { accentunder: "true" }, a, el("mo", { stretchy: "true" }, TEX_UNDER[n])), lim: n === "underbrace" }; }
    if (n === "overset" || n === "stackrel") { const a = arg(), b = arg(); return { el: el("mover", null, b, a) }; }
    if (n === "underset") { const a = arg(), b = arg(); return { el: el("munder", null, b, a) }; }
    if (n === "xrightarrow" || n === "xleftarrow") { const b = opt(), a = arg(), o = el("mo", { stretchy: "true", minsize: "2em" }, n === "xrightarrow" ? "→" : "←"); return { el: b ? el("munderover", null, o, b, a) : el("mover", null, o, a) }; }
    if (n in TEX_ALPHA) { const s = raw(); return { el: /^[A-Za-z0-9]*$/.test(s) ? el("mi", { mathvariant: "normal" }, texAlpha(s, TEX_ALPHA[n])) : el("mrow", { style: "font-weight:bold" }, texSub(s)) }; }
    if (/^(text|textrm|textbf|textit|mathrm|mathit|mbox|operatorname\*?)$/.test(n)) {
      const s = raw(), op = n.startsWith("operatorname");
      if (n === "mathrm" || op) return { el: el("mi", { mathvariant: "normal" }, s), fn: op, lim: display && n.endsWith("*") };
      return { el: el("mtext", { style: n === "textbf" ? "font-weight:bold" : n === "textit" || n === "mathit" ? "font-style:italic" : null }, s.replace(/^ | $/g, "\u00a0")) };
    }
    if (n === "left") {
      const a = delim(), kids = [];
      for (;;) {
        kids.push(...list((x) => x === "\\right" || x === "\\middle"));
        if (end !== "\\middle") break;
        kids.push(fence(delim(), { stretch: true, form: "infix" }));
      }
      const b = end === "\\right" ? delim() : "";
      return { el: el("mrow", null, a ? fence(a, { stretch: true, form: "prefix" }) : null, ...kids, b ? fence(b, { stretch: true, form: "postfix" }) : null) };
    }
    const big = /^([bB]ig{1,2})[lrm]?$/.exec(n);
    if (big) return { el: fence(delim(), { size: { big: "1.2em", Big: "1.8em", bigg: "2.4em", Bigg: "3em" }[big[1]] }) };
    if (n === "begin") { const e = raw(); if (Object.prototype.hasOwnProperty.call(TEX_ENV, e)) return { el: env(e) }; return { el: el("mtext", { class: "tex-bad" }, "\\begin{" + e + "}") }; }
    if (n === "not") { const x = peek(); if (x === undefined || x === "}" || x === "&") return null; const a = atom(); const o = a && a.el; if (o && o.textContent.length === 1) { o.textContent += "\u0338"; return a; } return a; }
    if (n === "pmod" || n === "bmod") return { el: n === "bmod" ? el("mo", { lspace: "0.25em", rspace: "0.25em" }, "mod") : el("mrow", null, el("mspace", { width: "0.4em" }), fence("("), el("mi", { mathvariant: "normal" }, "mod"), el("mspace", { width: "0.3em" }), arg(), fence(")")) };
    if (n === "boxed") return { el: el("mrow", { class: "tex-box" }, arg()) };
    if (n === "|") return { el: fence("‖") };
    if (/^(displaystyle|textstyle|limits|nolimits|nonumber|notag|hline)$/.test(n)) return null;
    if (/^[{}$%&#_]$/.test(n)) return { el: el("mo", { stretchy: "false" }, n) };
    if (n === "\\") return { el: el("mspace", { linebreak: "newline" }) };
    return { el: el("mtext", { class: "tex-bad" }, t) };
  }
  const texSub = (s) => el("mtext", null, s);
  // things up to stop(token), which is taken too
  function list(stop) {
    if (++deep > TEX_DEEP) throw new RangeError("too deep");
    const out = [];
    let got = "";
    for (;;) {
      const t = peek();
      if (t === undefined) break;
      if (stop && stop(t)) { i++; got = t; break; }
      if (t === "}" || t === "&" || t === "\\end" || t === "\\right") { if (deep === 1 || !stop) { i++; if (t !== "&" && t !== "}") { if (t === "\\end") raw(); else delim(); } continue; } if (t === "&") { i++; continue; } break; }
      let base = null, lo = null, hi = null;
      if (t !== "^" && t !== "_") { base = atom(); if (!base) continue; }
      for (let n; (n = peek()) === "^" || n === "_" || n === "'";) {
        i++;
        if (n === "'") { let p = "′"; while (toks[i] === "'") { p += "′"; i++; } const m = el("mo", null, p); hi = hi ? el("mrow", null, hi, m) : m; } else if (n === "^") { const a = arg(); hi = hi ? el("mrow", null, hi, a) : a; } else lo = lo ? el("mrow", null, lo, arg()) : arg();
      }
      const b = base || { el: el("mrow") }, u = b.lim;
      out.push(lo && hi ? el(u ? "munderover" : "msubsup", null, b.el, lo, hi) : lo ? el(u ? "munder" : "msub", null, b.el, lo) : hi ? el(u ? "mover" : "msup", null, b.el, hi) : b.el);
      if (b.fn && !["(", "[", "\\left", "{", undefined].includes(peek())) out.push(el("mspace", { width: "0.167em" }));
    }
    deep--;
    end = got;
    return out;
  }
  const m = document.createElementNS(NS_MATH, "math");
  m.setAttribute("display", display ? "block" : "inline");
  try { m.append(el("mrow", null, ...list(null))); }
  catch (e) { if (!(e instanceof RangeError)) console.error(e); m.append(document.createElementNS(NS_MATH, "mtext")); m.lastChild.textContent = src; m.lastChild.setAttribute("class", "tex-bad"); }
  return m;
}
// "$…$" that is meant as maths: something only maths has, or a lone letter; "$5 and $6" or "$HOME/$USER" isn't
const TEX_LIKE = /[\\^_={}<>+]|^\s*[A-Za-z]\s*$|^\d*[a-z]$|\d\s*[*/]\s*[\da-z(]|[a-z]\s*[-*/]\s*[\da-z(]|\([a-z](,\s*[a-z])*\)/;
export function texInline(tok) {
  const block = tok.startsWith("$$"), src = tok.slice(block ? 2 : 1, block ? -2 : -1);
  if (!src.trim() || (!block && !TEX_LIKE.test(src))) return null;
  return texNode(src, block);
}
export function texNode(src, display) {
  const n = document.createElement(display ? "div" : "span");
  n.className = display ? "tex tex-block" : "tex";
  n.title = src.trim();
  n.append(texMath(src, display));
  return n;
}
