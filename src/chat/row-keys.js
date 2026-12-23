import { $ } from "../core/constants.js";
import { isTouch } from "../core/helpers.js";
import { actsAs, mkEl } from "../kit/el.js";
import { byKeys, heard, topDialog } from "../kit/float.js";
import { menuEl } from "../kit/menu.js";
import { atWho, dispName } from "../people/profiles.js";
import { snippet } from "./files.js";
import { actsFill, fmtTime } from "../render/message.js";
import { boxShut } from "./extras.js";
import { rowMsg } from "../features/split.js";

// ---------- the chat with the keyboard ----------
// However many links and buttons its messages have, a chat is one stop for the Tab key: it lands on one message, the one the
// keys were on last or the newest on screen. There ↑ ↓ (Home, End, Page up, Page down) go to the others, Tab goes on to what
// is in this one, Enter opens its menu, Esc goes back to the message box, and a letter goes into it. The same in every chat:
// the main one, a thread, the one beside, my notes (wireChat).
// A row says what it is (rowSays) and can have the focus only while the keys are on it (rowOn): nothing of this costs a
// thing when a chat is drawn. Two empty stops, before and after a chat, catch the Tab key on its way in.
// A row is a message, a folded run of them, a line between them ("Alice cleared #general"), or the welcome on top.
const ROWS = ".msg, .sys-line, .intro";
const IN_ROW = "a[href], button, input, select, textarea, video, audio, iframe, summary, [tabindex]";
// what has keys of its own for ↑ ↓ and Enter, or is written in
const OWN_KEYS = "input:not([type=checkbox], [type=radio], [type=button]), textarea, select, video, audio, [contenteditable], [role=slider]";
const chats = []; // {log, ta: its message box}
const seen = (el) => !!el && el.getClientRects().length > 0;
// (a message can show another one; a post's first message stands in the welcome of its thread)
const isRow = (x) => { const up = x.parentElement.closest(ROWS); return !up || up.matches(".intro"); };
const rowsIn = (log) => [...log.querySelectorAll(ROWS)].filter(isRow);
const rowOf = (log, el) => { let r = el.closest && el.closest(ROWS); while (r && log.contains(r) && !isRow(r)) r = r.parentElement.closest(ROWS); return r && log.contains(r) ? r : null; };
const rowId = (row) => row.dataset.id || row.dataset.fold || (row.matches(".intro") ? "intro" : row.textContent);
const stopsIn = (log, row) => [...row.querySelectorAll(IN_ROW)].filter((x) => x.tabIndex >= 0 && !x.disabled && seen(x) && rowOf(log, x) === row && getComputedStyle(x).visibility !== "hidden");

