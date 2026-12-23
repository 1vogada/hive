import { fillInline } from "./markdown.js";

// ---------- tables in messages ----------
// The usual Markdown table: a line of cells with | between them, a line of dashes under it (":--" left, ":-:" middle,
// "--:" right), then the rows. A cell can hold everything a line can (bold, links, maths…); "\|" is a | in a cell.
const TBL_COLS = 20, TBL_ROWS = 200;
const TBL_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
export function tblCells(line) {
  const out = [];
  let c = "", code = false;
  const t = line.trim().replace(/^\|/, "").replace(/(^|[^\\])\|$/, "$1");
  for (let i = 0; i < t.length; i++) {
    if (t[i] === "\\" && t[i + 1] === "|") { c += "|"; i++; } else if (t[i] === "`") { code = !code && t.indexOf("`", i + 1) > 0; c += t[i]; } else if (t[i] === "|" && !code) { out.push(c.trim()); c = ""; } else c += t[i];
  }
  out.push(c.trim());
  return out;
}
// the table that starts at lines[i] → {el, n: how many lines it takes}, or null
export function tableAt(lines, i) {
  const head = lines[i], sep = lines[i + 1];
  if (!sep || !head.includes("|") || !sep.includes("|") || !TBL_SEP.test(sep)) return null;
  const h = tblCells(head), al = tblCells(sep).map((x) => (/^:-+:$/.test(x) ? "center" : /-:$/.test(x) ? "right" : "left"));
  if (h.length !== al.length || h.length > TBL_COLS) return null;
  const table = document.createElement("table");
  const row = (tag, cells) => {
    const tr = document.createElement("tr");
    al.forEach((a, j) => { const td = document.createElement(tag); if (a !== "left") td.style.textAlign = a; fillInline(td, cells[j] || ""); tr.append(td); });
    return tr;
  };
  const th = document.createElement("thead"), tb = document.createElement("tbody");
  th.append(row("th", h));
  let n = 2;
  for (; i + n < lines.length && n < TBL_ROWS + 2 && lines[i + n].includes("|"); n++) tb.append(row("td", tblCells(lines[i + n])));
  table.append(th, tb);
  const el = document.createElement("div");
  el.className = "md-table"; el.tabIndex = 0; el.setAttribute("role", "region"); el.setAttribute("aria-label", "Table");
  el.append(table);
  return { el, n };
}
