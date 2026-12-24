import { isTouch } from "../core/helpers.js";
import { emojify } from "../ui/emoji-packs.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { moreMarks } from "../kit/float.js";
import { fmBtn, fmKeys } from "../kit/form.js";
import { clsOf } from "../kit/list.js";
import { channelView } from "../channels/names.js";
import { mentionView } from "./mentions.js";
import { emojiView, shortcodeTyped } from "../ui/shortcodes.js";
import { prefs } from "../settings/prefs.js";
import { MOD_KEY } from "../settings/shortcuts.js";
import { slashView } from "./slash-list.js";

// ---------- what comes up while you type ----------
// One list for all of it: commands after "/" and what can follow them, names after "@", channels after "#", emoji after ":". It sits right
// above the message box and the text box keeps the focus. Every message box has it: the channel's ("main"), the thread's
// ("thread") and the second chat's ("split").
//   sgWire(k, {ta, form, at, edit})   gives box k its list. at() → {s, chId}: where it writes; edit() → a message is being
//                                     edited in it. Before the box's own input listener: ":fire:" becomes 🔥 in here
//   sgUpdate(k)                       looks again at what is typed (what can be listed has changed)
//   sgClose(k), sgOpen(k)             k left out: any of them
//   putText(ta, text, from, to)       text in place of what is there, the way typing does it
//   codeAt(text, i)                   is that in code: names and emoji have no list there
// What is in it comes from four sources: slashView (slash-list.js), mentionView (mentions.js), channelView (channels/names.js),
// emojiView (ui/shortcodes.js).
// Each gets {k, text, caret, s, chId, edit} and gives back null (nothing to say here) or a view:
//   key     what it is about and where that word starts: another key is another list. Esc closes the list for that key
//   q       what is typed of it: another q starts at the first row again
//   label   its name for a screen reader ("Commands")      many(n) → "3 commands", said once when it comes up
//   head    elements above the rows (a command's arguments, what is wrong with them); say: what a screen reader hears of it
//   rows    [{id, group, title, more, sub, side, pic: () => element | icon, off, two, val, name, acts}]
//           title, more, sub: words or [words and elements]; side: at the right end; off: greyed; two: always on two lines;
//           val: a value and what it means: in a narrow box still on one line when both fit
//           acts: [{label, run}] buttons at the end (what makes it work); name: what a screen reader calls it
//   pick(row, box)   takes it          enter: false: Enter sends the message, only Tab and a click take a row ("moved": and
//                                      Enter too, once a row was chosen with the arrow keys)
//   slim    rows with little in them (names, emoji): a narrower list
// A command's free text has no rows of its own: names and emoji come up under its arguments.
const SG_BOX = new Map(); // "main" | "thread" | "split" → its box
const SG_PAGE = 8;
const sgSeen = (v) => v && v.rows.length > 0;

