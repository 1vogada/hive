import { $ } from "../core/constants.js";
import { isTouch, toast } from "../core/helpers.js";
import { mkEl } from "../kit/el.js";
import { openMenu } from "../kit/menu.js";
import { fmField, fmLabel, fmPick, fmPreview } from "../kit/form.js";
import { lsKeys, lsTabs } from "../kit/list.js";
import { dialogBox } from "../kit/dialog.js";
import { myMaxLen } from "../server/row-gate.js";
import { insertAtCaret } from "../composer/mentions.js";
import { cur } from "../render/render.js";
import { texInline, texNode } from "../render/tex.js";
import { tableAt, tblCells } from "../render/tables.js";
import { curThread, T } from "../threads/rules.js";
import { cbAnchor } from "../composer/drawer.js";
import { CMP } from "../chat/extras.js";
import { cmpButton } from "../composer/extra-buttons.js";

// ---------- writing a table or a formula ----------
// The Σ button in the message box: a grid to type a table in, or a formula with the usual parts to click and a live
// preview. Both only put text in the box (render/tables.js and render/tex.js draw it); "/table 3x4" and "/maths" open them.
// With the caret in a table or a formula, or right behind it, the same menu opens that one again.
// (also a time: times.js) where the caret is: on a line of its own (block) or as a word, and typing goes on behind it
export function putIn(k, text, block = false) {
  const ta = $(CMP[k].ta), before = ta.value.slice(0, ta.selectionStart ?? ta.value.length);
  insertAtCaret((!before || (block ? /\n$/ : /\s$/).test(before) ? "" : block ? "\n" : " ") + text, ta);
  if (!isTouch) ta.focus();
}
// in place of what stands there (old: {from, to})
function putOver(k, text, old) {
  const ta = $(CMP[k].ta);
  ta.setSelectionRange(old.from, old.to);
  insertAtCaret(text, ta);
  if (!isTouch) ta.focus();
}

