import { isTouch } from "../core/helpers.js";
import { emojify } from "../ui/emoji-packs.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "./el.js";
import {
  aboveKeys, byKeys, cameUp, dragDown, floatHost, goBack, headingTo, moreMarks, placeFloat, spotOf,
} from "./float.js";
import { drawRows, menuHead } from "./menu-rows.js";
import { motion } from "../ui/motion.js";

// ---------- menus ----------
// openMenu(at, items, o) opens a menu and returns it ({el, redraw(), close()}). Every menu in Hive is one of these.
//   at     {x, y} for a right-click, or the button it belongs to (a second click on that button closes it). One that its bar
//          has put into its ⋯ has no place of its own: the menu opens at the ⋯ (spotOf)
//   items  what is in it (menu-rows.js), or a function that says it: a menu with switches in it asks again after each
//   o      head    what the menu is about, on top (menuHead), or a function
//          kind    its name ("message", "channel"...): data-kind, for the tests and for prefs.menus (menu-parts.js)
//          label   what a screen reader calls it (else the head's title)
//          owner   the row it is about: marked (.menu-open) while the menu is open
//          side, align, gap, min   where it goes (placeFloat); wide: more room for long lines
//          search  true or a placeholder: a box on top that narrows the list
//          btn     the button that says it is open, when at is something bigger (a box of chips): a second click on it closes it
//          back    the element that has the focus once it closes (else what had it before): the text box an emoji went into
//          stay    something is being typed in it: it stays when the window changes its size (and finds its place again), when
//                  another window comes to the front, and when what is scrolled doesn't take its button along
//          fill    (openPop) its element fills it and scrolls by itself: a search box that stays on top, a list, a line at the bottom
//          onclose()   it closed, whatever way
// openPop(at, make, o) is the same for anything that isn't a list of entries
// On a phone the same menu is a sheet at the bottom of the screen: bigger rows, a submenu slides over it with a way
// back, and it closes with a drag down, a tap beside it or the back gesture. Nothing to do for that where it is opened.
// Keys: ↑ ↓ (and ← → in a row of tiles or emoji), Home, End, letters jump to an entry, → or Enter opens a submenu,
// ← or Esc goes back. A mouse on its way to a submenu may cross other entries without closing it.
// One menu is open at a time.
export let menuEl = null; // the open menu or pop-up, or null
export let menuOwner = null; // the row it is about
export let menuShift = false; // the last entry was Shift+clicked (Delete message: no "are you sure?")
let levels = []; // the open menu and its submenus: {el, list, items, o, up, row, ...}
let sheet = null; // the <dialog> of a phone's sheet
let openBtn = null, shutBy = null, clickBtn = null; // the button that opened it; that closed it just now; whose click is being handled
let backTo = null, onclose = null, openedAt = 0;
export const menuJustOpened = () => !!menuEl && Date.now() - openedAt < 600; // (a long press already opened one: its contextmenu event is late)
// a menu becomes a sheet on a phone: a touch screen that is narrow
export const menuAsSheet = () => isTouch && innerWidth <= 680;

function opened(el, at, o) {
  menuEl = el; openedAt = Date.now(); onclose = o.onclose || null;
  openBtn = o.btn || (at && at.nodeType === 1 ? at : clickBtn);
  if (openBtn) openBtn.setAttribute("aria-expanded", "true");
  if (o.owner) { menuOwner = o.owner; menuOwner.classList.add("menu-open"); }
}

