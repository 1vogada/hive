import { mkEl } from "../kit/el.js";

// ---------- charts ----------
// Columns on one base line, for one series of whole numbers: one colour, the theme's accent. Made by hand, nothing is loaded.
// The line above the plot says what one column stands for: the biggest one, or the one that is pointed at, with the mouse,
// with a finger that slides along, or with the arrow keys (a chart is one stop for the Tab key, and says its columns one by
// one to a screen reader). It stands over its column: at a third of the way across it sits a third to the left of it.
//   stCols({label, name(i), tick(i), unit(n)})  → element with .put(vals)     tick: the words under column i, "" for none
//   stTable({label, head, rows})                the same numbers as a table: rows [[name, n]]
export const stNum = (n) => (n >= 1e4 ? n.toLocaleString([], { notation: "compact", maximumFractionDigits: 1 }) : n.toLocaleString());
// the lines across: round numbers, two to four of them, the top one as close over the biggest column as it goes
function stScale(max) {
  if (max < 2) return [1];
  const p = 10 ** Math.floor(Math.log10(max)), all = [.1, .2, .25, .5, 1, 2, 2.5, 5].map((x) => x * p).filter(Number.isInteger).map((x) => Array.from({ length: Math.ceil(max / x) }, (_, i) => (i + 1) * x)).filter((l) => l.length > 1 && l.length < 5);
  return all.sort((a, b) => a.at(-1) - b.at(-1) || a.length - b.length)[0];
}
export function stCols({ label, name, tick, unit = stNum }) {
  let vals = [], at = -1, top = -1;
  const tip = mkEl("span", { class: "stc-tip" }), y = mkEl("div", { class: "stc-y", "aria-hidden": "true" }), x = mkEl("div", { class: "stc-x", "aria-hidden": "true" });
  const plot = mkEl("div", { class: "stc-plot", role: "slider", tabindex: "0", "aria-label": label, "aria-valuemin": "1" });
  const el = mkEl("div", { class: "stc" }, mkEl("div", { class: "stc-say", "aria-hidden": "true" }, tip), y, plot, x);
  const cols = () => plot.querySelectorAll(".stc-col");
  const word = (text, p) => mkEl("span", { style: p > 94 ? "right:0" : `left:${p}%;translate:-50% 0`, text }); // (under its column; the last one ends with the plot)
  const show = (i) => {
    at = i;
    const now = i < 0 ? top : i, p = ((now + .5) / vals.length) * 100;
    cols().forEach((c, j) => c.classList.toggle("at", j === now));
    el.classList.toggle("on", i >= 0);
    tip.replaceChildren(...(now < 0 ? ["No messages"] : [i < 0 ? "Most: " : "", mkEl("b", { text: unit(vals[now]) }), mkEl("span", { text: name(now) })]));
    tip.style.cssText = now < 0 ? "" : `left:${p}%;translate:-${p}% 0`;
    plot.setAttribute("aria-valuenow", String(Math.max(now, 0) + 1));
    plot.setAttribute("aria-valuetext", now < 0 ? "No messages" : `${i < 0 ? "Most: " : ""}${name(now)}, ${unit(vals[now])}`);
  };
  const to = (i) => { if (top >= 0) show(Math.max(0, Math.min(vals.length - 1, i))); };
  const point = (e) => { const r = plot.getBoundingClientRect(); to(Math.floor(((e.clientX - r.left) / r.width) * vals.length)); };
  let key = -1; // where the arrow keys are, or the last click
  plot.onpointermove = (e) => { if (e.pointerType === "mouse" || e.buttons) point(e); };
  plot.onpointerdown = (e) => { point(e); key = at; };
  plot.onpointerleave = () => show(document.activeElement === plot ? key : -1);
  plot.onfocus = () => { if (key >= 0 || plot.matches(":focus-visible")) to((key = key < 0 ? top : key)); };
  plot.onblur = () => { key = -1; show(-1); };
  plot.onkeydown = (e) => {
    const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -7, PageUp: 7, Home: -1e9, End: 1e9 }[e.key];
    if (!d || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    to((at < 0 ? top : at) + d);
    key = at;
  };
  el.put = (list) => {
    if (list.length !== vals.length) {
      plot.replaceChildren(...list.map(() => mkEl("span", { class: "stc-col" }, mkEl("i"))));
      x.replaceChildren(...list.map((_, i) => tick(i) && word(tick(i), ((i + .5) / list.length) * 100)).filter(Boolean));
      el.classList.toggle("many", list.length > 60);
      plot.setAttribute("aria-valuemax", String(list.length));
    }
    vals = list;
    const max = Math.max(...vals), lines = stScale(max);
    top = max ? vals.lastIndexOf(max) : -1;
    y.replaceChildren(...[...lines].reverse().concat(0).map((n) => mkEl("span", { text: stNum(n) })));
    for (const l of plot.querySelectorAll(".stc-line")) l.remove();
    plot.prepend(...lines.map((n) => mkEl("span", { class: "stc-line", style: `bottom:${(n / lines.at(-1)) * 100}%` })));
    cols().forEach((c, i) => { c.firstChild.style.height = vals[i] ? `max(2px, ${(vals[i] / lines.at(-1)) * 100}%)` : "0"; });
    show(Math.min(at, vals.length - 1));
  };
  return el;
}
export const stTable = ({ label, head, rows }) => mkEl("div", { class: "stc-table", role: "region", tabindex: "0", "aria-label": label },
  mkEl("table", {}, mkEl("thead", {}, mkEl("tr", {}, head.map((h) => mkEl("th", { scope: "col", text: h })))), mkEl("tbody", {}, rows.map(([name, n]) => mkEl("tr", {}, mkEl("th", { scope: "row", text: name }), mkEl("td", { text: n.toLocaleString() }))))));
