import { $ } from "../core/constants.js";
import { isTouch, toast } from "../core/helpers.js";
import { mkEl } from "../kit/el.js";
import { openMenu } from "../kit/menu.js";
import { insertAtCaret } from "../composer/mentions.js";
import { texNode } from "../render/tex.js";
import { cfDialog } from "../settings/prefs.js";
import { cbAnchor } from "../composer/drawer.js";
import { CMP } from "../chat/extras.js";
import { cmpButton } from "../composer/extra-buttons.js";

// ---------- writing a table or a formula ----------
// The Σ button in the message box: a grid to type a table in, or a formula with the usual parts to click and a live
// preview. Both only put text in the box (render/tables.js and render/tex.js draw it); "/table 3x4" and "/maths" open them.
// (also a time: times.js) where the caret is: on a line of its own (block) or as a word, and typing goes on behind it
export function putIn(k, text, block = false) {
  const ta = $(CMP[k].ta), before = ta.value.slice(0, ta.selectionStart ?? ta.value.length);
  insertAtCaret((!before || (block ? /\n$/ : /\s$/).test(before) ? "" : block ? "\n" : " ") + text, ta);
  if (!isTouch) ta.focus();
}
export function tableDialog(k, arg = "") {
  const m = /^\s*(\d{1,2})\s*[x×*]\s*(\d{1,2})\s*$/i.exec(arg);
  let cols = Math.min(8, Math.max(1, m ? Number(m[1]) : 3)), rows = Math.min(20, Math.max(1, m ? Number(m[2]) : 3)); // rows: without the headings
  const cells = [], align = [];
  const dlg = cfDialog("dlgTable"), grid = mkEl("div", { class: "tb-grid" });
  const val = (r, c) => (cells[r] && cells[r][c]) || "";
  const draw = (r0 = 0, c0 = 0) => {
    grid.style.setProperty("--cols", cols);
    grid.replaceChildren();
    for (let r = 0; r <= rows; r++) for (let c = 0; c < cols; c++) {
      const inp = mkEl("input", { type: "text", maxlength: 200, value: val(r, c), class: r ? "" : "tb-head", placeholder: r ? "" : "Heading", "aria-label": r ? `Row ${r}, column ${c + 1}` : `Heading ${c + 1}` });
      inp.oninput = () => { (cells[r] ||= [])[c] = inp.value; };
      inp.onpaste = (e) => { // a piece of a spreadsheet
        const t = e.clipboardData && e.clipboardData.getData("text/plain");
        if (!t || !/[\t\n]/.test(t.trim())) return;
        e.preventDefault();
        const got = t.replace(/\r/g, "").replace(/\n$/, "").split("\n").map((l) => l.split("\t"));
        cols = Math.min(20, Math.max(cols, c + Math.max(...got.map((l) => l.length)))); rows = Math.min(60, Math.max(rows, r + got.length - 1));
        got.forEach((l, i) => l.forEach((v, j) => { if (r + i <= rows && c + j < cols) (cells[r + i] ||= [])[c + j] = v.trim(); }));
        draw(r, c);
      };
      inp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); if (r === rows && rows < 60) { rows++; draw(r + 1, 0); } else grid.children[(r + 1) * cols + c]?.focus(); } };
      grid.append(inp);
    }
    const f = grid.children[r0 * cols + c0]; if (f) f.focus();
  };
  const step = (text, fn) => mkEl("button", { type: "button", text, onclick: () => { fn(); draw(); } });
  const esc = (t) => t.replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|").trim();
  dlg.classList.add("tb-dlg");
  dlg.append(mkEl("h3", { text: "Add a table" }), mkEl("p", { class: "muted", text: "Type the cells, or paste them from a spreadsheet. Enter goes down a row." }), grid,
    mkEl("div", { class: "jd-quick" }, step("+ Row", () => { rows = Math.min(60, rows + 1); }), step("− Row", () => { rows = Math.max(1, rows - 1); }), step("+ Column", () => { cols = Math.min(20, cols + 1); }), step("− Column", () => { cols = Math.max(1, cols - 1); })),
    mkEl("div", { class: "row end" }, mkEl("button", { type: "button", class: "ghost", text: "Cancel", onclick: () => dlg.close() }),
      mkEl("button", { type: "button", class: "primary", text: "Add to message", onclick: () => {
        const line = (r) => "| " + Array.from({ length: cols }, (_, c) => esc(val(r, c)) || " ").join(" | ") + " |";
        let last = rows;
        while (last > 1 && !Array.from({ length: cols }, (_, c) => val(last, c).trim()).some(Boolean)) last--;
        for (let c = 0; c < cols; c++) { const v = Array.from({ length: last }, (_, r) => val(r + 1, c).trim()).filter(Boolean); align[c] = v.length && v.every((x) => /^[-+€$£]?\s?[\d.,]+\s?[%€]?$/.test(x)) ? "--:" : "---"; } // numbers line up on the right
        dlg.close();
        putIn(k, [line(0), "| " + align.slice(0, cols).join(" | ") + " |", ...Array.from({ length: last }, (_, r) => line(r + 1))].join("\n") + "\n", true);
      } })));
  dlg.showModal();
  draw();
}
const MATH_BITS = [["a/b", "\\frac{a}{b}"], ["x²", "x^{2}"], ["xᵢ", "x_{i}"], ["√", "\\sqrt{x}"], ["∑", "\\sum_{i=1}^{n} "], ["∫", "\\int_{a}^{b} f(x)\\,dx"], ["lim", "\\lim_{x \\to 0} "], ["( )", "\\left( x \\right)"], ["matrix", "\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}"], ["cases", "\\begin{cases} x & x > 0 \\\\ 0 & \\text{else} \\end{cases}"],
  ["α", "\\alpha "], ["β", "\\beta "], ["π", "\\pi "], ["θ", "\\theta "], ["λ", "\\lambda "], ["Δ", "\\Delta "], ["∞", "\\infty "], ["≤", "\\leq "], ["≥", "\\geq "], ["≠", "\\neq "], ["≈", "\\approx "], ["±", "\\pm "], ["×", "\\times "], ["·", "\\cdot "], ["→", "\\to "], ["∈", "\\in "], ["ℝ", "\\mathbb{R}"], ["x̂", "\\hat{x}"], ["vec", "\\vec{v}"]];