export function closeMenu() {
  if (!menuEl) return;
  const el = menuEl, all = levels, dlg = sheet, to = spotOf(backTo), cb = onclose, a = document.activeElement;
  if (menuOwner) menuOwner.classList.remove("menu-open");
  if (openBtn) openBtn.setAttribute("aria-expanded", "false");
  menuEl = null; menuOwner = null; openBtn = null; onclose = null; backTo = null; levels = []; sheet = null;
  clearTimeout(hoverT);
  const inside = dlg ? !a || a === document.body || dlg.contains(a) : all.length ? all.some((lv) => lv.el.contains(a)) : el.contains(a);
  if (dlg) { dlg._off(); if (dlg.open) dlg.close(); dlg.remove(); } else for (const x of all.length ? all.map((lv) => lv.el).reverse() : [el]) motion.out(x);
  // the focus goes back where it was, so a dialog an entry opens can hand it back too (not into a text box on a touch screen: the keyboard would jump up)
  if (inside && to && to.isConnected && !(isTouch && to.matches("textarea, input"))) goBack(() => to.focus({ preventScroll: true }));
  if (cb) cb();
}
const inMenu = (node) => !!menuEl && (menuEl.contains(node) || levels.some((lv) => lv.el.contains(node)));
// the open menu again, from its items: something it shows has changed (a role was given, someone else moved a channel).
// Not what openPop shows: the words typed in it and the focus would be gone
export function redrawMenu() { for (const lv of levels) if (!lv.o.pop) lv.redraw(); }

export function openMenu(at, items, o = {}) {
  closeMenu();
  const back = document.activeElement, keys = byKeys();
  const lv = level(items, o, null, null);
  if (menuAsSheet()) {
    if (back && back.blur && back !== document.body) back.blur(); // (the phone's keyboard goes first)
    sheet = mkEl("dialog", { class: "ctx mn-sheet", "aria-label": lv.el.getAttribute("aria-label") }, mkEl("div", { class: "mn-grab", "aria-hidden": "true" }), lv.el);
    if (o.kind) sheet.dataset.kind = o.kind;
    lv.el.classList.remove("ctx");
    sheet.oncancel = (e) => { e.preventDefault(); if (levels.length > 1) closeFrom(levels.length - 1); else closeMenu(); };
    sheet.onclose = () => { if (sheet && !sheet.open) closeMenu(); };
    // a tap beside it (one that began there: the finger of the long press that opened it may still be down)
    let beside = false, touched = false;
    // (that finger lifting is no click on what came up under it)
    sheet.addEventListener("pointerdown", () => { touched = true; }, true);
    sheet.addEventListener("click", (e) => { if (!touched && e.detail) { e.preventDefault(); e.stopPropagation(); } }, true);
    const off = (e) => { const r = sheet.getBoundingClientRect(); return e.target === sheet && (e.clientY < r.top || e.clientX < r.left || e.clientX > r.right); };
    sheet.onpointerdown = (e) => { beside = off(e); };
    sheet.onclick = (e) => { if (beside && off(e)) closeMenu(); beside = false; };
    dragDown(sheet, closeMenu);
    document.body.append(sheet);
    sheet.showModal();
    sheet._off = aboveKeys(sheet); cameUp();
    levels = [lv];
    opened(sheet, spotOf(at), o);
    backTo = o.back || back;
    if (o.pop) land(lv); else lv.el.focus({ preventScroll: true });
  } else {
    floatHost().append(lv.el);
    lv.at = at;
    placeFloat(lv.el, spotOf(at), o);
    levels = [lv];
    opened(lv.el, spotOf(at), o);
    backTo = o.back || back;
    land(lv, keys);
  }
  showPicked(lv); fade(lv);
  return lv;
}
// a long list opens where its chosen entry is (a time, a language), or the one nearest to it; the keys start there too
const pickedOf = (lv) => (lv.list.scrollHeight > lv.list.clientHeight + 4 && (lv.list.querySelector(".mn-i.on") || lv.list.querySelector(".mn-i.near"))) || null;
const showPicked = (lv) => { const on = pickedOf(lv); if (on) lv.list.scrollTop = on.offsetTop - lv.list.offsetTop - lv.list.clientHeight / 2 + on.offsetHeight / 2; };
// anything else that floats by a button and closes like a menu (a sheet on a phone): a month to pick a day from, a list
// with a search box. make(lv) gives back the element; lv.close() closes it; focus: (lv) => where the focus goes (else its
// first text box): look for it in lv.el, one that just closed may still be fading out. The keys are its own: only Esc closes it.
export const openPop = (at, make, o = {}) => openMenu(at, [{ el: make }], { ...o, pop: true });
// where the focus starts: the search box, the first entry when the keyboard opened it, else the menu itself (nothing marked)
function land(lv, keys) {
  if (lv.o.pop) { const f = (lv.o.focus && lv.o.focus(lv)) || (!isTouch && lv.list.querySelector("input:not(:disabled), textarea")); return (f || lv.el).focus({ preventScroll: true }); }
  if (lv.find && !isTouch) return lv.find.focus({ preventScroll: true });
  const first = keys && (pickedOf(lv) || stops(lv.list)[0]);
  if (first) mark(lv, first); else lv.el.focus({ preventScroll: true });
  return null;
}