// ---- a table
const TB_COLS = 20, TB_ROWS = 60; // (a message can have 200 rows)
const TB_CELL = /(?:"((?:[^"]|"")*)"|([^\t\n]*))(\t|\n|$)/y; // a cell of a spreadsheet: in quotes when it has a line break or quotes in it
const TB_SIDES = [["", "Auto", null, "Numbers on the right, words on the left"], ["l", "", "align-left", "Left"], ["c", "", "align-center", "Middle"], ["r", "", "align-right", "Right"]];
const tbLine = (t) => t.replace(/\s*\n\s*/g, " ").trim();
const tbNumbers = (rows, c) => { const v = rows.slice(1).map((r) => (r[c] || "").trim()).filter(Boolean); return v.length > 0 && v.every((x) => /^[-+€$£]?\s?[\d.,]+\s?[%€]?$/.test(x)); };
// text → {rows, al}: a table as it stands in a message, else a piece of a spreadsheet. rows[0] are the headings; al: how
// each column lines up ("l", "c", "r", or "": numbers on the right, the rest on the left)
function tableFrom(text) {
  const lines = text.split("\n"), md = lines[0].includes("|") && tableAt(lines, 0);
  if (md) {
    const [head, line, ...more] = lines.slice(0, md.n).map(tblCells), rows = [head, ...more.map((r) => head.map((_, c) => r[c] || ""))];
    return { rows, al: line.map((x, c) => (/^:-+:$/.test(x) ? "c" : /-:$/.test(x) ? (tbNumbers(rows, c) ? "" : "r") : x[0] === ":" || tbNumbers(rows, c) ? "l" : "")) };
  }
  const rows = [[]];
  for (TB_CELL.lastIndex = 0; ;) {
    const m = TB_CELL.exec(text);
    rows[rows.length - 1].push(tbLine(m[1] === undefined ? m[2] : m[1].replace(/""/g, '"')));
    if (!m[3]) return { rows, al: [] };
    if (m[3] === "\n") rows.push([]);
  }
}
function tableText({ rows, al }) {
  const line = (r) => "| " + r.map((x) => tbLine(x).replace(/\|/g, "\\|") || " ").join(" | ") + " |";
  let last = rows.length - 1;
  while (last > 1 && !rows[last].some((x) => x.trim())) last--; // (empty rows at the end stay out)
  return [line(rows[0]), "| " + al.map((a, c) => ({ l: ":--", c: ":-:", r: "--:" })[a] || (tbNumbers(rows, c) ? "--:" : "---")).join(" | ") + " |", ...rows.slice(1, last + 1).map(line)].join("\n");
}
// the table in message box k that the caret is in or right behind: {from, to, text}, or null
function tableIn(k) {
  const ta = $(CMP[k].ta), lines = ta.value.split("\n"), at = ta.selectionStart ?? ta.value.length;
  for (let i = 0, from = 0; i < lines.length;) {
    const md = lines[i].includes("|") && tableAt(lines, i), n = md ? md.n : 1, text = lines.slice(i, i + n).join("\n"), to = from + text.length;
    if (md && at >= from && at <= to + 1) return { from, to, text };
    i += n; from = to + 1;
  }
  return null;
}
// old: change that one (tableIn); else a new one, arg "3x4": columns x rows
export function tableDialog(k, arg = "", old = null) {
  const size = /^\s*(\d{1,2})\s*[x×*]\s*(\d{1,2})\s*$/i.exec(arg), some = (x, max) => Math.min(max, Math.max(1, Number(x)));
  const t = old ? tableFrom(old.text) : { rows: Array.from({ length: 1 + (size ? some(size[2], 20) : 3) }, () => []), al: Array(size ? some(size[1], 8) : 3).fill("") };
  const grid = mkEl("div", { class: "tb", role: "group", "aria-label": "Cells of the table" }), look = mkEl("div", { class: "tb-look" });
  const cell = (r, c) => grid.querySelector(`.tb-c[data-r="${r}"][data-c="${c}"]`), hand = (kind, i) => grid.querySelector(`.tb-h[data-${kind}="${i}"]`);
  const words = () => t.rows.some((r) => r.some((x) => x.trim())), nameOf = (c) => t.rows[0][c].trim() || `Column ${c + 1}`;
  // how much still fits in the message
  const s = k === "thread" ? T.s : cur(), room = myMaxLen(s, k === "thread" ? (curThread() || {}).chId : s && s.current) - $(CMP[k].ta).value.length + (old ? old.to - old.from : 0);
  let due = 0, long = false, w = null;
  // what follows from what is in the cells: how they line up, what a screen reader calls them, the preview
  const follow = () => {
    due = 0;
    const al = t.al.map((a, c) => a || (tbNumbers(t.rows, c) ? "r" : "l")), names = t.al.map((_, c) => nameOf(c));
    for (const i of grid.querySelectorAll(".tb-c")) { const r = +i.dataset.r, c = +i.dataset.c; i.dataset.al = al[c]; i.setAttribute("aria-label", r ? `${names[c]}, row ${r}` : `Heading ${c + 1}`); }
    const text = tableText(t), over = text.length - room;
    look.replaceChildren(fmPreview(words() ? tableAt(text.split("\n"), 0).el : mkEl("span", { class: "tx-none", text: "It shows here" })));
    if (w && (over > 0 || long)) w.say((long = over > 0) ? `${over.toLocaleString("en")} characters too long for one message` : "", "warn");
  };
  const soon = () => { due ||= requestAnimationFrame(follow); };
  const draw = (r0 = -1, c0 = 0) => {
    const n = t.al.length, full = t.rows.length > TB_ROWS;
    for (const r of t.rows) { while (r.length < n) r.push(""); r.length = n; }
    const handle = (kind, i, what) => mkEl("button", { type: "button", tabindex: "-1", class: "tb-h tb-" + kind, ["data-" + kind]: String(i), ico: "more", title: kind === "col" ? "Line up, insert, move, delete (↑ from its heading)" : "Insert, move, delete (← from its first cell)", "aria-label": `${what}: more`, "aria-haspopup": "menu", "aria-expanded": "false", onclick: (e) => menu(kind, i, e.currentTarget) });
    const add = (kind, off) => mkEl("button", { type: "button", class: "tb-add tb-" + kind, ico: "plus", disabled: !!off, title: off || `Add a ${kind === "col" ? "column" : "row"}`, "aria-label": `Add a ${kind === "col" ? "column" : "row"}`, onclick: () => insert(kind, kind === "col" ? t.al.length : t.rows.length) });
    grid.style.setProperty("--cols", String(n));
    grid.replaceChildren(mkEl("i", { class: "tb-0" }), ...t.al.map((_, c) => handle("col", c, `Column ${c + 1}`)), mkEl("i", { class: "tb-0 tb-end" }),
      ...t.rows.flatMap((row, r) => [r ? handle("row", r, `Row ${r}`) : mkEl("i", { class: "tb-0 tb-side" }), ...row.map((v, c) => {
        const i = mkEl("input", { type: "text", class: "tb-c" + (r ? "" : " tb-head"), maxlength: "200", autocomplete: "off", enterkeyhint: "next", placeholder: r ? null : "Heading", "data-r": String(r), "data-c": String(c) });
        i.value = v;
        return i;
      })]), add("col", n >= TB_COLS && `${TB_COLS} columns is the most`), add("row", full && `${TB_ROWS} rows is the most`));
    grid.lastChild.previousSibling.style.gridRow = `2 / span ${t.rows.length}`;
    follow();
    if (w && (old ? tableText(t) === first : !words())) w.clean(); // (rows and columns alone are nothing to lose)
    const f = cell(r0, c0);
    if (f) { f.focus(); f.scrollIntoView({ block: "nearest", inline: "nearest" }); }
  };
  const insert = (kind, i) => {
    if (kind === "col") { t.al.splice(i, 0, ""); for (const r of t.rows) r.splice(i, 0, ""); draw(0, i); } else { t.rows.splice(i, 0, []); draw(i, 0); }
  };
  const move = (kind, i, by) => {
    for (const l of kind === "col" ? [t.al, ...t.rows] : [t.rows]) l.splice(i + by, 0, l.splice(i, 1)[0]);
    draw(); hand(kind, i + by).focus();
  };
  const drop = (kind, i) => {
    const row = kind === "row", was = row ? t.rows.splice(i, 1)[0] : t.rows.map((r) => r.splice(i, 1)[0]), al = row ? "" : t.al.splice(i, 1)[0];
    draw(row ? Math.min(i, t.rows.length - 1) : 0, row ? 0 : Math.min(i, t.al.length - 1));
    if (was.some((x) => x.trim())) toast(row ? "Row taken out" : "Column taken out", { action: "Undo", run: () => {
      if (row) t.rows.splice(i, 0, was); else { t.al.splice(i, 0, al); t.rows.forEach((r, n) => r.splice(i, 0, was[n] || "")); }
      draw(row ? i : 0, row ? 0 : i);
    } });
  };
  const menu = (kind, i, b) => {
    const col = kind === "col", n = col ? t.al.length : t.rows.length, one = col ? "column" : "row", first = col ? 0 : 1, full = n >= (col ? TB_COLS : TB_ROWS + 1) && `${col ? TB_COLS : TB_ROWS} ${one}s is the most`;
    const mine = grid.querySelectorAll(`.tb-c[data-${kind[0]}="${i}"]`);
    for (const x of mine) x.classList.add("tb-on");
    openMenu(b, () => [
      col && { label: "Line up", seg: TB_SIDES, value: t.al[i], pick: (v) => { t.al[i] = v; follow(); } }, col && "-",
      { label: col ? "Insert a column before" : "Insert a row above", icon: "plus", off: full, run: () => insert(kind, i) },
      { label: col ? "Insert a column after" : "Insert a row below", icon: "plus", off: full, run: () => insert(kind, i + 1) },
      i > first && { label: col ? "Move left" : "Move up", icon: col ? "back" : "up", run: () => move(kind, i, -1) },
      i < n - 1 && { label: col ? "Move right" : "Move down", icon: col ? "next" : "down", run: () => move(kind, i, 1) },
      "-",
      { label: `Delete the ${one}`, icon: "trash", danger: true, off: n <= first + 1 && `A table has at least one ${one}`, run: () => drop(kind, i) },
    ].filter(Boolean), { kind: "table", label: `${col ? nameOf(i) : "Row " + i}: more`, align: "center", cls: "tb-menu", onclose: () => { for (const x of mine) x.classList.remove("tb-on"); } });
  };
  grid.oninput = (e) => { const i = e.target; if (!i.matches(".tb-c")) return; t.rows[+i.dataset.r][+i.dataset.c] = i.value; soon(); };
  grid.onpaste = (e) => { // a piece of a spreadsheet, or a table from a message: from this cell on, and the grid grows with it
    const i = e.target, x = ((e.clipboardData && e.clipboardData.getData("text/plain")) || "").replace(/\r\n?/g, "\n").replace(/\n$/, "");
    if (!i.matches(".tb-c") || !/[\t\n]/.test(x.trim())) return;
    e.preventDefault();
    const r0 = +i.dataset.r, c0 = +i.dataset.c, got = tableFrom(x), cols = Math.min(TB_COLS, c0 + Math.max(...got.rows.map((l) => l.length))), rows = Math.min(TB_ROWS + 1, r0 + got.rows.length);
    while (t.al.length < cols) t.al.push("");
    while (t.rows.length < rows) t.rows.push([]);
    const n = t.al.length, left = got.rows.some((l, r) => l.some((v, c) => v && (r0 + r >= t.rows.length || c0 + c >= n)));
    got.rows.forEach((l, r) => l.forEach((v, c) => { if (r0 + r < t.rows.length && c0 + c < n) t.rows[r0 + r][c0 + c] = v; }));
    if (!r0) got.al.forEach((a, c) => { if (c0 + c < n) t.al[c0 + c] = a; });
    draw(r0, c0);
    if (left) w.say(`Not all of it fits: a table has up to ${TB_COLS} columns and ${TB_ROWS} rows here`, "warn");
  };
  grid.onkeydown = (e) => {
    const i = e.target, go = (x) => { if (!x) return false; e.preventDefault(); x.focus(); if (x.select) x.select(); return true; };
    if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (i.matches(".tb-h")) {
      const col = "col" in i.dataset, n = +(col ? i.dataset.col : i.dataset.row), by = { ArrowLeft: col ? -1 : 0, ArrowRight: col ? 1 : 0, ArrowUp: col ? 0 : -1, ArrowDown: col ? 0 : 1 }[e.key];
      if (by) go(hand(col ? "col" : "row", n + by)); else if (e.key === (col ? "ArrowDown" : "ArrowRight")) go(col ? cell(0, n) : cell(n, 0));
      return;
    }
    if (!i.matches(".tb-c")) return;
    const r = +i.dataset.r, c = +i.dataset.c, last = r === t.rows.length - 1, edge = i.selectionStart === i.selectionEnd ? i.selectionStart : -1;
    if (e.key === "Enter") { e.preventDefault(); if (!go(cell(r + (e.shiftKey ? -1 : 1), c)) && last && !e.shiftKey && t.rows.length <= TB_ROWS) insert("row", r + 1); return; }
    if (e.shiftKey) return;
    if (e.key === "ArrowDown") go(cell(r + 1, c));
    else if (e.key === "ArrowUp") go(r ? cell(r - 1, c) : hand("col", c));
    else if (e.key === "ArrowLeft" && edge === 0) go(c ? cell(r, c - 1) : hand("row", r));
    else if (e.key === "ArrowRight" && edge === i.value.length) go(cell(r, c + 1));
    // (Tab in the last cell goes on in a new row, but only when there is something in this one: so it is no trap)
    else if (e.key === "Tab" && last && c === t.al.length - 1 && t.rows.length <= TB_ROWS && t.rows[r].some((x) => x.trim())) { e.preventDefault(); insert("row", r + 1); }
  };
  // the ⋯ of the row and the column someone is in stand out
  grid.onfocusin = (e) => { for (const x of grid.querySelectorAll(".tb-at")) x.classList.remove("tb-at"); const d = e.target.dataset; if (e.target.matches(".tb-c")) for (const x of [hand("col", d.c), hand("row", d.r)]) if (x) x.classList.add("tb-at"); };
  const first = tableText({ rows: t.rows.map((r) => t.al.map((_, c) => r[c] || "")), al: t.al });
  draw();
  w = dialogBox({ id: "dlgTable", title: old ? "Change the table" : "Add a table", sub: "Type, or paste from a spreadsheet.", icon: "table", size: "lg", guard: true,
    body: [grid, fmLabel({ label: "How it will look" }, look)], focus: () => (isTouch ? null : cell(0, 0)),
    acts: [{ label: "Cancel", close: true }, { label: old ? "Update the table" : "Add to message", primary: true, run: () => tableText(t) }] });
  follow();
  w.done.then((x) => { if (x) { if (old) putOver(k, x, old); else putIn(k, x + "\n", true); } });
}

