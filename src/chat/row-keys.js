import { $ } from "../core/constants.js";
import { isTouch } from "../core/helpers.js";
import { actsAs, mkEl } from "../kit/el.js";
import { byKeys, heard, topDialog, walked, walkTo } from "../kit/float.js";
import { atWho } from "../people/profiles.js";
import { actsFill } from "../render/message.js";
import { rowSays } from "./row-says.js";
import { toBox, wireTypeOn } from "./type-on.js";
import { rowMsg } from "../features/split.js";

// ---------- the chat with the keyboard ----------
// However many links and buttons its messages have, a chat is one stop for the Tab key: it lands on one message, the one the
// keys were on last or the newest on screen. There ↑ ↓ (Home, End, Page up, Page down) go to the others, Tab goes on to what
// is in this one, Enter opens its menu, Esc goes back to the message box, and a letter goes into it (type-on.js). The same in
// every chat: the main one, a thread, the one beside, my notes (wireChat).
// A row says what it is (row-says.js) and can have the focus only while the keys are on it (rowOn): nothing of this costs a
// thing when a chat is drawn. Two empty stops, before and after a chat, catch the Tab key on its way in.
// A row is a message, a folded run of them, a line between them ("Alice cleared #general"), or the welcome on top.
export const ROWS = ".msg, .sys-line, .intro";
export const IN_ROW = "a[href], button, input, select, textarea, video, audio, iframe, summary, [tabindex]";
// what is written in, and what has keys of its own for ↑ ↓ and Enter
const TYPED = "input:not([type=checkbox], [type=radio], [type=button], [type=range]), textarea, select, [contenteditable]", OWN_KEYS = TYPED + ", input[type=range], video, audio, [role=slider]";
export const chats = []; // {log, ta: its message box}
export const seen = (el) => !!el && el.getClientRects().length > 0;
// (a message can show another one; a post's first message stands in the welcome of its thread)
const isRow = (x) => { const up = x.parentElement.closest(ROWS); return !up || up.matches(".intro"); };
const rowsIn = (log) => [...log.querySelectorAll(ROWS)].filter(isRow);
export const onRow = (el) => !!el._at && el.matches(ROWS); // (the keys are on a message, not on something in it)
const rowOf = (log, el) => { let r = el.closest && el.closest(ROWS); while (r && log.contains(r) && !isRow(r)) r = r.parentElement.closest(ROWS); return r && log.contains(r) ? r : null; };
const rowId = (row) => row.dataset.id || row.dataset.fold || (row.matches(".intro") ? "intro" : row.textContent);
const stopsIn = (log, row) => [...row.querySelectorAll(IN_ROW)].filter((x) => x.tabIndex >= 0 && !x.disabled && seen(x) && rowOf(log, x) === row && getComputedStyle(x).visibility !== "hidden");

