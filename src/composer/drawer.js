import { $ } from "../core/constants.js";
import { isTouch, toast } from "../core/helpers.js";
import { mkEl } from "../kit/el.js";
import { floatHost, goBack } from "../kit/float.js";
import { closeMenu, menuEl, openMenu } from "../kit/menu.js";
import { cbLayNorm, prefs } from "../settings/prefs.js";
import { openUserSettings } from "../settings/page.js";
import { setChat } from "../settings/chatbox.js";
import { BOX, picksDraw } from "./boxes.js";

// ---- composer drawer: the message box's buttons in a bar and a ^ drawer (like the Windows tray's hidden icons)
// The buttons right of the text are slots (CB_SLOTS, plus the plugins' pinned buttons); 📎 attach and Send are not and
// stay where they are. Each slot sits either in the bar (in sight, left to right after the ^) or in the drawer: a small
// grid of icons that opens above the ^ and closes on an outside click, Esc, Tab away or after a pick. The layout is
// mine and syncs with the account: prefs.chat.cbLay (format: cbLayNorm), "" = CB_LAY_DEF. A slot the string doesn't
// name goes to its default side (a built-in one: CB_LAY_DEF's, at the end; a plugin's: the end of the drawer). An id
// whose button isn't there now (plugin removed, or not running in this server) stays in the string but shows nowhere,
// so it gets its place back when it returns. The thread panel's box follows the same layout (it has no plugin slots).
// Whether a button shows at all is decided as before: switched off in Settings → Chat box (cb-no-*, CB_SW) or hidden by
// its own code ([hidden]: nowhere to send a voice message, no plugin entries) = in neither place.
// Narrow box: the bar keeps what fits while the text keeps CB_TA_MIN px (at most half the box); the rest spill, the
// bar's last first and one that is on last, into the drawer's top row (.cb-dr-spill), without touching cbLay.
// The buttons are the real ones, moved between the box and the drawer: ids, handlers and state (on / busy /
// aria-pressed, the ⏱ and ⏰ texts) go with them. The ^ gets a dot while a button in the drawer is on, so nothing is on
// unseen, and its tooltip names it. A menu or picker a drawer button opens starts at the ^ (cbAnchor).
// Measured (cbFit) on resize (ResizeObserver), whenever a button comes, goes or changes (MutationObserver on the box
// and the drawer), and after Chat box settings (applyChat).
// Customising, here and in Settings → Chat box (cbLayEditor): drag (mouse: 6 px; touch: hold 350 ms) with a drop
// line; right-click, Shift+F10 or the menu key (touch: hold and let go) → Move to the bar / the drawer, left, right;
// Ctrl+Shift+arrows do the same (← → move, ↑ into the drawer, ↓ into the bar). In the open drawer arrows move the focus.
export const CB_SLOTS = { // slot id → [main box button id, thread box button id, name, icon ("": its own text), its name under the icon in the drawer]
  voice: ["voiceBtn", "tVoiceBtn", "Voice message", "mic", "Voice"],
  gif: ["gifBtn", "tGifBtn", "GIF", ""],
  emoji: ["emojiBtn", "tEmojiBtn", "Emoji", "smile"],
  poll: ["pollBtn", "tPollBtn", "Poll", "poll"],
  event: ["eventBtn", "tEventBtn", "Event", "calendar"],
  check: ["checklistBtn", "tChecklistBtn", "Checklist", "checklist"],
  dis: ["disappearBtn", "tDisappearBtn", "Disappearing message", "timer", "Disappearing"],
  later: ["laterBtn", "tLaterBtn", "Send later", "alarm"],
  vid: ["vmsgBtn", "tVmsgBtn", "Video message", "camera", "Video"],
  sheet: ["sheetBtn", "tSheetBtn", "Table or formula", "sigma", "Table"],
  board: ["wbBtn", "tWbBtn", "Whiteboard", "easel"],
  time: ["timeBtn", "tTimeBtn", "Time", "clock"],
  effect: ["effectBtn", "tEffectBtn", "Message effect", "party", "Effect"],
  fmt: ["previewBtn", "tPreviewBtn", "Formatting preview", "eye", "Preview"],
  plugins: ["plComposerBtn", "", "Plugins", "puzzle"],
};
export const CB_SW = { gif: "bGif", emoji: "bEmoji", poll: "bPoll", check: "bCheck", fmt: "bFmt" }; // the Chat box switch that turns a slot off
export const CB_LAY_DEF = { bar: ["voice", "gif", "emoji"], dr: ["vid", "poll", "event", "check", "sheet", "board", "time", "effect", "dis", "later", "fmt", "plugins"] };
const CB_TA_MIN = { main: 240, thread: 170 };
export const CB_FIT = { main: { w: -1, due: false, ui: null, drag: null }, thread: { w: -1, due: false, ui: null, drag: null } };
const cbLayStr = (l) => l.bar.join(",") + "|" + l.dr.join(",");
// the layout as two lists of slot ids, with the built-in slots the string doesn't name on their default side
export function cbLay() {
  const [a, b] = (prefs.chat.cbLay || cbLayStr(CB_LAY_DEF)).split("|");
  const l = { bar: a ? a.split(",") : [], dr: b ? b.split(",") : [] };
  for (const side of ["bar", "dr"]) for (const id of CB_LAY_DEF[side]) if (!l.bar.includes(id) && !l.dr.includes(id)) l[side].push(id);
  return l;
}
function cbLaySave(l) {
  const v = cbLayNorm(cbLayStr(l));
  setChat("cbLay", v === cbLayStr(CB_LAY_DEF) ? "" : v); // the default stays "": a better default later reaches it
}
// slot id to side ("bar" | "dr"), before slot `before` (null: at the end). onScreen: the slot ids showing now, so a
// plugin slot the string doesn't name yet is written down where it shows (the drawer's end) before the move.
export function cbLayMove(id, side, before, onScreen = []) {
  const l = cbLay();
  for (const x of onScreen) if (!l.bar.includes(x) && !l.dr.includes(x)) l.dr.push(x);
  l.bar = l.bar.filter((x) => x !== id); l.dr = l.dr.filter((x) => x !== id);
  const list = l[side], i = before ? list.indexOf(before) : -1;
  if (i < 0) list.push(id); else list.splice(i, 0, id);
  cbLaySave(l);
}
const cbSlotOf = (b) => (b && b.dataset.slot) || "";
// the slot buttons box k has now, shown or not: slot id → button
export function cbSlotEls(k) {
  const m = new Map();
  for (const [id, d] of Object.entries(CB_SLOTS)) {
    const b = d[k === "thread" ? 1 : 0] && $(d[k === "thread" ? 1 : 0]);
    if (b) { b.dataset.slot = id; m.set(id, b); }
  }
  const { form } = BOX[k];
  if (form) for (const b of form.querySelectorAll(".pl-pin")) if (b.dataset.slot) m.set(b.dataset.slot, b); // (plComposerBtn)
  return m;
}
const cbShown = (b) => !!b && !b.hidden && getComputedStyle(b).display !== "none";
// on: ⏱ or ⏰ set, the formatting preview showing, a plugin at work (the AI writing: its Stop)
const cbAct = (b) => b.classList.contains("on") || b.classList.contains("busy") || b.getAttribute("aria-pressed") === "true";
export const cbName = (id, b) => (CB_SLOTS[id] ? CB_SLOTS[id][2] : (b && (b.getAttribute("aria-label") || b.title)) || "Plugin button");
// a menu or picker for button b opens from here: the ^ when b is in the drawer
export const cbAnchor = (b) => { const dr = b && b.closest && b.closest(".cb-drawer"); return (dr && dr._chev) || b; };
// els into parent in this order (after `after`, if given), moving only what is out of place
function cbPlace(parent, els, after = null) {
  let at = after ? after.nextSibling : parent.firstChild;
  for (const el of els) {
    if (el === at) { at = at.nextSibling; continue; }
    parent.insertBefore(el, at);
  }
}
export function cbFit(k) {
  const st = CB_FIT[k], ui = st.ui, { ta } = BOX[k], box = ta && ta.closest(".input-box");
  if (!box || !ui) return;
  const els = cbSlotEls(k), l = cbLay(), had = document.activeElement; // moving a button loses its focus: given back below
  for (const [id, b] of els) { cbWireSlot(k, b); b.dataset.short = (CB_SLOTS[id] || [])[4] || cbName(id, b); }
  const bar = l.bar.filter((id) => els.has(id)), dr = l.dr.filter((id) => els.has(id));
  for (const id of els.keys()) if (!bar.includes(id) && !dr.includes(id)) dr.push(id); // a plugin slot not placed yet: the drawer's end
  const barEls = bar.map((id) => els.get(id));
  cbPlace(ui.bar, barEls, ui.chev);
  cbPlace(ui.grid, dr.map((id) => els.get(id)));
  // a narrow box: spill from the bar into the drawer's top row until the text has its room
  const out = [];
  if (box.clientWidth) {
    const fits = () => {
      const row = [...box.children].filter((c) => c !== ta && (c.tagName === "BUTTON" || c === ui.bar) && cbShown(c));
      if (!row.length) return true;
      // the thread box under 420 px puts the text on its own row (style.css): then only the buttons' row must fit
      if (ta.offsetTop + ta.offsetHeight <= row[0].offsetTop + 1)
        return row.every((c) => c.offsetTop === row[0].offsetTop) && ui.bar.getBoundingClientRect().right <= box.getBoundingClientRect().right + 1;
      return ta.getBoundingClientRect().width >= Math.min(CB_TA_MIN[k], box.clientWidth * 0.5);
    };
    const can = barEls.filter(cbShown).reverse().sort((a, b) => cbAct(a) - cbAct(b)); // the last first, one that is on last
    if (!fits()) for (const b of can) { ui.spill.append(b); out.push(b); if (fits()) break; }
    st.w = box.clientWidth;
  } else st.w = -1; // not shown (the thread pane closed): again when it is
  cbPlace(ui.spill, barEls.filter((b) => out.includes(b)));
  // the ^: there while any slot shows; a dot while one in the drawer is on
  const inDr = cbDrBtns(ui), any = inDr.length > 0 || barEls.some(cbShown);
  ui.chev.hidden = !any;
  const on = inDr.filter(cbAct), names = (list) => list.map((b) => cbName(cbSlotOf(b), b)).join(", ");
  ui.chev.classList.toggle("on", on.length > 0);
  ui.chev.title = (inDr.length ? "More: " + names(inDr) : "More buttons (empty: drag buttons here to tuck them away)") + (on.length ? ". On now: " + names(on) : "");
  ui.chev.setAttribute("aria-label", "More message box buttons" + (on.length ? `, ${on.length} on: ${names(on)}` : ""));
  ui.dr.style.setProperty("--cols", String(Math.max(1, inDr.length <= 4 ? inDr.length : inDr.length <= 6 || inDr.length === 9 ? 3 : 4)));
  ui.empty.hidden = inDr.length > 0;
  if (!any && !ui.dr.hidden) cbDrawerShow(k, false);
  if (!ui.dr.hidden) cbDrawerPlace(k);
  // the focused button just went into the closed drawer: the ^ instead; otherwise it keeps the focus
  if (had && ui.dr.hidden && ui.dr.contains(had) && !ui.chev.hidden) ui.chev.focus({ preventScroll: true });
  else if (had && had !== document.activeElement && had.isConnected && cbShown(had) && (!document.activeElement || document.activeElement === document.body)) had.focus({ preventScroll: true });
  if (st.mo) st.mo.takeRecords(); // our own changes don't ask for another round
  picksDraw(k); // (a button that shows what was picked went behind the ^, or came back)
}
export function cbFitSoon(k) { // once per batch of changes, before the next paint (a microtask, not a frame: no flash)
  const st = CB_FIT[k];
  if (st.due) return;
  st.due = true;
  queueMicrotask(() => { st.due = false; cbFit(k); });
}
const cbDrBtns = (ui) => [...ui.spill.children, ...ui.grid.children].filter(cbShown);
const cbOnScreen = (k) => { const ui = CB_FIT[k].ui; return [...ui.bar.children, ...ui.spill.children, ...ui.grid.children].map(cbSlotOf).filter(Boolean); };
// ---- the drawer itself
export function cbDrawerShow(k, open, focus = false) {
  const ui = CB_FIT[k].ui;
  if (!ui) return;
  if (open === !ui.dr.hidden) { if (open && focus) cbDrawerFocus(k, 0); return; }
  if (open) { const o = k === "main" ? "thread" : "main"; cbDrawerShow(o, false); }
  ui.dr.hidden = !open;
  ui.chev.setAttribute("aria-expanded", String(open));
  ui.chev.classList.toggle("open", open);
  if (open) { cbDrawerPlace(k); if (focus) cbDrawerFocus(k, 0); }
  else if (ui.dr.contains(document.activeElement)) ui.chev.focus({ preventScroll: true });
}
// above the message box, centred on the ^ (the thread box may have the text on a row of its own above it), in the form
function cbDrawerPlace(k) {
  const ui = CB_FIT[k].ui, form = ui.dr.parentNode, box = ui.bar.parentNode;
  if (ui.chev.hidden || !form || !box) return;
  const fr = form.getBoundingClientRect(), cr = ui.chev.getBoundingClientRect(), br = box.getBoundingClientRect(), w = ui.dr.offsetWidth;
  ui.dr.style.left = Math.round(Math.max(4, Math.min(cr.left + cr.width / 2 - w / 2 - fr.left, fr.width - w - 4))) + "px";
  ui.dr.style.bottom = Math.round(fr.bottom - Math.min(cr.top, br.top) + 6) + "px";
}
function cbDrawerFocus(k, i) {
  const l = cbDrBtns(CB_FIT[k].ui);
  if (l.length) l[Math.max(0, Math.min(l.length - 1, i < 0 ? l.length + i : i))].focus({ preventScroll: true });
}
// arrows in the open drawer: by where the icons are (the spilled row and the grid may have different lengths)
function cbDrawerKeys(e, k) {
  const ui = CB_FIT[k].ui;
  if (e.ctrlKey || e.metaKey || e.altKey) return; // Ctrl+Shift+arrows: cbSlotKeys
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cbDrawerShow(k, false); ui.chev.focus({ preventScroll: true }); return; }
  const l = cbDrBtns(ui), i = l.indexOf(document.activeElement);
  if (i < 0 || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
  e.preventDefault();
  if (e.key === "Home") return l[0].focus();
  if (e.key === "End") return l[l.length - 1].focus();
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") return l[(i + (e.key === "ArrowLeft" ? -1 : 1) + l.length) % l.length].focus();
  const r = l[i].getBoundingClientRect(), cx = r.left + r.width / 2, down = e.key === "ArrowDown";
  let best = null, bd = Infinity;
  for (const b of l) {
    const q = b.getBoundingClientRect();
    if (down ? q.top < r.bottom - 2 : q.bottom > r.top + 2) continue;
    const dd = Math.abs(down ? q.top - r.bottom : r.top - q.bottom) * 1000 + Math.abs(q.left + q.width / 2 - cx);
    if (dd < bd) { bd = dd; best = b; }
  }
  if (best) best.focus();
  else if (down) { cbDrawerShow(k, false); ui.chev.focus({ preventScroll: true }); } // below the last row: the ^
}
// ---- moving a slot without dragging (its menu, Ctrl+Shift+arrows)
const cbSideOf = (k, b) => (CB_FIT[k].ui.grid.contains(b) ? "dr" : "bar");
function cbSideList(k, side) {
  const ui = CB_FIT[k].ui;
  return (side === "dr" ? [...ui.grid.children] : [...ui.bar.children, ...ui.spill.children].filter((b) => b !== ui.chev)).filter(cbShown);
}
// how: "left" | "right" | "bar" (to the bar's start, next to the ^) | "dr" (to the drawer's end)
function cbMoveSlot(k, b, how) {
  const id = cbSlotOf(b), side = cbSideOf(k, b), list = cbSideList(k, side), i = list.indexOf(b);
  let to = side, before = null;
  if (how === "left") { if (i <= 0) return; before = cbSlotOf(list[i - 1]); }
  else if (how === "right") { if (i < 0 || i >= list.length - 1) return; before = list[i + 2] ? cbSlotOf(list[i + 2]) : null; }
  else if (how === side) return;
  else { to = how; before = how === "bar" ? cbSlotOf(cbSideList(k, "bar")[0]) || null : null; }
  cbLayMove(id, to, before, cbOnScreen(k));
  cbFit("main"); cbFit("thread");
  if (how === "bar" || how === "dr") toast(`${cbName(id, b)}: ${how === "bar" ? "in the bar" : "in the drawer (the ^ button)"}`);
  if (CB_FIT[k].ui.dr.contains(b)) cbDrawerShow(k, true); else cbDrawerShow(k, false);
  if (cbShown(b)) b.focus({ preventScroll: true });
}
// a button's menu, here and in Settings → Chat box (its tile)
export function cbSlotItems({ side, i, n, move }) {
  return [
    side === "dr" ? { label: "Move to the bar", icon: "down", kbd: "Ctrl+Shift+↓", run: () => move("bar") } : { label: "Move to the drawer", icon: "up", kbd: "Ctrl+Shift+↑", run: () => move("dr") },
    { label: "Move left", icon: "back", kbd: "Ctrl+Shift+←", off: i <= 0 ? "It's the first one already" : "", run: () => move("left") },
    { label: "Move right", icon: "next", kbd: "Ctrl+Shift+→", off: i < 0 || i >= n - 1 ? "It's the last one already" : "", run: () => move("right") },
  ];
}
function cbSlotMenuAt(k, b, at = null) {
  const id = cbSlotOf(b), side = cbSideOf(k, b), list = cbSideList(k, side), i = list.indexOf(b);
  const spilled = CB_FIT[k].ui.spill.contains(b);
  openMenu(at || b, [
    ...cbSlotItems({ side, i, n: list.length, move: (how) => cbMoveSlot(k, b, how) }),
    "-", { label: "Customise the message box", icon: "sliders", run: cbOpenSettings },
  ], { kind: "slot", side: "top", owner: b, head: { title: cbName(id, b), sub: spilled ? "In the bar, no room for it now" : side === "dr" ? "In the drawer (the ^ button)" : "In the bar", icon: (CB_SLOTS[id] && CB_SLOTS[id][3]) || b.dataset.ico || "grip" } });
}
function cbSlotKeys(e, k, b) {
  if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) { e.preventDefault(); e.stopPropagation(); cbSlotMenuAt(k, b); return; }
  if (!e.ctrlKey || !e.shiftKey || e.altKey || e.metaKey) return;
  const how = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "dr", ArrowDown: "bar" }[e.key];
  if (!how) return;
  e.preventDefault(); e.stopPropagation();
  cbMoveSlot(k, b, how);
}
function cbOpenSettings() {
  openUserSettings("chatbox", "Message box buttons");
  setTimeout(() => { const el = $("dlgUser") && $("dlgUser").querySelector(".cb-lay"); if (el) el.scrollIntoView({ block: "center" }); }, 60);
}
// a slot button, once: dragging, its menu, its keys
function cbWireSlot(k, b) {
  if (b._cbk) return;
  b._cbk = k;
  b.classList.add("cb-slot");
  b._at = () => { const { dr, chev } = CB_FIT[k].ui; return !dr.hidden || !dr.contains(b) ? null : isTouch ? chev : BOX[k].ta; }; // (a menu that it opened closes: the drawer has by then. kit/float.js spotOf)
  cbDragWire(b, CB_FIT[k].drag);
  b.addEventListener("contextmenu", (e) => {
    e.preventDefault(); e.stopPropagation();
    if (CBD.arm && CBD.arm.touch) return; // a long-press picks it up (let go without moving: the menu)
    cbSlotMenuAt(k, b, e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : null);
  });
  b.addEventListener("keydown", (e) => cbSlotKeys(e, k, b));
}
// what dragging a slot of box k may drop on: the drawer (when open: its spilled row is the bar's end), then the whole box
function cbComposerDrag(k) {
  return {
    zones: () => {
      const ui = CB_FIT[k].ui, box = BOX[k].ta.closest(".input-box"), z = [];
      const spill = [...ui.spill.children], first = spill.find(cbShown);
      if (!ui.dr.hidden) {
        if (first) z.push({ side: "bar", el: ui.spill, items: spill });
        z.push({ side: "dr", el: ui.dr, items: [...ui.grid.children] });
      }
      z.push({ side: "bar", el: box, items: [...ui.bar.children].filter((b) => b !== ui.chev), end: first ? cbSlotOf(first) : null });
      return z;
    },
    start: (d) => { d.wasOpen = !CB_FIT[k].ui.dr.hidden; cbDrawerShow(k, true); }, // so it can go in there
    end: (d, t) => { if (t ? t.side === "bar" : !d.wasOpen) cbDrawerShow(k, false); },
    drop: (id, side, before) => { cbLayMove(id, side, before, cbOnScreen(k)); cbFit("main"); cbFit("thread"); },
    menu: (b) => cbSlotMenuAt(k, b),
  };
}
export function wireComposerDrawer() {
  for (const k of ["main", "thread"]) {
    const st = CB_FIT[k], { ta, form } = BOX[k], box = ta && ta.closest(".input-box");
    if (!box || !form || st.ui) continue;
    const drId = k === "thread" ? "tCbDrawer" : "cbDrawer";
    const chev = mkEl("button", { type: "button", class: "icon-btn cb-chev", id: k === "thread" ? "tCbChev" : "cbChev", "aria-haspopup": "true",
      "aria-expanded": "false", "aria-controls": drId, "aria-label": "More message box buttons", ico: "chevup" });
    const bar = mkEl("div", { class: "cb-bar" }, chev);
    const spill = mkEl("div", { class: "cb-dr-spill" }), grid = mkEl("div", { class: "cb-dr-grid" });
    const empty = mkEl("p", { class: "cb-dr-empty", text: "Empty. Drag buttons here to tuck them away." });
    const dr = mkEl("div", { class: "cb-drawer", id: drId, role: "group", "aria-label": "More message box buttons", hidden: true }, spill, grid, empty);
    dr._chev = chev;
    box.append(bar);
    form.append(dr);
    st.ui = { bar, chev, dr, spill, grid, empty };
    st.drag = cbComposerDrag(k);
    chev.onclick = (e) => cbDrawerShow(k, dr.hidden, e.detail === 0); // Enter / Space: the focus goes in
    chev.addEventListener("keydown", (e) => {
      if (e.key === "ArrowUp" && !e.ctrlKey && !e.altKey && !e.metaKey) { e.preventDefault(); e.stopPropagation(); cbDrawerShow(k, true, true); }
      else if (e.key === "Escape" && !dr.hidden) { e.preventDefault(); e.stopPropagation(); cbDrawerShow(k, false); }
    });
    chev.addEventListener("contextmenu", (e) => {
      e.preventDefault(); e.stopPropagation();
      openMenu(e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : chev, [
        { label: "Customise", icon: "sliders", hint: "Which buttons sit where", run: cbOpenSettings },
        { label: "Back to the default", icon: "undo", off: prefs.chat.cbLay ? "" : "They are where Hive puts them", run: () => { setChat("cbLay", ""); toast("Message box buttons are back to the default"); } },
      ], { kind: "slot", side: "top", owner: chev, head: { title: "Message box buttons", icon: "grip" } });
    });
    dr.addEventListener("keydown", (e) => cbDrawerKeys(e, k));
    // a pick closes it (the click that ends a drag never gets here: cbDragWire eats it). The window that a pick opened would
    // give the focus back to a button that is out of sight by then: so it goes to the text (on a touch screen, where that
    // brings the keyboard up, to the ^)
    dr.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b || !dr.contains(b)) return;
      setTimeout(() => {
        cbDrawerShow(k, false);
        const d = [...document.querySelectorAll("dialog[open]")].pop();
        if (d) d.addEventListener("close", () => { const at = document.activeElement; if (at === document.body || d.contains(at)) goBack(() => (isTouch ? chev : ta).focus({ preventScroll: true })); }, { once: true });
      });
    });
    dr.addEventListener("focusout", (e) => {
      const t = e.relatedTarget;
      if (t && !dr.contains(t) && t !== chev && !(t.closest && t.closest(".ctx")) && !CBD.drag) cbDrawerShow(k, false);
    });
    if (window.ResizeObserver) new ResizeObserver(() => { if (box.clientWidth !== st.w) cbFit(k); }).observe(box);
    st.mo = new MutationObserver(() => cbFitSoon(k));
    for (const el of [box, dr]) st.mo.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "class", "aria-pressed", "disabled"] });
    cbFitSoon(k);
  }
  // an outside click closes an open drawer (not one in a menu it opened, not while dragging)
  document.addEventListener("pointerdown", (e) => {
    if (CBD.drag || (e.target.closest && e.target.closest(".ctx"))) return;
    for (const k of ["main", "thread"]) {
      const ui = CB_FIT[k].ui;
      if (ui && !ui.dr.hidden && !ui.dr.contains(e.target) && !ui.chev.contains(e.target)) cbDrawerShow(k, false);
    }
  }, true);
  // Esc closes an open drawer first, also with the focus in the text (opened with the mouse)
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || CBD.drag || menuEl || document.querySelector("dialog[open]")) return;
    for (const k of ["main", "thread"]) {
      const ui = CB_FIT[k].ui;
      if (ui && !ui.dr.hidden) { e.preventDefault(); e.stopPropagation(); cbDrawerShow(k, false); }
    }
  }, true);
  addEventListener("resize", () => { for (const k of ["main", "thread"]) if (CB_FIT[k].ui && !CB_FIT[k].ui.dr.hidden) cbDrawerPlace(k); });
}