// ---- one list: the menu itself or a submenu
function level(items, o, up, row) {
  const head = () => (typeof o.head === "function" ? o.head() : o.head) || null, h0 = head();
  const el = mkEl("div", { class: "mn ctx" + (up ? " ctx-sub" : "") + (o.wide ? " wide" : "") + (o.pop ? " mn-pop" : "") + (o.fill ? " mn-fill" : "") + (o.cls ? " " + o.cls : ""), role: o.pop ? "dialog" : "menu", tabindex: "-1", "aria-label": o.label || (h0 && h0.title) || "Menu" });
  if (o.kind) el.dataset.kind = o.kind;
  const lv = { el, items, o, up, row, at: null, data: [], q: "", hot: null, find: null, list: mkEl("div", { class: "mn-list" }), depth: up ? up.depth + 1 : 0 };
  lv.close = (shift = false) => { menuShift = shift; closeMenu(); };
  lv.sub = (b, it, focus) => openSub(lv, b, it, focus);
  lv.grown = (h, box) => { // a part opened: the menu stays on screen, the part comes into view
    closeFrom(lv.depth + 1); settle(lv);
    if (box.hidden) return;
    const m = lv.list.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (b.bottom > m.bottom) lv.list.scrollTop += Math.min(b.bottom - m.bottom, b.top - m.top - h.offsetHeight - 4);
  };
  lv.redraw = () => { if (levels.includes(lv)) { fill(lv, head); settle(lv); } };
  lv.list.addEventListener("scroll", () => fade(lv), { passive: true });
  el.addEventListener("keydown", (e) => menuKey(e, lv));
  el.addEventListener("pointermove", (e) => { if (e.pointerType !== "touch") hover(e, lv); });
  el.addEventListener("pointerleave", () => { if (lv.hot && !levels[lv.depth + 1]) lv.hot = null; clearTimeout(hoverT); });
  el.addEventListener("contextmenu", (e) => { if (!e.target.closest("input")) e.preventDefault(); });
  if (o.search) {
    lv.find = mkEl("input", { type: "text", class: "mn-q", placeholder: o.search === true ? "Search" : o.search, "aria-label": o.search === true ? "Search this menu" : o.search, autocomplete: "off", spellcheck: "false", enterkeyhint: "go" });
    lv.find.oninput = () => { lv.q = lv.find.value; closeFrom(lv.depth + 1); paint(lv, head, lv.data); lv.list.scrollTop = 0; fade(lv); };
  }
  fill(lv, head);
  return lv;
}
const entryOf = (it) => it && it !== "-" && it.label && (it.run || it.sub || it.set);
const flat = (items) => items.flatMap((it) => (!it || it === "-" ? [] : it.fold ? flat(it.items) : it.tiles ? flat(it.tiles) : [it]));
const foldText = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
function found(items, q) {
  const words = foldText(q).split(/\s+/).filter(Boolean);
  const hits = flat(items).filter((it) => entryOf(it) && words.every((w) => foldText(it.label + " " + (it.hint || "") + " " + (it.value || "")).includes(w)));
  return hits.length ? hits : [{ note: "Nothing matches" }];
}
function fill(lv, head) {
  const spot = () => { const a = document.activeElement; return lv.list.contains(a) ? { i: stops(lv.list).indexOf(a), id: a.dataset.id, top: lv.list.scrollTop } : null; }, was = spot();
  const back = (was) => {
    if (!was) return;
    lv.list.scrollTop = was.top;
    const now = stops(lv.list), to = (was.id && now.find((b) => b.dataset.id === was.id)) || now[Math.min(was.i, now.length - 1)];
    if (to) to.focus({ preventScroll: true }); else lv.el.focus({ preventScroll: true });
  };
  let items = typeof lv.items === "function" ? lv.items() : lv.items;
  if (items && typeof items.then === "function") {
    items.then((r) => r || [], (e) => { console.error(e); return [{ note: "This didn't load. Try again in a moment.", icon: "warn", tone: "bad" }]; }).then((r) => { lv.data = r; if (levels.includes(lv)) { const at = spot(); paint(lv, head, r); place(lv); back(at); } });
    if (lv.data.length) return; // (drawn again: what it had stays until the new list is there)
    items = [{ el: () => mkEl("div", { class: "mn-wait", role: "status", "aria-label": "Loading" }, ...[70, 52, 62].map((w) => mkEl("i", { style: `width:${w}%` }))) }];
  }
  lv.data = items;
  paint(lv, head, items);
  back(was);
}
function paint(lv, head, items) {
  const list = items.filter(Boolean), rows = drawRows(lv.q.trim() ? found(list, lv.q) : list, lv);
  lv.list.replaceChildren(...rows);
  lv.list.classList.toggle("plain", !lv.list.querySelector(".mn-ico:not(.none)")); // no icons at all: no empty column for them
  const h = head(), tops = [];
  if (lv.up && sheet) tops.push(menuBack(lv, h));
  else if (h) tops.push(menuHead(h, lv));
  if (lv.find && !lv.find.isConnected) lv.findBox = mkEl("div", { class: "mn-find" }, icon("search"), lv.find);
  if (lv.find) tops.push(lv.findBox);
  // (the search box stays where it is: taking it out would lose the focus and the cursor)
  for (const n of [...lv.el.children]) if (n !== lv.findBox && n !== lv.list) n.remove();
  if (lv.list.parentNode !== lv.el) lv.el.append(...tops, lv.list);
  else for (const t of tops) if (t !== lv.findBox) lv.el.prepend(t);
  emojify(lv.el);
  // a submenu that is open belongs to the entry with the same name now
  const sub = levels[lv.depth + 1];
  if (sub && sub.row && !sub.row.isConnected) {
    const r = [...lv.list.querySelectorAll("button")].find((b) => b._sub && (b._sub.id || b._sub.label) === (sub.row._sub.id || sub.row._sub.label));
    if (r) { sub.row = r; r.setAttribute("aria-expanded", "true"); if (!sheet) sub.items = r._sub.sub; } else closeFrom(lv.depth + 1);
  }
}
// a sheet's submenu: the way back on its top
const menuBack = (lv, h) => mkEl("div", { class: "mn-head back" }, mkEl("button", { type: "button", tabindex: "-1", class: "icon-btn mn-hd-b", ico: "back", title: "Back", "aria-label": "Back", onclick: () => closeFrom(lv.depth) }),
  mkEl("span", { class: "mn-hd-text" }, mkEl("span", { class: "mn-hd-t", text: (h && h.title) || lv.el.getAttribute("aria-label") }), h && h.sub && mkEl("span", { class: "mn-hd-s", text: h.sub })));