// ---- one row
// the keys are on this row now: it can have the focus, and the one before no longer
function rowOn(log, row) {
  const was = log._at, { s } = rowMsg(row);
  if (was && was !== row) for (const a of ["tabindex", "role", "aria-roledescription", "aria-label"]) was.removeAttribute(a);
  log._at = row; log._atId = rowId(row);
  row.tabIndex = -1;
  row.setAttribute("role", "article"); row.setAttribute("aria-label", rowSays(row));
  if (row.matches(".msg")) row.setAttribute("aria-roledescription", "message");
  for (const at of row.querySelectorAll(":is(.text, .poll, .checklist, .evt) .at:not([role], button *)")) if (atWho(s, at)) actsAs("link", at); // (a click on a mention opens who it is)
  // what is wider than the message is a stop too, ← → move it
  for (const x of row.querySelectorAll(".codeblock pre, .fp-pre, .fp-table-wrap, .tex-block")) if (x.tabIndex < 0 && x.scrollWidth > x.clientWidth + 1) { x.tabIndex = 0; x.setAttribute("role", "group"); x.setAttribute("aria-label", x.matches(".tex-block") ? "Formula" : x.matches("pre") ? "Code" : "Table"); }
  // (its menu or a window about it closes, and the chat was drawn again meanwhile: kit/float.js spotOf)
  row._at = () => { if (row.isConnected) return null; const now = rowsIn(log).find((x) => rowId(x) === rowId(row)); if (now) rowOn(log, now); return now; };
}
// go there. dir: which way the keys went, 0: not from message to message
function rowGo(log, row, dir = 0) {
  rowOn(log, row);
  walkTo(row);
  const v = log.getBoundingClientRect(), r = row.getBoundingClientRect(), pad = Math.min(24, v.height / 8);
  if (r.height > v.height - 2 * pad) { // (a message taller than the chat: its first lines on the way down, its last ones on the way up)
    if (dir > 0) log.scrollTop += r.top - v.top - pad; else if (dir || r.bottom < v.top || r.top > v.bottom) log.scrollTop += r.bottom - v.bottom + pad;
  } else if (row === rowsIn(log).pop()) log.scrollTop = log.scrollHeight;
  else if (r.top < v.top + pad) log.scrollTop += r.top - v.top - pad;
  else if (r.bottom > v.bottom - pad) log.scrollTop += r.bottom - v.bottom + pad;
}
// a jump with the keys (a search result, the message a reply answers): they are on that message then. The jump does the
// scrolling. Not away from something that is being written (a plugin can jump too)
export function rowLand(log, row) {
  if (!log._keys || !byKeys() || topDialog() || !rowsIn(log).includes(row) || document.activeElement.matches(TYPED)) return;
  rowOn(log, row);
  walkTo(row);
}
// where the keys come in: the message they were on last while that is on screen, else the newest one there
export function rowNow(log) {
  const l = rowsIn(log), v = log.getBoundingClientRect(), on = (x) => { const r = x.getBoundingClientRect(); return r.bottom > v.top + 8 && r.top < v.bottom - 8; };
  const was = log._atId && l.find((x) => rowId(x) === log._atId);
  return was && on(was) ? was : l.filter(on).pop() || l[l.length - 1] || null;
}

// ---- its keys
const pass = (stop) => { stop._pass = true; stop.focus({ preventScroll: true }); stop._pass = false; }; // (the browser goes on from there)
function rowMenu(log, row) {
  actsFill(row);
  const acts = row.querySelector(":scope > :is(.actions, .note-acts)"), b = (acts && acts.lastElementChild) || stopsIn(log, row)[0];
  if (b) b.click(); // ("⋯"; a folded one has "Show")
}
function rowKeys(e, log, ta) {
  const row = rowOf(log, e.target), on = e.target === row, some = !!log.querySelector(".msg"), took = () => { e.preventDefault(); e.stopPropagation(); };
  if (!row || (!on && !some) || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === "Tab") {
    if (!some) return; // (posts, a board: the browser finds what is there)
    const all = stopsIn(log, row), i = all.indexOf(e.target), to = e.shiftKey ? (on ? null : all[i - 1] || row) : all[i + 1];
    if (to === row) rowGo(log, row); else if (to) { to.focus({ preventScroll: true }); to.scrollIntoView({ block: "nearest" }); } else return log._in ? pass(e.shiftKey ? log._in : log._out) : undefined;
    return took();
  }
  if (e.shiftKey || !walked() || e.target.matches(TYPED)) return; // (something in it was clicked: ↑ ↓ scroll the chat)
  if (e.key === "Escape") { if ($("mfPanel")) return; if (!on) rowGo(log, row); else if (!toBox(ta)) return; return took(); } // (a side panel is open: it closes first, chat/extras-wiring.js)
  if (!on && e.target.matches(OWN_KEYS)) return;
  if (e.key === "Enter" && on) { took(); if (!e.repeat) rowMenu(log, row); return; }
  const dir = { ArrowUp: -1, ArrowDown: 1, PageUp: -1, PageDown: 1, Home: -1, End: 1 }[e.key];
  if (!dir) return;
  took();
  const l = rowsIn(log), i = l.indexOf(row), v = log.getBoundingClientRect(), r = row.getBoundingClientRect();
  if (e.key === "Home" || e.key === "End") return rowGo(log, l[dir < 0 ? 0 : l.length - 1], dir);
  if (e.key.startsWith("Page")) {
    log.scrollTop += dir * v.height * 0.9;
    const fits = l.filter((x) => { const q = x.getBoundingClientRect(); return dir < 0 ? q.top >= v.top - 2 : q.bottom <= v.bottom + 2; }), to = dir < 0 ? fits[0] : fits[fits.length - 1];
    return rowGo(log, to && (l.indexOf(to) - i) * dir > 0 ? to : l[i + dir] || row, dir);
  }
  // (one that is taller than the chat is read to its end first)
  if (r.height > v.height - 48 && (dir > 0 ? r.bottom > v.bottom + 2 : r.top < v.top - 2)) { log.scrollTop += dir * v.height * 0.8; return; }
  if (l[i + dir]) return rowGo(log, l[i + dir], dir);
  if (dir > 0) { if (!e.repeat && toBox(ta)) ta._down = true; return; } // under the newest one is the message box
  const older = log.querySelector(":scope > .older:not(:disabled)");
  if (older) { heard("Loading older messages"); older.click(); } else heard("This is the start");
}

