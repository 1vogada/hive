import { $ } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { sideGroups } from "../server/lifecycle.js";
import { markSeen } from "../chat/read-markers.js";
import { cur } from "../render/render.js";
import { sideDrag } from "../render/sidebar.js";
import { renderLog } from "../render/log.js";
import { markRead, openChannel, openServer } from "../ui/navigation.js";
import { closeMenu, menuEl } from "../ui/menus.js";
import { cfDialog, elt } from "./prefs.js";
import { railOrder } from "../ui/server-folders.js";
import { quickSwitcher } from "../ui/quick-switcher.js";
import { closeUserSettings, openUserSettings, usGo } from "./page.js";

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
const SHORTCUTS = [
  ["Ctrl + K", "Quick switcher: jump to a server, channel or thread"],
  ["Alt + ↑ / ↓", "Previous / next channel"],
  ["Alt + Shift + ↑ / ↓", "Previous / next unread channel"],
  ["Ctrl + Alt + ↑ / ↓", "Previous / next server"],
  ["Esc", "Mark the channel as read (empty message box), or cancel a reply / edit / popup"],
  ["Ctrl + \\", "Show / hide the channel list"],
  ["Enter / Shift + Enter", "Send / new line"],
  ["↑ (empty message box)", "Edit your last message"],
  ["Tab or Enter", "Pick the highlighted @mention or :emoji:"],
  ["Ctrl + ,", "User settings"],
  ["Ctrl + /", "This list"],
];
export function shortcutTable() {
  const mac = /Mac|iPhone|iPad/.test(navigator.platform || "");
  const tbl = elt("table", { className: "keys" });
  for (const [k, what] of SHORTCUTS) {
    const kbd = elt("td", { className: "k" });
    const [, keys, note] = /^(.*?)(\s*\(.*\))?$/.exec(k);
    keys.split(/\s+([+/]|or)\s+/).forEach((part, i) => kbd.append(i % 2 ? " " + part + " " : elt("kbd", { textContent: mac ? part.replace(/^Ctrl$/, "⌘").replace(/^Alt$/, "⌥") : part })));
    if (note) kbd.append(elt("span", { className: "k-note", textContent: note }));
    tbl.append(elt("tr", {}, kbd, elt("td", { textContent: what })));
  }
  return tbl;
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
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
      if (open && open.id !== "dlgQuick") return;
      e.preventDefault();
      if (open) open.close(); else quickSwitcher();
      return;
    }
    if (mod && !e.altKey && (e.key === "/" || e.code === "Slash")) {
      if (open && open.id === "dlgUser") { e.preventDefault(); usGo("keybinds"); return; } // the list is a section there
      if (open) return;
      e.preventDefault();
      shortcutSheet();
      return;
    }
    if (mod && !e.altKey && !e.shiftKey && (e.key === "," || e.code === "Comma")) {
      if (open && open.id !== "dlgUser") return;
      e.preventDefault();
      if (open) closeUserSettings(); else openUserSettings();
      return;
    }
    if (open) return;
    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      const dir = e.key === "ArrowUp" ? -1 : 1;
      if (e.ctrlKey && !e.shiftKey && !e.metaKey) { e.preventDefault(); stepServer(dir); }
      else if (e.shiftKey && !e.ctrlKey && !e.metaKey) { e.preventDefault(); stepUnread(dir); }
      else if (!e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); stepChannel(dir); }
      return;
    }
    if (e.key === "Escape" && !e.altKey && !mod && !e.shiftKey) escMarkRead(e);
  });
}