// ---- a formula
// What there is to click: its name and its TeX. «…» is a place to fill in: what is marked in the box goes into the first one,
// the next one is marked and typing goes over it. A third text is what goes behind something that stands there (x → x²)
const TX_PARTS = {
  basics: ["Basics", [["Fraction", "\\frac{«a»}{«b»}"], ["Power", "«x»^{«2»}", "^{«2»}"], ["Index", "«x»_{«i»}", "_{«i»}"], ["Square root", "\\sqrt{«x»}"], ["Root", "\\sqrt[«n»]{«x»}"], ["Round brackets that grow", "\\left( «x» \\right)"], ["Square brackets that grow", "\\left[ «x» \\right]"], ["Absolute value", "\\left| «x» \\right|"], ["Words", "\\text{«words»}"],
    ["Plus or minus", "\\pm "], ["Times", "\\times "], ["Times, as a dot", "\\cdot "], ["Divided by", "\\div "], ["Not equal", "\\neq "], ["About", "\\approx "], ["At most", "\\leq "], ["At least", "\\geq "], ["Pi", "\\pi "], ["Infinity", "\\infty "], ["Degrees", "\\degree "], ["And so on", "\\dots "]]],
  whole: ["Examples", [["Quadratic formula", "x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}"], ["Pythagoras", "a^2 + b^2 = c^2"], ["Mass and energy", "E = mc^2"], ["Euler", "e^{i\\pi} + 1 = 0"], ["1 to n added up", "\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}"], ["Mean", "\\bar{x} = \\frac{1}{n} \\sum_{i=1}^{n} x_i"], ["Interest on interest", "K_n = K_0 \\left( 1 + \\frac{p}{100} \\right)^n"], ["Derivative", "f'(x) = \\lim_{h \\to 0} \\frac{f(x+h) - f(x)}{h}"], ["Bell curve", "f(x) = \\frac{1}{\\sigma\\sqrt{2\\pi}} e^{-\\frac{(x-\\mu)^2}{2\\sigma^2}}"], ["Turning by an angle", "\\begin{pmatrix} \\cos\\theta & -\\sin\\theta \\\\ \\sin\\theta & \\cos\\theta \\end{pmatrix}"], ["Water", "2\\,\\text{H}_2 + \\text{O}_2 \\to 2\\,\\text{H}_2\\text{O}"]]],
  greek: ["Greek", "alpha beta gamma delta varepsilon zeta eta theta iota kappa lambda mu nu xi pi rho sigma tau upsilon varphi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Phi Psi Omega".split(" ").map((x) => [(/^[A-Z]/.test(x) ? "Capital " : "") + x.replace("var", "").toLowerCase(), `\\${x} `])],
  signs: ["Signs", [["Identical", "\\equiv "], ["Similar", "\\sim "], ["In proportion to", "\\propto "], ["Much less", "\\ll "], ["Much more", "\\gg "], ["To", "\\to "], ["From", "\\leftarrow "], ["Both ways", "\\leftrightarrow "], ["Back and forth, in chemistry", "\\rightleftharpoons "], ["Becomes", "\\mapsto "], ["So", "\\Rightarrow "], ["If and only if", "\\Leftrightarrow "], ["Therefore", "\\therefore "],
    ["In", "\\in "], ["Not in", "\\notin "], ["Part of", "\\subset "], ["Part of or the same", "\\subseteq "], ["Union", "\\cup "], ["Intersection", "\\cap "], ["Without", "\\setminus "], ["Empty set", "\\emptyset "], ["For all", "\\forall "], ["There is", "\\exists "], ["Not", "\\neg "], ["And", "\\land "], ["Or", "\\lor "],
    ["Natural numbers", "\\mathbb{N}"], ["Whole numbers", "\\mathbb{Z}"], ["Fractions", "\\mathbb{Q}"], ["Real numbers", "\\mathbb{R}"], ["Complex numbers", "\\mathbb{C}"], ["At a right angle", "\\perp "], ["Angle", "\\angle "]]],
  calc: ["Calculus", [["Sum", "\\sum_{«i=1»}^{«n»} "], ["Product", "\\prod_{«i=1»}^{«n»} "], ["Integral from a to b", "\\int_{«a»}^{«b»} «f(x)»\\,dx"], ["Integral", "\\int «f(x)»\\,dx"], ["Closed integral", "\\oint «f»\\,ds"], ["Limit", "\\lim_{«x \\to 0»} "], ["Derivative", "\\frac{d«f»}{d«x»}"], ["Partial derivative", "\\frac{\\partial «f»}{\\partial «x»}"], ["Partial", "\\partial "], ["Gradient", "\\nabla "],
    ...["sin", "cos", "tan", "log", "ln", "exp", "max", "min"].map((x) => [{ sin: "Sine", cos: "Cosine", tan: "Tangent", log: "Logarithm", ln: "Natural logarithm", exp: "Exponential", max: "Largest", min: "Smallest" }[x], `\\${x} `])]],
  boxes: ["Matrices", [["Matrix", "\\begin{pmatrix} «a» & «b» \\\\ «c» & «d» \\end{pmatrix}"], ["Matrix in square brackets", "\\begin{bmatrix} «a» & «b» \\\\ «c» & «d» \\end{bmatrix}"], ["Determinant", "\\begin{vmatrix} «a» & «b» \\\\ «c» & «d» \\end{vmatrix}"], ["Column", "\\begin{pmatrix} «x» \\\\ «y» \\end{pmatrix}"], ["Cases", "\\begin{cases} «x» & x > 0 \\\\ «0» & \\text{else} \\end{cases}"], ["Lines that line up", "\\begin{aligned} «a» &= «b» \\\\ &= «c» \\end{aligned}"], ["n over k", "\\binom{«n»}{«k»}"], ["Dots to the right", "\\cdots "], ["Dots down", "\\vdots "], ["Dots across", "\\ddots "]]],
  marks: ["Accents", [["Hat", "\\hat{«x»}"], ["Bar", "\\bar{«x»}"], ["Vector", "\\vec{«v»}"], ["Dot", "\\dot{«x»}"], ["Two dots", "\\ddot{«x»}"], ["Tilde", "\\tilde{«x»}"], ["Line over it", "\\overline{«AB»}"], ["Line under it", "\\underline{«x»}"], ["Brace over it", "\\overbrace{«a + b»}^{«n»}"], ["Brace under it", "\\underbrace{«a + b»}_{«n»}"], ["Bold", "\\mathbf{«v»}"], ["Script", "\\mathcal{«L»}"], ["A box around it", "\\boxed{«x»}"], ["Something on top", "\\overset{«!»}{«=»}"]]],
};
const TX_MAX = 1500, TX_WORD = 280; // what a message reads as a formula: on its own line, and in a line of text
const TX_IN = /```(?:math|tex)\n([\s\S]*?)\n?```|\$\$([^$]{1,1500})\$\$|(?<![\w$\\])\$(?![\s$])([^$\n]{0,299}[^$\s\\])\$(?![\w$])/g;
// the formula in message box k that the caret is in or right behind: {from, to, tex, own}, or null
function mathsIn(k) {
  const ta = $(CMP[k].ta), at = ta.selectionStart ?? ta.value.length;
  for (const m of ta.value.matchAll(TX_IN)) {
    const from = m.index, to = from + m[0].length;
    if (at >= from && at <= to + 1 && (m[3] === undefined || texInline(m[0]))) return { from, to, tex: m[1] ?? m[2] ?? m[3], own: m[3] === undefined };
  }
  return null;
}
// tex as it goes in a message. A $ would end it, so then it is a block of its own; "$12$" is only maths with braces in it
function mathsText(tex, own) {
  const t = tex.replace(/\s*\n\s*/g, " ").trim();
  if (t.includes("$")) return "```math\n" + tex.trim() + "\n```";
  return own ? `$$${t}$$` : t.endsWith("\\") || !texInline(`$${t}$`) ? `\${${t}}$` : `$${t}$`;
}
export function mathsDialog(k, tex = "", old = null) {
  let how = old && !old.own ? "in" : "own", tab = "basics", told = 0;
  const show = mkEl("div", { class: "tx-show", role: "region", "aria-label": "How it will look", "aria-live": "polite" }), parts = mkEl("div", { class: "tx-parts", role: "group" });
  const alone = () => (box.value.includes("$") ? "A $ in it, so it goes on a line of its own" : box.value.trim().length > TX_WORD ? `Longer than ${TX_WORD} characters, so it goes on a line of its own` : "");
  const draw = () => {
    const x = box.value.trim(), must = how === "in" && alone();
    show.replaceChildren(x ? texNode(x, how === "own" || !!must) : mkEl("span", { class: "tx-none", text: "It shows here" }));
    clearTimeout(told);
    // (a little later: while someone types a name it isn't one yet)
    const bad = [...show.querySelectorAll(".tex-bad")].map((n) => n.textContent.trim());
    if (!bad.length) w.say(must || "", "warn"); else told = setTimeout(() => { if (w.el.isConnected) w.say(bad[0] === x ? "This is too much for one formula" : `Hive doesn't know ${bad[0]}: it shows as typed`, "warn"); }, 900);
  };
  const box = fmField({ label: "Formula", rows: 3, mono: true, max: TX_MAX, spellcheck: false, placeholder: "E = mc^2", value: (old ? old.tex : tex).trim(), input: () => draw() }), ta = box.input;
  const use = (part, whole) => {
    const a = ta.selectionStart, b = ta.selectionEnd, before = ta.value.slice(0, a), picked = whole ? "" : ta.value.slice(a, b), hang = part[2] && (picked || /[\p{L}\d)\]}]$/u.test(before));
    let text = hang ? (picked.length > 1 && !/^(\{.*\}|\(.*\)|\\\w+)$/.test(picked) ? `{${picked}}` : picked) : /\\[a-zA-Z]+$/.test(before) && /^[a-zA-Z«]/.test(part[1]) ? " " : "", n = 0, mark = null;
    (hang ? part[2] : part[1]).split(/[«»]/).forEach((x, i) => {
      const fill = i % 2 && !n && picked && !hang ? picked : x;
      if (i % 2 && fill === x && !mark) mark = [text.length, text.length + x.length];
      if (i % 2) n++;
      text += fill;
    });
    if (ta.value.length - (b - a) + text.length > TX_MAX) return box.err(`A formula can be ${TX_MAX.toLocaleString()} characters`);
    ta.setRangeText(text, a, b, "end");
    if (mark) ta.setSelectionRange(a + mark[0], a + mark[1]);
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    if (!isTouch) ta.focus(); // (the keyboard of a phone would cover the parts)
    return true;
  };
  const fill = () => {
    const [name, list] = TX_PARTS[tab], whole = tab === "whole";
    parts.setAttribute("aria-label", name);
    parts.classList.toggle("whole", whole);
    parts.replaceChildren(...list.map((p) => {
      const pic = texNode(p[1].replace(/[«»]/g, ""), whole);
      pic.removeAttribute("title");
      return mkEl("button", { type: "button", class: "tx-part", title: whole ? null : `${p[0]}: ${p[1].replace(/[«»]/g, "").trim()}`, "aria-label": p[0], onmousedown: (e) => e.preventDefault(), onclick: () => use(p, whole) }, pic, whole && mkEl("span", { class: "tx-name", text: p[0] }));
    }));
    parts.scrollTop = 0;
    again();
  };
  const tabs = lsTabs({ tabs: Object.entries(TX_PARTS).map(([id, [label]]) => ({ id, label })), on: tab, label: "Parts of a formula", set: (id) => { tab = id; fill(); } });
  const again = lsKeys(parts);
  const w = dialogBox({ id: "dlgMaths", title: old ? "Change the formula" : "Add a formula", sub: "Click the parts, or write it the TeX way.", icon: "sigma", size: "lg", guard: true,
    body: [show, box, mkEl("div", { class: "tx-pick" }, tabs, parts), fmPick({ title: "Where it goes", look: "seg", value: how, options: [["own", "On its own line, larger"], ["in", "In the text"]], set: (v) => { how = v; draw(); } })],
    acts: [{ label: "Cancel", close: true }, { label: old ? "Update the formula" : "Add to message", primary: true, run: () => {
      if (!box.value.trim()) { box.err("Type a formula first"); ta.focus(); return false; }
      return mathsText(box.value, how === "own" || !!alone());
    } }] });
  fill(); draw();
  ta.setSelectionRange(ta.value.length, ta.value.length); // (not all of it marked: the next key would write over it)
  w.done.then((x) => { if (x) { if (old) putOver(k, x, old); else putIn(k, x.startsWith("`") ? x + "\n" : x + " ", x.startsWith("`")); } });
}
export function wireTableMaths() {
  for (const k of ["main", "thread"]) cmpButton(k, { id: "sheetBtn", tid: "tSheetBtn", ico: "sigma", title: "Add a table or a formula (or type /table, /maths)", run: (b) => {
    if ($(CMP[k].ta).disabled) return toast("You can't write here");
    const t = tableIn(k), f = !t && mathsIn(k);
    return openMenu(cbAnchor(b), [
      t && { label: "Change this table…", icon: "edit", hint: tableFrom(t.text).rows[0].filter(Boolean).join(", ") || "The one in your message", run: () => tableDialog(k, "", t) },
      f && { label: "Change this formula…", icon: "edit", hint: f.tex.trim(), run: () => mathsDialog(k, "", f) }, (t || f) && "-",
      { label: "Table…", icon: "table", hint: "Fill in a grid, or paste one", run: () => tableDialog(k) }, { label: "Formula…", icon: "sigma", hint: "Fractions, roots, sums and more", run: () => mathsDialog(k) },
    ].filter(Boolean), { kind: "sheet", label: "Table or formula", side: "top" });
  } });
}