const fade = (lv) => moreMarks(lv.list);
function settle(lv) { // its height changed: still on screen
  if (!sheet) { const r = lv.el.getBoundingClientRect(); if (r.bottom > innerHeight - 8) lv.el.style.top = Math.max(8, innerHeight - r.height - 8) + "px"; }
  fade(lv);
}

// ---- submenus
let hoverT = 0;
function closeFrom(depth) {
  for (const lv of levels.splice(depth).reverse()) {
    const had = lv.el.contains(document.activeElement);
    if (lv.row) lv.row.setAttribute("aria-expanded", "false");
    if (sheet) { cameUp(); lv.el.remove(); lv.up.el.hidden = false; motion.in(lv.up.el, "from-left"); if (had) lv.up.el.focus({ preventScroll: true }); } else { if (had && lv.row && lv.row.isConnected) lv.row.focus({ preventScroll: true }); motion.out(lv.el); }
  }
}
function openSub(up, b, it, focus) {
  clearTimeout(hoverT);
  const now = levels[up.depth + 1];
  if (now && now.row === b) { if (focus) land(now, true); return; }
  closeFrom(up.depth + 1);
  const lv = level(it.sub, { label: it.label, head: sheet ? { title: it.label } : it.subHead, search: it.search, wide: it.wide }, up, b);
  if (sheet) {
    lv.el.classList.remove("ctx", "ctx-sub"); cameUp();
    up.el.hidden = true;
    up.el.after(lv.el);
    motion.in(lv.el, "from-right");
  } else floatHost().append(lv.el);
  levels.push(lv);
  b.setAttribute("aria-expanded", "true");
  place(lv); showPicked(lv);
  if (sheet) lv.el.focus({ preventScroll: true }); else if (focus) land(lv, true);
}
function place(lv) {
  if (sheet) return fade(lv);
  if (!lv.up) {
    let at = spotOf(lv.at);
    if (at && at.getClientRects && !at.getClientRects().length) { const r = lv.el.getBoundingClientRect(); at = { x: r.left, y: r.top }; } // (its button is gone: where it was)
    placeFloat(lv.el, at, lv.o);
    return fade(lv);
  }
  const p = lv.up.el.getBoundingClientRect(), r = lv.row.getBoundingClientRect();
  placeFloat(lv.el, { left: p.left, right: p.right, top: r.top - 7, bottom: r.bottom + 7, width: p.width, height: r.height + 14 }, { side: "right", gap: 2 });
  return fade(lv);
}
// the mouse over an entry: its submenu opens after a moment; another entry closes the open one, unless the mouse is on
// its way there. While the keyboard was used last, a mouse that only lies there marks nothing.
function hover(e, lv) {
  const row = e.target.closest ? e.target.closest(".mn-i, .mn-x, .mn-tile, .mn-fold, .mn-e, .mn-segb, .mn-sws, .mn-slide, .mn-head button") : null;
  if (e.movementX || e.movementY) { delete lv.el.dataset.keys; const a = document.activeElement; if (a !== row && lv.list.contains(a) && !a.matches("input")) lv.el.focus({ preventScroll: true }); }
  const sub = levels[lv.depth + 1], p = { x: e.clientX, y: e.clientY };
  if (sub && row === sub.row) { sub.from = p; clearTimeout(hoverT); lv.hot = row; return; }
  if (row === lv.hot && !sub) return;
  const go = () => {
    clearTimeout(hoverT);
    if (sub && levels.includes(sub)) closeFrom(lv.depth + 1);
    if (row && row._sub && row.isConnected && !row.classList.contains("off")) hoverT = setTimeout(() => { if (levels.includes(lv) && row.isConnected) openSub(lv, row, row._sub, false); }, 90);
  };
  lv.hot = row;
  if (!sub) return go();
  clearTimeout(hoverT);
  if (sub.from && headingTo(p, sub.from, sub.el.getBoundingClientRect())) hoverT = setTimeout(go, 260); else go();
}