export function sgWire(k, o) {
  const b = { k, id: "sg-" + k, ...o, el: null, view: null, sel: -1, no: [], pics: new Map(), took: false, moved: false, told: "", tellT: 0 };
  SG_BOX.set(k, b);
  const { ta, form } = b;
  b.live = mkEl("span", { class: "fm-heard", role: "status" });
  form.prepend(b.live);
  ta.addEventListener("input", (e) => { shortcodeTyped(b, e); sgLook(b, e.isTrusted); });
  ta.addEventListener("compositionend", () => sgLook(b, true));
  ta.addEventListener("click", () => { b.no = []; sgLook(b, true); });
  // the caret moved: to another argument of the command, or away from the word
  ta.addEventListener("keyup", (e) => { if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) sgLook(b, /^\s*\//.test(ta.value)); });
  form.addEventListener("focusout", () => setTimeout(() => { const a = document.activeElement; if (b.view && a !== ta && !b.el.contains(a)) sgShut(b); }));
  form.addEventListener("keydown", (e) => sgKeys(b, e), true); // (before the text box's own: Enter sends there, Esc drops a reply)
  ta.addEventListener("keyup", (e) => { if (e.key === "Enter") b.took = false; });
}
export function sgUpdate(k) { const b = SG_BOX.get(k); if (b) sgLook(b, true); }
export function sgClose(k) { for (const b of k ? [SG_BOX.get(k)] : SG_BOX.values()) if (b) sgShut(b); }
export const sgOpen = (k) => (k ? [SG_BOX.get(k)] : [...SG_BOX.values()]).some((b) => b && b.view && b.el.offsetParent !== null);
// a message that couldn't go because of what its command says: that shows again, also after Esc
export function sgAgain(k) { const b = SG_BOX.get(k); if (b) { b.no = []; sgLook(b, true); } }

// text in place of from..to (else of what is selected), with the caret after it. The way typing does it where that works, so
// Ctrl+Z takes it back; the text box tells everyone (input) either way. putTo: while that is going on, the end of what it replaces (undo.js), else -1
let putting = -1;
export const putTo = () => putting;
export function putText(ta, text, from = ta.selectionStart ?? ta.value.length, to = ta.selectionEnd ?? from) {
  const want = ta.value.slice(0, from) + text + ta.value.slice(to);
  putting = to;
  try {
    ta.setSelectionRange(from, to);
    if (text && !isTouch && document.activeElement === ta) {
      try { document.execCommand("insertText", false, text); } catch {}
      if (ta.value === want) return;
    }
    ta.value = want;
    ta.setSelectionRange(from + text.length, from + text.length);
    ta.dispatchEvent(new Event("input"));
  } finally { putting = -1; }
}

// what a row puts in ends with a space: 1 when one stands there already, so that it isn't two. (The end of a line stays)
export const spaceAt = (text, i) => (/[^\S\n]/.test(text.charAt(i)) ? 1 : 0);
// is place i of the text in code, where an @name, a #name and an :emoji: mean nothing: in a ``` block (one without an end is still
// being written), between two ` on a line, or right behind a ` that opens now. A lone ` further back is only a ` in the message too
export function codeAt(text, i) {
  const blocks = text.slice(0, i).split("```"), before = blocks.at(-1).split("\n").at(-1), line = before + text.slice(i).split(/\n|```/)[0];
  if (blocks.length % 2 === 0) return true;
  let end = 0;
  for (const m of line.matchAll(/`[^`]+`/g)) if (m.index < before.length) end = m.index + m[0].length;
  return end > before.length || (end < before.length && before.endsWith("`"));
}

// ---- what is there to list for the text and the caret now. open: false: only what is already open follows (the text was put
// there by the app: a draft, a message to edit)
function sgLook(b, open) {
  const { ta } = b;
  if (!open && !b.view) return;
  const caret = ta.selectionStart, off = caret !== ta.selectionEnd || ta.disabled || ta.readOnly;
  const c = off ? null : { k: b.k, text: ta.value, caret, edit: b.edit(), ...b.at() };
  const cmd = c && slashView(c), word = c && !sgSeen(cmd) ? mentionView(c) || channelView(c) || emojiView(c, () => { if (document.activeElement === ta) sgLook(b, true); }) : null;
  b.no = b.no.filter((x) => (cmd && cmd.key === x) || (word && word.key === x)); // (another word: Esc counted for the last one)
  const a = cmd && !b.no.includes(cmd.key) ? cmd : null, w = sgSeen(word) && !b.no.includes(word.key) ? word : null;
  if (!a && !w) return sgShut(b);
  sgDraw(b, a && w ? { ...w, head: a.head, say: a.say, over: a.key, slim: false } : a || w);
}
function sgShut(b) {
  clearTimeout(b.tellT);
  if (!b.view) return;
  b.view = null; b.sel = -1; b.told = "";
  b.el.hidden = true;
  b.live.textContent = "";
  for (const x of ["role", "aria-haspopup", "aria-expanded", "aria-controls", "aria-autocomplete", "aria-activedescendant"]) b.ta.removeAttribute(x);
}
function sgMake(b) {
  const list = mkEl("div", { class: "sg-list", id: b.id + "-l", role: "listbox" });
  b.el = mkEl("div", { class: "sg mn-pop", id: b.id, hidden: true }, b.head = mkEl("div", { class: "sg-head" }), b.list = list, b.foot = mkEl("div", { class: "sg-foot", "aria-hidden": "true" }));
  b.el.onmousedown = (e) => e.preventDefault(); // (the text box keeps the focus)
  b.el.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); b.ta.focus(); sgEsc(b); } }); // (on one of its buttons)
  list.onclick = (e) => { const o = e.target.closest(".sg-o"); if (o && !e.target.closest("button")) sgTake(b, +o.dataset.i); };
  // (a mouse that only lies there while the list changes under it marks nothing)
  list.onpointermove = (e) => { const o = (e.movementX || e.movementY) && e.pointerType === "mouse" && e.target.closest(".sg-o"); if (!o) return; sgMark(b, +o.dataset.i, false); o.title = [...o.querySelectorAll(".sg-n, .sg-s")].filter((x) => x.scrollWidth > x.clientWidth).map((x) => x.textContent).join("\n"); };
  list.onscroll = () => moreMarks(list);
  b.live.after(b.el);
  addEventListener("resize", () => sgFit(b));
  if (window.visualViewport) visualViewport.addEventListener("resize", () => sgFit(b));
}
// It stands above the message box and what goes along with the message (the reply, its files, what was picked), and is no higher than what is
// free there. A phone's keyboard leaves little: then it lies on those
const SG_LOW = 170; // px
function sgFit(b) {
  if (!b.view) return;
  const vv = window.visualViewport, pane = b.form.parentElement, top = Math.max(vv ? vv.offsetTop : 0, pane.getBoundingClientRect().top), y = b.form.getBoundingClientRect().top;
  const along = [...pane.children].find((x) => x.matches(".compose-bar, .tray, .picks") && x.offsetHeight), up = along ? y - along.getBoundingClientRect().top : 0, on = y - up - top - 12 >= SG_LOW ? up : 0;
  b.el.style.setProperty("--sg-up", Math.round(on) + "px");
  b.el.style.setProperty("--sg-room", Math.max(110, Math.round(y - on - top - 12)) + "px");
}
function sgDraw(b, v) {
  if (!b.el) sgMake(b);
  const was = b.view, same = was && was.key === v.key && was.q === v.q, had = same && was.rows[b.sel];
  if (!was) b.pics.clear();
  b.view = v;
  if (!same) b.moved = false;
  b.el.classList.toggle("slim", !!v.slim);
  b.el.classList.toggle("bare", !v.rows.length);
  b.head.replaceChildren(...(v.head || []));
  b.head.hidden = !(v.head && v.head.length);
  let box = null, grp = "";
  const out = [];
  v.rows.forEach((r, i) => {
    if ((r.group || "") !== grp) {
      grp = r.group || ""; box = null;
      const gid = `${b.id}-g${out.length}`;
      if (grp) out.push(box = mkEl("div", { class: "sg-g", role: "group", "aria-labelledby": gid }, mkEl("div", { class: "sg-gh", id: gid }, grp, r.kind && mkEl("span", {}, r.kind))));
    }
    const o = sgRow(b, v, r, i);
    if (box) box.append(o); else out.push(o);
  });
  b.list.hidden = !v.rows.length;
  b.list.setAttribute("aria-label", v.label);
  b.list.replaceChildren(...out);
  emojify(b.el);
  sgFoot(b, v);
  b.el.hidden = false;
  sgFit(b);
  if (!same) b.list.scrollTop = 0;
  const at = had ? v.rows.findIndex((r) => r.id === had.id) : -1;
  b.sel = -1;
  sgCombo(b, v.rows.length > 0);
  sgMark(b, v.rows.length ? Math.max(0, at) : -1);
  moreMarks(b.list);
  sgTell(b, v);
}
const sgBits = (x) => [x].flat().filter((y) => y != null && y !== false && y !== "");
function sgRow(b, v, r, i) {
  const key = v.key.split("|")[0] + "|" + r.id;
  let pic = b.pics.get(key); // (a picture that is there already doesn't load again with every letter)
  if (!pic && r.pic) b.pics.set(key, pic = mkEl("span", { class: clsOf("sg-pic", typeof r.pic === "string" && "sym") }, typeof r.pic === "string" ? icon(r.pic) : r.pic()));
  // (its buttons are for the mouse: the keyboard and a screen reader find them once the row is taken)
  const acts = r.acts && r.acts.length > 0 && mkEl("span", { class: "sg-acts", "aria-hidden": "true" }, r.acts.map((a) => { const x = sgAct(b, a); x.tabIndex = -1; return x; }));
  return mkEl("div", { class: clsOf("sg-o", r.off && "off", r.two && "two", r.val && "val"), id: `${b.id}-${i}`, role: "option", "aria-selected": "false", "aria-label": r.name, "data-i": String(i) },
    pic, mkEl("span", { class: "sg-w" }, mkEl("span", { class: "sg-t" }, sgBits(r.title), r.more && mkEl("span", { class: "sg-m" }, sgBits(r.more))), r.sub && mkEl("span", { class: "sg-s" }, sgBits(r.sub))),
    r.side && mkEl("span", { class: "sg-v" }, r.side), acts);
}
// a button that makes a command work here (turn its plugin on)
const sgAct = (b, a) => fmBtn({ label: a.label, small: true, fb: false, run: () => { b.ta.focus({ preventScroll: true }); sgShut(b); Promise.resolve(a.run()).catch((e) => console.error(e)); } });
// a line under a command's arguments: what is wrong (bad), worth knowing (warn), or a way on with its buttons
export function sgNote(k, { icon: ic, text, tone = "", acts = [] }) {
  const b = SG_BOX.get(k);
  return mkEl("div", { class: clsOf("sg-note", tone) }, ic && icon(ic), mkEl("span", {}, text), acts.length > 0 && mkEl("span", { class: "sg-acts" }, acts.map((a) => sgAct(b, a))));
}