// ---- one row
// the words of an element as they stand there, a picture by its name; a spoiler nobody opened stays one
function saidOf(el) {
  let out = "";
  for (const n of el.childNodes) {
    if (n.nodeType === 3) { out += n.data; continue; }
    if (n.nodeType !== 1 || n.hidden || n.getAttribute("aria-hidden") === "true" || n.matches(".meta, .actions, .codeblock-bar, .msg, style, script")) continue;
    if (n.matches(".spoiler:not(.shown)")) out += "(spoiler)";
    else if (n.matches("img, br")) out += n.alt || " ";
    else if (n.matches(".reply-line")) out += "in reply to " + [...n.children].map(saidOf).filter(Boolean).join(": ") + ". ";
    else if (n.matches("span, b, i, s, a, em, code, strong")) out += (n.matches(".edited, .time") ? " " : "") + (n.getAttribute("aria-label") || saidOf(n));
    else out += " " + (n.getAttribute("aria-label") || saidOf(n)) + ". ";
  }
  return out;
}
// "Yesterday. Bob, 07:46 PM: see you there. 🎉 2": what a screen reader says when the keys come to it
function rowSays(row) {
  const { m, s } = rowMsg(row), meta = row.querySelector(":scope > .body > .meta"), before = [];
  for (let p = row.previousElementSibling; p && !p.matches(ROWS); p = p.previousElementSibling) if (p.matches(".day, .new-line")) before.unshift(p.matches(".day") ? p.textContent : "New");
  const words = saidOf(row.querySelector(":scope > .body") || row).replace(/\s+/g, " ").replace(/\s+([.,:])/g, "$1").replace(/([.:!?…])(\s*\.)+/g, "$1").trim();
  // (what stands beside the name is said with it: "bot", "not a member")
  const who = m ? [m.v || m.local ? dispName(s, m.s, m.n) : m.n, ...[...(meta ? meta.querySelectorAll(".tag") : [])].map((x) => x.textContent), fmtTime(new Date(m.at))].join(", ") + ": "
    : row.matches(".note") ? row.querySelector(".time, .side-time").textContent + ": " : "";
  return [...before.map((x) => x.trim() + ". "), who, words.length > 1500 ? words.slice(0, 1500) + "…" : words].join("");
}
// the keys are on this row now: it can have the focus, and the one before no longer
function rowOn(log, row) {
  const was = log._at, { s } = rowMsg(row);
  if (was && was !== row) for (const a of ["tabindex", "role", "aria-roledescription", "aria-label"]) was.removeAttribute(a);
  log._at = row; log._atId = rowId(row);
  row.tabIndex = -1;
  row.setAttribute("role", "article"); row.setAttribute("aria-label", rowSays(row));
  if (row.matches(".msg")) row.setAttribute("aria-roledescription", "message");
  for (const at of row.querySelectorAll(":is(.text, .poll, .checklist, .evt) .at:not([role], button *)")) if (atWho(s, at)) actsAs("link", at); // (a click on a mention opens who it is)
  // (its menu or a window about it closes, and the chat was drawn again meanwhile: kit/float.js spotOf)
  row._at = () => { if (row.isConnected) return null; const now = rowsIn(log).find((x) => rowId(x) === rowId(row)); if (now) rowOn(log, now); return now; };
}
// go there. dir: which way the keys went, 0: not from message to message
function rowGo(log, row, dir = 0) {
  rowOn(log, row);
  row.focus({ preventScroll: true });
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
  if (!log._keys || !byKeys() || topDialog() || !rowsIn(log).includes(row) || document.activeElement.matches("input, textarea, [contenteditable]")) return;
  rowOn(log, row);
  row.focus({ preventScroll: true });
}
// where the keys come in: the message they were on last while that is on screen, else the newest one there
function rowNow(log) {
  const l = rowsIn(log), v = log.getBoundingClientRect(), on = (x) => { const r = x.getBoundingClientRect(); return r.bottom > v.top + 8 && r.top < v.bottom - 8; };
  const was = log._atId && l.find((x) => rowId(x) === log._atId);
  return was && on(was) ? was : l.filter(on).pop() || l[l.length - 1] || null;
}

// ---- its keys
const pass = (stop) => { stop._pass = true; stop.focus({ preventScroll: true }); stop._pass = false; }; // (the browser goes on from there)
const toBox = (ta) => { if (!ta || boxShut(ta) || !seen(ta)) return false; ta.focus(); return true; };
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
  if (e.shiftKey || !e.target.matches(":focus-visible") || (!on && e.target.matches(OWN_KEYS))) return; // (something in it was clicked: ↑ ↓ scroll the chat)
  if (e.key === "Escape") { if (!on) rowGo(log, row); else if (!toBox(ta)) return; return took(); }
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
  if (dir > 0) { if (!e.repeat) toBox(ta); return; } // under the newest one is the message box
  const older = log.querySelector(":scope > .older:not(:disabled)");
  if (older) { heard("Loading older messages"); older.click(); } else heard("This is the start");
}

// ---- a letter typed while nothing has the focus, or a message, or something that was only clicked: into the message box of
// the chat that was used last, or while that isn't on screen the first one that is. Ctrl+V too
let usedLast = null;
function chatUsed(e) { const p = e.target.closest && e.target.closest("#threadPane, #splitPane, #main"), c = p && chats.find((x) => p.contains(x.log) && seen(x.log)); if (c) usedLast = c.ta; }
const MAC = /Mac|iPhone|iPad/.test(navigator.platform || "");
function typeOn(e) {
  if (e.defaultPrevented || e.isComposing || menuEl || $("viewer") || topDialog()) return;
  const graph = !!(e.getModifierState && e.getModifierState("AltGraph")), mod = e.ctrlKey || e.metaKey;
  const paste = mod && !graph && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "v", letter = (!mod || graph) && (!e.altKey || graph || MAC) && ((e.key !== " " && [...e.key].length === 1) || e.key === "Dead");
  if (!paste && !letter) return;
  const a = document.activeElement;
  if (a && a !== document.body && !(a._at && a.matches(ROWS)) && (a.matches("input, textarea, select, iframe, [contenteditable]") || a.matches(":focus-visible"))) return;
  toBox([usedLast, ...chats.map((c) => c.ta)].find(seen)); // (the letter itself follows the focus. One that can't be written in: nowhere, not into another chat's)
}