// ---- keys
const stops = (box) => (box ? [...box.querySelectorAll("button, input")].filter((b) => !b.disabled && b.offsetParent !== null) : []);
function mark(lv, b) { lv.el.dataset.keys = "1"; b.focus({ preventScroll: true }); b.scrollIntoView({ block: "nearest" }); }
// the next stop that way, by where things are on screen (rows, tiles, emoji in a grid: all the same)
function nextStop(lv, from, key) {
  const all = stops(lv.el).filter((b) => b !== lv.find), r = from.getBoundingClientRect(), down = key === "ArrowDown", x = r.left + r.width / 2;
  const side = key === "ArrowLeft" || key === "ArrowRight";
  let best = null, score = Infinity;
  for (const b of all) {
    if (b === from) continue;
    const q = b.getBoundingClientRect(), bx = q.left + q.width / 2;
    const line = Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) > Math.min(r.height, q.height) / 2;
    if (side) {
      const d = key === "ArrowRight" ? bx - x : x - bx;
      if (line && d > 0 && d < score) { score = d; best = b; }
    } else if (!line) {
      const d = down ? q.top - r.bottom : r.top - q.bottom;
      if (d < -r.height / 2) continue;
      const sc = Math.max(0, d) * 1000 + Math.abs(bx - x);
      if (sc < score) { score = sc; best = b; }
    }
  }
  if (best || side) return best;
  return down ? all[0] : all[all.length - 1]; // round again
}
// Tab goes round in a pop-up (what is behind it is not what comes next)
export function tabRound(e, el) {
  const all = [...el.querySelectorAll("button, input, select, textarea, a[href], video, [tabindex]")].filter((b) => !b.disabled && b.tabIndex >= 0 && b.offsetParent !== null), a = document.activeElement;
  const to = e.shiftKey ? (a === all[0] || !all.includes(a)) && all[all.length - 1] : a === all[all.length - 1] && all[0];
  if (to) { e.preventDefault(); to.focus({ preventScroll: true }); }
}
let typed = "", typedAt = 0;
function typeTo(lv, ch) {
  const t = Date.now(); typed = t - typedAt > 800 ? ch : typed + ch; typedAt = t;
  const all = stops(lv.list).filter((b) => b.matches(".mn-i, .mn-tile, .mn-fold")), i = all.indexOf(document.activeElement), w = foldText(typed);
  const from = i < 0 ? 0 : typed.length > 1 ? i : i + 1, order = [...all.slice(from), ...all.slice(0, from)];
  const says = (b) => foldText(b.getAttribute("aria-label") || (b.querySelector(".mn-t, .mn-tt") || b).textContent);
  const hit = order.find((b) => says(b).startsWith(w)) || order.find((b) => says(b).split(/[\s(#@]+/).some((x) => x.startsWith(w)));
  if (hit) mark(lv, hit);
}
function menuKey(e, lv) {
  if (e.defaultPrevented) return;
  e.stopPropagation(); // the menu's keys are its own, not the page's shortcuts
  if (e.isComposing || e.keyCode === 229) return; // (the key belongs to what is being written)
  if (lv.o.pop) { if (e.key === "Escape") { e.preventDefault(); closeMenu(); } else if (e.key === "Tab" && !e.ctrlKey && !e.altKey) tabRound(e, lv.el); return; }
  if (e.key === "Enter" && e.repeat) return e.preventDefault(); // (still held from opening it)
  const a = document.activeElement, here = stops(lv.el).includes(a) && a !== lv.find ? a : null, typing = a === lv.find;
  const k = e.key === "Tab" ? (e.shiftKey ? "ArrowUp" : "ArrowDown") : e.key;
  if (e.key !== "Tab" && (e.ctrlKey || e.metaKey || e.altKey)) return;
  if (k === "Escape") {
    e.preventDefault();
    if (typing && lv.q) { lv.find.value = ""; lv.find.oninput(); return; }
    if (lv.depth) closeFrom(lv.depth); else closeMenu();
    return;
  }
  if (typing && k === "Enter") { e.preventDefault(); const b = lv.q.trim() && stops(lv.list)[0]; if (b) b.click(); return; }
  if (typing && !["ArrowDown", "ArrowUp"].includes(k)) return;
  if (["ArrowDown", "ArrowUp", "Home", "End"].includes(k)) {
    e.preventDefault();
    closeFrom(lv.depth + 1); // (a submenu the mouse had opened)
    const all = stops(lv.list), from = here || (lv.hot && lv.hot.isConnected && !typing ? lv.hot : null);
    if (k === "ArrowUp" && lv.find && from && from === all[0]) return lv.find.focus();
    const to = !from && !typing && k.startsWith("Arrow") && pickedOf(lv) ? pickedOf(lv) : k === "Home" || (!from && k === "ArrowDown") ? all[0] : k === "End" || !from ? all[all.length - 1] : nextStop(lv, from, k);
    if (to) { lv.hot = null; mark(lv, to); }
    return;
  }
  if (k === "ArrowRight" || k === "ArrowLeft") {
    if (here && here.matches("input")) return; // a slider moves
    e.preventDefault();
    const from = here || lv.hot;
    if (from && k === "ArrowRight" && from._sub) return openSub(lv, from, from._sub, true);
    if (from && from._fold) return from._fold(k === "ArrowRight");
    const to = from && nextStop(lv, from, k);
    if (to) return mark(lv, to);
    const part = from && k === "ArrowLeft" && from.closest(".mn-fold-in"), h = part && part.previousElementSibling;
    if (h && h._fold) { h._fold(false); return mark(lv, h); }
    if (k === "ArrowLeft" && lv.depth) closeFrom(lv.depth);
    return;
  }
  if (e.key.length === 1 && !(e.key === " " && Date.now() - typedAt > 800)) {
    if (lv.find) { lv.find.focus(); return; } // (the letter lands in it)
    e.preventDefault();
    typeTo(lv, e.key);
  }
}

// ---- what closes a menu, for the whole page (called once from boot)
// A second click on the button that opened a menu only closes it: closing happens on pointerdown, before the button's
// click, so that button is remembered (shutBy) and its click goes no further.
export function wireMenuEngine() {
  document.addEventListener("pointerdown", (e) => {
    shutBy = null;
    if (!menuEl || inMenu(e.target)) return;
    if (openBtn && openBtn.contains(e.target)) shutBy = openBtn;
    closeMenu();
  }, true);
  document.addEventListener("click", (e) => {
    const b = e.target.closest ? e.target.closest("button, [role=button]") : null, shut = b && (b === shutBy || (menuEl && b === openBtn));
    shutBy = null;
    if (shut) { e.preventDefault(); e.stopPropagation(); closeMenu(); return; }
    clickBtn = b;
    setTimeout(() => { if (clickBtn === b) clickBtn = null; }); // only menus opened by this click itself
  }, true);
  document.addEventListener("keydown", (e) => { shutBy = null; if (e.key === "Escape" && menuEl && !sheet) { e.preventDefault(); closeMenu(); } });
  let placeT = 0;
  addEventListener("resize", () => {
    const lv = levels[0], again = () => { if (levels.includes(lv)) place(lv); };
    if (sheet || !lv) return;
    if (!lv.o.stay) return closeMenu();
    closeFrom(1); requestAnimationFrame(again); clearTimeout(placeT); placeT = setTimeout(again, 150); // (what it belongs to finds its own new place a little later)
  });
  // another window came to the front, or a click went into a frame (a plugin, a video): that one closes every menu
  addEventListener("blur", () => {
    const lv = levels[0];
    if (sheet || !lv) return;
    if (!lv.o.stay) return closeMenu();
    setTimeout(() => { if (levels.includes(lv) && document.activeElement && document.activeElement.tagName === "IFRAME") closeMenu(); });
  });
  // scrolling what is behind it closes it; a chat that moves by itself (a new message) doesn't
  document.addEventListener("wheel", (e) => { const lv = levels[0]; if (lv && !sheet && !inMenu(e.target) && !(lv.o.stay && !takesAlong(e.target, lv.at))) closeMenu(); }, { capture: true, passive: true });
}
// does the wheel over node move at, what a menu belongs to? (of a point nobody knows)
function takesAlong(node, at) {
  if (!at || !at.getBoundingClientRect) return true;
  for (let n = node; n && n !== document.body && at.nodeType; n = n.parentElement) if (n.contains(at) && n.scrollHeight > n.clientHeight && /auto|scroll/.test(getComputedStyle(n).overflowY)) return true;
  return false;
}