export function mathsDialog(k, tex = "") {
  const dlg = cfDialog("dlgMaths"), ta = mkEl("textarea", { rows: 3, maxlength: 1500, spellcheck: "false", "aria-label": "Formula", placeholder: "E = mc^2", class: "tx-in" }), show = mkEl("div", { class: "tx-show", "aria-live": "polite" });
  ta.value = tex.trim();
  const own = mkEl("input", { type: "checkbox", checked: true });
  const draw = () => show.replaceChildren(ta.value.trim() ? texNode(ta.value, own.checked) : mkEl("span", { class: "muted", text: "It shows here" }));
  ta.oninput = own.onchange = draw;
  dlg.classList.add("tb-dlg");
  dlg.append(mkEl("h3", { text: "Add a formula" }), mkEl("p", { class: "muted", text: "Written the TeX way. Click a part to add it." }),
    mkEl("div", { class: "tx-bits" }, ...MATH_BITS.map(([label, t]) => mkEl("button", { type: "button", text: label, title: t.trim(), onclick: () => { insertAtCaret(t, ta); draw(); } }))),
    ta, show, mkEl("label", { class: "check" }, own, mkEl("span", { text: "On its own line, larger" })),
    mkEl("div", { class: "row end" }, mkEl("button", { type: "button", class: "ghost", text: "Cancel", onclick: () => dlg.close() }),
      mkEl("button", { type: "button", class: "primary", text: "Add to message", onclick: () => {
        const t = ta.value.replace(/\$/g, "\\text{\\$}").replace(/\s*\n\s*/g, " ").trim();
        if (!t) return toast("Type a formula first");
        dlg.close();
        putIn(k, own.checked || t.length > 280 ? `$$${t}$$ ` : `$${t}$ `, false);
      } })));
  dlg.showModal();
  draw();
  ta.focus();
}
export function wireTableMaths() {
  for (const k of ["main", "thread"]) cmpButton(k, { id: "sheetBtn", tid: "tSheetBtn", ico: "sigma", title: "Add a table or a formula (or type /table, /maths)", run: (b) => openMenu(cbAnchor(b), [
    { label: "Table", icon: "table", hint: "Fill in a grid, or paste one", run: () => tableDialog(k) }, { label: "Formula", icon: "sigma", hint: "Fractions, roots, sums and more", run: () => mathsDialog(k) },
  ], { kind: "sheet", label: "Table or formula", side: "top" }) });
}