// ---- the row that is chosen
function sgMark(b, i, scroll = true) {
  const all = b.list.querySelectorAll(".sg-o"), o = all[i];
  if (i === b.sel && o && o.classList.contains("at")) return;
  for (const x of b.list.querySelectorAll(".at")) { x.classList.remove("at"); x.setAttribute("aria-selected", "false"); }
  b.sel = o ? i : -1;
  if (!o) return b.ta.removeAttribute("aria-activedescendant");
  o.classList.add("at"); o.setAttribute("aria-selected", "true");
  b.ta.setAttribute("aria-activedescendant", o.id);
  if (!scroll) return;
  // (by hand: scrollIntoView would also move what is around the list. The faded edge is no place for it)
  const l = b.list, edge = 28, top = o.getBoundingClientRect().top - l.getBoundingClientRect().top + l.scrollTop, end = top + o.offsetHeight;
  if (i === 0) l.scrollTop = 0; else if (top - edge < l.scrollTop) l.scrollTop = top - edge; else if (end + edge > l.scrollTop + l.clientHeight) l.scrollTop = i === all.length - 1 ? l.scrollHeight : end + edge - l.clientHeight;
}
function sgTake(b, i) {
  const r = b.view && b.view.rows[i];
  if (r) b.view.pick(r, b);
}
const sgEnter = (b, v) => (v.enter === "moved" ? b.moved : v.enter !== false); // Enter takes the row
function sgEsc(b) {
  if (b.view) b.no.push(b.view.key, b.view.over);
  sgShut(b);
}
function sgKeys(b, e) {
  const v = b.view;
  if (e.isComposing || e.keyCode === 229) return; // (the key belongs to what is being written, in Japanese for one)
  if (e.key === "Enter" && e.repeat && b.took && e.target === b.ta) { e.preventDefault(); e.stopPropagation(); return; } // (still held from taking a row: it must not send)
  if (!v || e.target !== b.ta || e.altKey || e.ctrlKey || e.metaKey) return;
  const n = v.rows.length, go = (i) => { sgMark(b, i); if (!b.moved) { b.moved = true; sgFoot(b, v); } }, to = (i) => go(Math.max(0, Math.min(n - 1, i)));
  if (e.key === "Escape") sgEsc(b);
  else if (e.key === "Tab" && !n) { const first = b.head.querySelector("button"); if (!first || e.shiftKey) return; first.focus(); }
  else if (!n) return; // free text: only Esc is the list's, the arrows move the caret
  else if (e.key === "ArrowDown" || e.key === "ArrowUp" || (e.key === "Tab" && e.shiftKey)) go((b.sel + (e.key === "ArrowDown" ? 1 : -1) + n) % n);
  else if (e.shiftKey) return;
  else if (e.key === "PageDown" || e.key === "PageUp") to(b.sel + (e.key === "PageDown" ? SG_PAGE : -SG_PAGE));
  else if (e.key === "Tab" || (e.key === "Enter" && sgEnter(b, v))) { b.took = e.key === "Enter"; sgTake(b, b.sel); }
  else return;
  e.preventDefault(); e.stopPropagation();
}