// ---- F6: from one part of the window to the next, Shift+F6 back. Each: [where it is, what gets the focus there]
const firstIn = (el, q = IN_ROW) => [...el.querySelectorAll(q)].find((x) => x.tabIndex >= 0 && !x.disabled && seen(x)) || null;
const inChat = (el) => { const c = chats.find((x) => el.contains(x.log) && seen(x.log)); return (c && c.log.querySelector(".msg") && rowNow(c.log)) || firstIn(el) || (c && rowNow(c.log)); };
const AREAS = [
  [() => $("rail"), (el) => firstIn(el, ".rail-btn.active") || firstIn(el)],
  [() => $("side"), (el) => firstIn($("channelList")) || firstIn(el)],
  [() => $("topBar"), (el) => firstIn($("topBtns")) || firstIn(el)],
  [() => [$("homePage"), $("welcome"), $("log")].find(seen), inChat],
  [() => [$("composer"), ...document.querySelectorAll(".notes-composer")].find(seen), (el) => el.querySelector("textarea")],
  [() => $("splitLog"), inChat],
  [() => $("splitForm"), () => $("splitText")],
  [() => $("threadLog"), inChat],
  [() => $("tComposer"), () => $("tText")],
  [() => [...document.querySelectorAll(".mf-panel")].find(seen), (el) => firstIn(el)],
  [() => $("members"), (el) => firstIn($("memberList")) || firstIn(el)],
];
export function areaStep(dir) {
  const all = AREAS.map(([at, to]) => [at(), to]).filter(([el]) => seen(el)), a = document.activeElement;
  // (nothing has the focus: as if it were in the message box, or in the chat where there is none. My notes' box is in their page)
  const at = a === document.body ? -1 : all.findLastIndex(([el]) => el.contains(a)), box = all.findIndex(([el]) => el.matches(".composer")), from = at >= 0 ? at : box >= 0 ? box - dir : all.findIndex(([el]) => el.matches("#log, #homePage, #welcome")) - dir;
  for (let k = 1; k <= all.length; k++) {
    const [el, to] = all[(((from + dir * k) % all.length) + all.length) % all.length], x = to(el);
    if (!x || (x.disabled && x.matches("textarea"))) continue;
    const c = chats.find((y) => y.log.contains(x));
    if (c && x.matches(ROWS)) rowGo(c.log, x); else x.focus();
    if (el.contains(document.activeElement)) return;
  }
}

// ---- a message that came while its chat is on screen: said by a screen reader, seen by nobody. In a list of its own, so that
// several in a row are all said
let news = null;
export function heardMsg(s, m) {
  if (!news) document.body.append(news = mkEl("div", { class: "fm-heard", role: "log", "aria-label": "New messages" }));
  const p = mkEl("p", { text: `${m.v ? dispName(s, m.s, m.n) : m.n}: ${snippet(m, 300)}` });
  news.append(p);
  while (news.children.length > 8) news.firstElementChild.remove();
  setTimeout(() => p.remove(), 20000);
}

// a chat gets its keys. log: where its rows are, ta: its message box, label: what a screen reader calls it
export function wireChat(log, ta, label) {
  chats.push({ log, ta });
  log.setAttribute("role", "region"); log.setAttribute("aria-label", label);
  log._keys = { rows: () => rowsIn(log), rowOf: (el) => rowOf(log, el), id: rowId, go: (row) => rowGo(log, row) }; // (kit/form.js msgSpot)
  log.addEventListener("keydown", (e) => rowKeys(e, log, ta));
  // its buttons show while the keys are in it (a class: with :focus-within they would be gone at the moment one of them is to get the focus)
  log.addEventListener("focusin", (e) => { const row = rowOf(log, e.target); if (row && e.target.matches(":focus-visible")) row.classList.add("by-keys"); });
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
  for (const ev of ["pointerdown", "focusin"]) document.addEventListener(ev, chatUsed, true);
  window.addEventListener("keydown", typeOn); // (on the window: whatever the key means to someone else comes first)
}