// a chat gets its keys. log: where its rows are, ta: its message box, label: what a screen reader calls it
export function wireChat(log, ta, label) {
  chats.push({ log, ta });
  log.setAttribute("role", "region"); log.setAttribute("aria-label", label);
  log._keys = { rows: () => rowsIn(log), rowOf: (el) => rowOf(log, el), id: rowId, go: (row) => rowGo(log, row) }; // (kit/form.js msgSpot)
  log.addEventListener("keydown", (e) => rowKeys(e, log, ta));
  // ↓ led into the empty box: ↑ right after it leads back up (else it edits one's last message)
  ta.addEventListener("keydown", (e) => {
    const back = ta._down && e.key === "ArrowUp" && !ta.value && !e.isComposing && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && rowNow(log);
    if (e.key !== "Shift") ta._down = false;
    if (back) { e.preventDefault(); e.stopImmediatePropagation(); rowGo(log, back); }
  }, true);
  ta.addEventListener("blur", () => { ta._down = false; });
  // its buttons show while the keys are in it (a class: with :focus-within they would be gone at the moment one of them is to get the focus)
  log.addEventListener("focusin", (e) => { const row = rowOf(log, e.target); if (row && walked()) row.classList.add("by-keys"); });
  log.addEventListener("focusout", (e) => { const row = rowOf(log, e.target); if (row && !row.contains(e.relatedTarget)) row.classList.remove("by-keys"); });
  if (isTouch) return; // (a finger that goes from one thing to the next with a screen reader would meet the empty stops)
  const stop = () => { const x = mkEl("span", { class: "log-stop", tabindex: "-1" }); x.onfocus = () => { const r = !x._pass && rowNow(log); if (r) rowGo(log, r); }; return x; };
  log.before(log._in = stop()); log.after(log._out = stop());
  // (posts, a board, an age gate: no messages, so the Tab key finds what is there by itself)
  const tell = () => { log._in.tabIndex = log._out.tabIndex = log.querySelector(".msg") ? 0 : -1; };
  new MutationObserver(tell).observe(log, { childList: true }); tell();
}
export function wireRowKeys() {
  wireChat($("log"), $("text"), "Messages");
  wireChat($("threadLog"), $("tText"), "Messages in this thread");
  wireChat($("splitLog"), $("splitText"), "Messages in the chat beside");
  wireTypeOn();
}