// ---- what the keys do, for who has some
function sgFoot(b, v) {
  const send = prefs.chat.enter === "ctrl" ? [MOD_KEY, "Enter"] : ["Enter"], n = v.rows.length, way = !n && b.head.querySelector("button");
  const say = [n > 1 && [["↑", "↓"], "choose"], n > 0 && [sgEnter(b, v) ? ["Tab", "Enter"] : ["Tab"], "take it"], way && [["Tab"], way.textContent.trim()], !way && (!n || !sgEnter(b, v)) && [send, "send"], [["Esc"], "close"]].filter(Boolean);
  const sig = JSON.stringify(say);
  if (b.foot.dataset.is === sig) return;
  b.foot.dataset.is = sig;
  b.foot.replaceChildren(...say.map(([caps, text]) => mkEl("span", {}, fmKeys(caps), text)));
}

// ---- for a screen reader: the text box is a combo box while there is something to choose. How many there are is said once,
// what is wrong with an argument after a pause in typing
function sgCombo(b, on) {
  for (const [x, val] of [["role", "combobox"], ["aria-haspopup", "listbox"], ["aria-expanded", "true"], ["aria-controls", b.list.id], ["aria-autocomplete", "list"]]) if (on) b.ta.setAttribute(x, val); else b.ta.removeAttribute(x);
}
function sgTell(b, v) {
  const n = v.rows.length, text = [v.say, n > 0 && v.many(n)].filter(Boolean).join(". "), what = v.key + (v.say || "");
  if (what === b.told) return;
  b.told = what;
  clearTimeout(b.tellT);
  b.tellT = setTimeout(() => { b.live.textContent = text; }, v.say ? 700 : 150);
}