// ---- dragging slots: the message boxes' buttons and the tiles in Settings → Chat box. Pointer events, so mouse, pen
// and touch share it (touch: hold first, so a swipe still scrolls). o: {zones() → [{side, el, items, end}] (the first
// zone under the pointer wins; end: the slot id that "at the end" means before, null: the very end), drop(id, side,
// before), menu(el) (a touch hold let go without moving), start(d), end(d, target)}. Esc cancels.
// Touch: the finger may move CB_SLOP px while the 350 ms hold runs; more is a swipe (the hold is dropped and the page
// scrolls: the Settings tiles are touch-action: pan-y). Once the hold fires, touchmove is cancelled so the page stays.
export const CBD = { arm: null, drag: null, dropAt: 0 };
const CB_SLOP = 8;
export function cbDragWire(el, o) {
  const had = !!el._cbd;
  el._cbd = o;
  if (had) return;
  el.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || CBD.arm || CBD.drag || !el._cbd) return;
    const d = { el, o: el._cbd, id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, touch: e.pointerType === "touch", on: false, timer: 0 };
    CBD.arm = d;
    if (d.touch) d.timer = setTimeout(() => { if (CBD.arm === d) cbDragStart(d); }, 350);
    d.mv = (ev) => {
      if (ev.pointerId !== d.id) return;
      d.x = ev.clientX; d.y = ev.clientY;
      if (!d.on) {
        const far = Math.hypot(d.x - d.x0, d.y - d.y0);
        if (d.touch) { if (far > CB_SLOP) cbDisarm(); return; } // a swipe, not a hold: let the page scroll
        if (far < 6) return;
        cbDragStart(d);
      }
      cbDragMove(d);
    };
    d.up = (ev) => { if (ev.pointerId !== d.id) return; d.x = ev.clientX; d.y = ev.clientY; cbDragEnd(d, ev.type === "pointerup"); };
    addEventListener("pointermove", d.mv);
    addEventListener("pointerup", d.up);
    addEventListener("pointercancel", d.up);
  });
  // not the click that ends a drag (capture on the button itself: before its own onclick)
  el.addEventListener("click", (e) => { if (Date.now() - CBD.dropAt < 400) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  el.addEventListener("touchmove", (e) => { if (CBD.drag && CBD.drag.el === el) e.preventDefault(); }, { passive: false }); // the finger moves it, not the page
}
function cbDisarm() { const d = CBD.arm; if (d) { clearTimeout(d.timer); cbUnlisten(d); CBD.arm = null; } }
function cbUnlisten(d) { removeEventListener("pointermove", d.mv); removeEventListener("pointerup", d.up); removeEventListener("pointercancel", d.up); }
function cbDragStart(d) {
  clearTimeout(d.timer);
  if (!d.el.isConnected) return cbDisarm();
  d.on = true; CBD.drag = d;
  try { d.el.setPointerCapture(d.id); } catch {}
  if (d.touch && navigator.vibrate) navigator.vibrate(10);
  closeMenu();
  const r = d.el.getBoundingClientRect();
  d.dx = Math.max(0, Math.min(d.x0 - r.left, r.width)); d.dy = Math.max(0, Math.min(d.y0 - r.top, r.height));
  const g = d.el.cloneNode(true); // what follows the pointer
  g.removeAttribute("id");
  for (const x of g.querySelectorAll("[id]")) x.removeAttribute("id");
  g.classList.remove("menu-open", "cb-slot");
  g.classList.add("cb-ghost");
  g.setAttribute("aria-hidden", "true"); g.tabIndex = -1;
  g.style.width = r.width + "px"; g.style.height = r.height + "px";
  d.ghost = g;
  d.mark = mkEl("div", { class: "cb-drop-mark", hidden: true, "aria-hidden": "true" });
  floatHost().append(g, d.mark); // over a dialog: in its top layer
  if (d.o.start) d.o.start(d);
  d.el.classList.add("cb-dragging");
  document.documentElement.classList.add("cb-drag-on");
  d.esc = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cbDragEnd(d, false); } };
  document.addEventListener("keydown", d.esc, true);
  cbDragMove(d);
}
// where a drop at the pointer goes: {side, before, zone, x, y, h (the drop line)} or null (nowhere: it snaps back)
function cbDropAt(d) {
  const P = 10;
  for (const z of d.o.zones()) {
    const r = z.el.getBoundingClientRect();
    if (!r.width || d.x < r.left - P || d.x > r.right + P || d.y < r.top - P || d.y > r.bottom + P) continue;
    const items = z.items.filter((b) => b !== d.el && cbShown(b)).map((b) => ({ b, q: b.getBoundingClientRect() }));
    if (!items.length) return { side: z.side, before: z.end || null, zone: z.el, x: r.left + 8, y: r.top + 6, h: Math.max(16, r.height - 12) };
    // the row under the pointer (else the nearest), then the nearest icon in it: before it, or after it
    const rowDist = (q) => (d.y < q.top ? q.top - d.y : d.y > q.bottom ? d.y - q.bottom : 0);
    const best = Math.min(...items.map((it) => rowDist(it.q)));
    const row = items.filter((it) => rowDist(it.q) - best < 4);
    let near = row[0];
    for (const it of row) if (Math.abs(it.q.left + it.q.width / 2 - d.x) < Math.abs(near.q.left + near.q.width / 2 - d.x)) near = it;
    const after = d.x > near.q.left + near.q.width / 2, i = items.indexOf(near);
    const next = after ? items[i + 1] : near;
    return { side: z.side, before: next ? cbSlotOf(next.b) : z.end || null, zone: z.el, x: after ? near.q.right + 1 : near.q.left - 1, y: near.q.top + 4, h: near.q.height - 8 };
  }
  return null;
}
function cbDragMove(d) {
  d.ghost.style.transform = `translate(${Math.round(d.x - d.dx)}px, ${Math.round(d.y - d.dy)}px)`;
  const t = d.t = cbDropAt(d);
  if (d.zone && (!t || t.zone !== d.zone)) d.zone.classList.remove("cb-drop-on");
  d.zone = t ? t.zone : null;
  d.mark.hidden = !t;
  if (!t) return;
  t.zone.classList.add("cb-drop-on");
  Object.assign(d.mark.style, { left: Math.round(t.x - 1.5) + "px", top: Math.round(t.y) + "px", height: Math.round(Math.max(12, t.h)) + "px" });
}
function cbDragEnd(d, drop) {
  clearTimeout(d.timer);
  cbUnlisten(d);
  if (CBD.arm === d) CBD.arm = null;
  if (!d.on) return;
  d.on = false; CBD.drag = null; CBD.dropAt = Date.now();
  document.removeEventListener("keydown", d.esc, true);
  try { d.el.releasePointerCapture(d.id); } catch {}
  d.ghost.remove(); d.mark.remove();
  if (d.zone) d.zone.classList.remove("cb-drop-on");
  d.el.classList.remove("cb-dragging");
  document.documentElement.classList.remove("cb-drag-on");
  const held = drop && d.touch && Math.hypot(d.x - d.x0, d.y - d.y0) <= CB_SLOP; // held and let go: the menu
  const t = drop && !held ? d.t : null;
  if (d.o.end) d.o.end(d, t);
  if (held) d.o.menu(d.el);
  else if (t) d.o.drop(cbSlotOf(d.el), t.side, t.before);
}
