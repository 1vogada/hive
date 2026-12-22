import { $ } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { closeMenu, menuEl } from "../kit/menu.js";
import { sideGroups } from "../server/lifecycle.js";
import { markSeen } from "../chat/read-markers.js";
import { cur } from "../render/render.js";
import { sideDrag } from "../render/sidebar.js";
import { toggleSide, updateSideBtn } from "../render/panes.js";
import { renderLog } from "../render/log.js";
import { markRead, openChannel, openServer } from "../ui/navigation.js";
import { KEY_ACTS, keyCombo, keyParts, keyRefused, normKeys } from "./keys.js";
import { cfDialog, elt, prefs, savePrefs } from "./prefs.js";
import { railOrder } from "../ui/server-folders.js";
import { quickSwitcher } from "../ui/quick-switcher.js";
import { closeUserSettings, openUserSettings, usBtn, usGo, usH, usHr, usP, usRenderSection, usRow } from "./page.js";

// ---------- keyboard shortcuts ----------
function stepChannel(dir) {
  const s = cur();
  if (!s) return;
  const list = sideGroups(s).flatMap((g) => g.chs);
  const j = list.indexOf(s.current) + dir;
  if (j >= 0 && j < list.length) openChannel(s, list[j]);
}
function stepServer(dir) {
  const order = railOrder();
  if (!order.length) return;
  const i = order.indexOf(S.current);
  openServer(order[i < 0 ? 0 : (i + dir + order.length) % order.length]);
}
// next/previous channel with unread messages, over all servers, wrapping around
function stepUnread(dir) {
  const all = [];
  for (const id of railOrder()) { const s = S.servers.get(id); for (const chId of sideGroups(s).flatMap((g) => g.chs)) all.push([s, chId]); }
  if (!all.length) return;
  const s0 = cur();
  const i = all.findIndex(([s, c]) => s === s0 && c === s0.current);
  for (let k = 1; k <= all.length; k++) {
    const [s, chId] = all[((i < 0 ? (dir > 0 ? -1 : 0) : i) + dir * k + all.length * k) % all.length];
    if (s.unread.get(chId)) { openServer(s.id, chId); return; }
  }
  toast("No unread channels");
}
// Esc in the chat with nothing else to close: mark the channel read
function escMarkRead(e) {
  const s = cur();
  if (!s || !s.current || menuEl || $("viewer") || $("gifPanel") || sideDrag) return;
  const t = e.target;
  if (t && t.closest && t.closest("input, select, [contenteditable], textarea:not(#text)")) return;
  if ($("text").value.trim() || S.compose || S.attach.length || !$("mentionPop").hidden || !$("emojiPop").hidden) return;
  const marker = !!(S.marker && S.marker.chId === s.current && $("log").querySelector(".new-line"));
  if (!s.unread.get(s.current) && !marker) return;
  markRead(s, s.current);
  markSeen(s, s.current);
  if (marker) { S.marker = null; renderLog({ keep: true }); }
}
// ---- which keys do what: the defaults and what may be one are in settings/keys.js, my changes in prefs.keys
const KEY_MAC = /Mac|iPhone|iPad/.test(navigator.platform || "");
const keyOf = (id) => prefs.keys[id] ?? KEY_ACTS.find((a) => a[0] === id)[1];
// is this key press the shortcut for id?
export function keyHit(e, id) { const k = keyOf(id); return !!k && keyCombo(e) === k; }
// " (Ctrl+K)" for a menu or a tooltip, "" when it's off
export function keyHint(id) { const k = keyText(id); return k ? " (" + k + ")" : ""; }
// "Ctrl+K" on its own, for the right side of a menu
export function keyText(id) { const k = keyOf(id); return k ? keyParts(k, KEY_MAC).join("+") : ""; }
const keyEls = (k) => keyParts(k, KEY_MAC).flatMap((t, i) => (i ? [" + ", elt("kbd", { textContent: t })] : [elt("kbd", { textContent: t })]));
// what can't be changed: [keys, note, what]
const KEYS_FIXED = [
  [["Esc"], "", "Mark the channel as read (empty message box), or cancel a reply, edit or popup"],
  [["Enter"], "", "Send (or make a new line: Settings → Chat box)"],
  [["Shift", "Enter"], "", "New line"],
  [["↑"], "(empty message box)", "Edit your last message"],
  [["Tab"], "", "Pick the highlighted @mention or :emoji:"],
];
function fixedRows(tbl) {
  for (const [keys, note, what] of KEYS_FIXED) {
    const td = elt("td", { className: "k" });
    keys.forEach((k, i) => td.append(i ? " + " : "", elt("kbd", { textContent: k })));
    if (note) td.append(" ", elt("span", { className: "k-note", textContent: note }));
    tbl.append(elt("tr", {}, td, elt("td", { textContent: what })));
  }
  return tbl;
}
function shortcutTable() {
  const tbl = elt("table", { className: "keys" });
  for (const [id, , what] of KEY_ACTS) {
    const k = keyOf(id);
    if (k) tbl.append(elt("tr", {}, elt("td", { className: "k" }, ...keyEls(k)), elt("td", { textContent: what })));
  }
  return fixedRows(tbl);
}
function setKey(id, k) {
  const keys = { ...prefs.keys };
  if (k === null) delete keys[id]; else keys[id] = k;
  prefs.keys = normKeys(keys);
  savePrefs();
  updateSideBtn();
}
// Settings → Keybinds: click a shortcut, press the new one
export function usKeybinds(el) {
  const redraw = (id) => { usRenderSection({ keepScroll: true }); const b = id && $("us-key-" + id); if (b) b.focus(); };
  el.append(usP("Click a shortcut, then press the new keys. Your shortcuts are the same on every device you're signed in on."));
  for (const [id, d, what] of KEY_ACTS) {
    const k = keyOf(id), bid = "us-key-" + id;
    const say = mkEl("p", { class: "us-desc us-key-say", role: "status", hidden: true });
    const btn = mkEl("button", { type: "button", id: bid, class: "us-key", "aria-label": `${what}: ${k ? keyParts(k, KEY_MAC).join(" + ") : "off"}. Press to change it` });
    const show = () => { btn.classList.remove("on"); btn.textContent = ""; btn.append(...(k ? keyEls(k) : ["Off"])); };
    show();
    btn.onclick = () => { btn.classList.add("on"); btn.textContent = "Press the new keys…"; say.hidden = false; say.textContent = "Esc keeps it as it was. Backspace turns it off."; };
    btn.onblur = () => { if (btn.classList.contains("on")) { show(); say.hidden = true; } };
    btn.onkeydown = (e) => {
      if (!btn.classList.contains("on") || e.isComposing) return;
      if (e.key === "Tab") return; // moves on: onblur puts it back
      e.preventDefault(); e.stopPropagation();
      if (e.key === "Escape") { show(); say.hidden = true; return; }
      if (e.key === "Backspace" && !e.ctrlKey && !e.altKey && !e.metaKey) { setKey(id, ""); redraw(id); return; }
      if (["Control", "Shift", "Alt", "Meta", "AltGraph", "CapsLock"].includes(e.key) || e.repeat) return;
      const c = keyCombo(e), other = KEY_ACTS.find((a) => a[0] !== id && c && keyOf(a[0]) === c);
      const no = keyRefused(c) || (other ? `Already used for “${other[2]}”. Change that one first.` : "");
      if (no) { say.textContent = no; return; }
      setKey(id, c === d ? null : c);
      redraw(id);
    };
    const reset = id in prefs.keys && usBtn("Reset", () => {
      const other = KEY_ACTS.find((a) => a[0] !== id && keyOf(a[0]) === d);
      if (other) { say.hidden = false; say.textContent = `${keyParts(d, KEY_MAC).join(" + ")} is now used for “${other[2]}”. Change that one first.`; return; }
      setKey(id, null); redraw(id);
    }, "ghost");
    const row = usRow({ title: what, id: bid, ctl: mkEl("div", { class: "us-key-ctl" }, reset, btn), cls: "us-key-row" });
    row.querySelector(".us-row-text").append(say);
    el.append(row);
  }
  if (Object.keys(prefs.keys).length) el.append(usBtn("Reset all shortcuts", () => { prefs.keys = {}; savePrefs(); updateSideBtn(); redraw(); toast("Shortcuts are back to how they were"); }));
  el.append(usHr(), usH("Always the same"), fixedRows(elt("table", { className: "keys" })));
}
export function shortcutSheet() {
  closeMenu();
  const dlg = cfDialog("dlgKeys");
  const tbl = shortcutTable();
  const ok = elt("button", { className: "primary", type: "button", textContent: "Close" });
  ok.onclick = () => dlg.close();
  dlg.append(elt("h3", { textContent: "Keyboard shortcuts" }), tbl, elt("div", { className: "row end" }, ok));
  dlg.showModal();
  ok.focus();
}
// Escape closes only the TOPMOST modal dialog. The browser's own Escape (close watchers) closes every dialog of one
// "group", and dialogs opened without a click or key press in between (after an await, from a timer) share a group,
// so a confirm over Server settings could take both with it. We cancel the key and send the top dialog its cancel
// event ourselves: its oncancel handlers run as before, and preventDefault there still keeps it open. Things that
// handle Escape themselves (menus, the emoji picker, popups, the image viewer) preventDefault first or are skipped.
const DLG_STACK = [];
function topDialog() {
  for (let i = DLG_STACK.length - 1; i >= 0; i--) {
    const d = DLG_STACK[i];
    let modal = false;
    try { modal = d.open && d.isConnected && d.matches(":modal"); } catch { modal = d.open && d.isConnected; }
    if (modal && !d.hasAttribute("data-m-ghost")) return d;
    DLG_STACK.splice(i, 1);
  }
  const a = document.activeElement;
  return (a && a.closest && a.closest("dialog[open]:not([data-m-ghost])")) || null;
}
export function wireDialogEsc() {
  const DP = window.HTMLDialogElement && HTMLDialogElement.prototype;
  if (!DP || !DP.showModal || DP.showModal.escStack) return;
  const real = DP.showModal;
  DP.showModal = function (...args) {
    const res = real.apply(this, args);
    const i = DLG_STACK.indexOf(this);
    if (i >= 0) DLG_STACK.splice(i, 1);
    DLG_STACK.push(this);
    return res;
  };
  DP.showModal.escStack = true;
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
    if (menuEl || $("viewer") || document.querySelector(".ctx:not([aria-hidden=true])")) return; // a menu / picker / viewer over the dialog: theirs (a fading one is gone)
    const d = topDialog();
    if (!d) return;
    e.preventDefault(); // no native close request: it could close more than this one
    const ev = new Event("cancel", { cancelable: true });
    d.dispatchEvent(ev);
    if (!ev.defaultPrevented && d.open) d.close();
  });
}
export function wireShortcuts() {
  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.isComposing) return;
    const open = document.querySelector("dialog[open]");
    if (e.key === "Escape") { if (!open && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) escMarkRead(e); return; }
    const c = keyCombo(e), act = c && KEY_ACTS.find((a) => keyOf(a[0]) === c);
    if (!act) return;
    const run = {
      quick: () => { if (!open) return () => quickSwitcher(); return open.id === "dlgQuick" ? () => open.close() : null; },
      list: () => { if (!open) return shortcutSheet; return open.id === "dlgUser" ? () => usGo("keybinds") : null; }, // the list is a section there
      settings: () => { if (!open) return () => openUserSettings(); return open.id === "dlgUser" ? closeUserSettings : null; },
      side: () => !open && toggleSide,
      chUp: () => !open && (() => stepChannel(-1)), chDown: () => !open && (() => stepChannel(1)),
      unUp: () => !open && (() => stepUnread(-1)), unDown: () => !open && (() => stepUnread(1)),
      srvUp: () => !open && (() => stepServer(-1)), srvDown: () => !open && (() => stepServer(1)),
    }[act[0]]; // ("flash" is notes/hidden.js's)
    const go = run && run();
    if (!go) return;
    e.preventDefault();
    go();
  });
}
