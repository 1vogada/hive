import { $ } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { saveHolds } from "../ui/save-bar.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { askClose, DLG_STACK, goBack, topDialog } from "../kit/float.js";
import { closeMenu, menuEl } from "../kit/menu.js";
import { fmBtn, fmGroup, fmKeys, fmRow } from "../kit/form.js";
import { lsEmpty, lsFind } from "../kit/list.js";
import { dialogBox } from "../kit/dialog.js";
import { sideGroups } from "../server/lifecycle.js";
import { chanInView } from "../channels/age-warning.js";
import { markSeen } from "../chat/read-markers.js";
import { cur } from "../render/render.js";
import { sideDrag } from "../render/sidebar.js";
import { toggleSide, updateSideBtn } from "../render/panes.js";
import { renderLog } from "../render/log.js";
import { markRead, openChannel, openServer } from "../ui/navigation.js";
import { confirmBox } from "../ui/dialogs.js";
import { KEY_ACTS, KEY_HIDDEN, keyCombo, keyParts, keyRefused, normKeys } from "./keys.js";
import { prefs, savePrefs } from "./prefs.js";
import { railOrder } from "../ui/server-folders.js";
import { quickSwitcher } from "../ui/quick-switcher.js";
import { closeUserSettings, openUserSettings, usGo, usRenderSection } from "./page.js";
import { BOX, composeCancel } from "../composer/boxes.js";
import { sgOpen } from "../composer/suggest.js";
import { NV } from "../notes/notes.js";
import { boxNow } from "../chat/type-on.js";
import { areasFree, areaStep } from "../chat/areas.js";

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
// Esc in the chat with nothing else to close: the edit or the answer in the box one is writing in (it says "Esc to cancel"), else mark the channel read
function escMarkRead(e) {
  const s = cur();
  if (!s || !chanInView(s, s.current) || menuEl || $("viewer") || $("mfPanel") || sideDrag) return;
  const t = e.target;
  if (t && t.closest && t.closest("input, select, [contenteditable], textarea:not(#text)")) return;
  const ta = t !== $("text") && boxNow(), k = ta && Object.keys(BOX).find((x) => BOX[x].ta === ta); // (from the box itself: it had nothing on, wireBox)
  if (k && composeCancel(k)) return e.preventDefault();
  const { d } = BOX.main;
  if ($("text").value.trim() || d.re || d.edit || d.files.length || d.ready || sgOpen()) return;
  const marker = !!(S.marker && S.marker.chId === s.current && $("log").querySelector(".new-line"));
  if (!s.unread.get(s.current) && !marker) return;
  markRead(s, s.current);
  markSeen(s, s.current);
  if (marker) { S.marker = null; renderLog({ keep: true }); }
}
// ---- which keys do what: the defaults and what may be one are in settings/keys.js, my changes in prefs.keys
const KEY_MAC = /Mac|iPhone|iPad/.test(navigator.platform || "");
export const MOD_KEY = KEY_MAC ? "⌘" : "Ctrl"; // as it is called on this device
const keyAct = (id) => (id === KEY_HIDDEN[0] ? KEY_HIDDEN : KEY_ACTS.find((a) => a[0] === id));
// its keys now: the ones I gave it, else its own, unless something else has those from me (a shortcut that came later than my choice)
const keyOf = (id) => prefs.keys[id] ?? (Object.values(prefs.keys).includes(keyAct(id)[1]) ? "" : keyAct(id)[1]);
const keyActs = () => (NV.hk ? [...KEY_ACTS, KEY_HIDDEN] : KEY_ACTS); // those to show right now
const keysMine = () => keyActs().filter(([id]) => id in prefs.keys).map(([id]) => id); // which of them I changed
// is this key press the shortcut for id?
export function keyHit(e, id) { const k = keyOf(id); return !!k && keyCombo(e) === k; }
// " (Ctrl+K)" for a menu or a tooltip, "" when it's off
export function keyHint(id) { const k = keyText(id); return k ? " (" + k + ")" : ""; }
// "Ctrl+K" on its own, for the right side of a menu
export function keyText(id) { const k = keyOf(id); return k ? keyParts(k, KEY_MAC).join("+") : ""; }
// its key caps ["Ctrl", "K"], [] when it's off
export const keyCaps = (id) => keyParts(keyOf(id), KEY_MAC);
const keyTitle = (id) => keyAct(id)[2].split(": ")[0];
// the page and the sheet show them in the same groups
const KEY_GROUPS = [["Moving around", ["quick", "chUp", "chDown", "unUp", "unDown", "srvUp", "srvDown", "areaNext", "areaPrev"]], ["Windows and lists", ["side", "settings", "list", "flash"]]];
// the way into the messages, in words. (Shift + Tab stops at the buttons in front of the message box first)
const areaKeys = () => `From the message box: ${keyText("areaPrev").replace(/\+/g, " + ") || "Shift + Tab, a few times"}`;
// what is always the same: [group, [[keys, what, when]]]. What Enter does is a setting (Chat box)
export function keysFixed() {
  const mod = MOD_KEY, ctrl = prefs.chat.enter === "ctrl";
  return [["In the message box", [
    [ctrl ? [mod, "Enter"] : ["Enter"], "Send"],
    [ctrl ? ["Enter"] : ["Shift", "Enter"], "New line"],
    [["↑"], "Edit your last message", "While the box is empty"],
    [["Tab"], "Take the marked command, name or emoji from the list", "Enter does it too, except for what follows a command: there it sends"],
    [["Esc"], "Cancel a reply, an edit or a popup", "Nothing to cancel: it marks the channel as read"],
  ]], ["In the messages", [
    [["↑", "↓"], "Go from message to message", `${areaKeys()}. ↑ on the first one loads older ones`],
    [["Page up", "Page down"], "A screen further"],
    [["Home", "End"], "The first message, the newest one"],
    [["Tab"], "Go to the links and buttons in a message"],
    [["Enter"], "Open the message's menu"],
    [["Esc"], "Back to the message box", "So does any letter you type"],
  ]], ["Everywhere", [
    [["Esc"], "Close what is on top", "A menu, a window, a side panel, a picture"],
    [[mod, "Enter"], "Press a window's main button", "Also from a box with several lines"],
    [[mod, "Z"], "Undo", "While the line at the bottom of the window offers it"],
    ...(KEY_MAC ? [] : [[["Shift", "F10"], "Open the menu of what has the focus", "The same as a right-click"]]),
  ]]];
}
// does this shortcut match what was typed in the search box: its words, or its keys ("ctrl k", "ctrl+k"; on a Mac also "⌘K"
// and what people call that one: "cmd k", "command k")
const KEY_SAID = KEY_MAC ? [[/\b(ctrl|control|cmd|command)\b/g, "⌘"], [/\b(alt|option)\b/g, "⌥"]] : [[/\bcontrol\b/g, "ctrl"]];
const keyFits = (q, keys, ...words) => {
  const w = q.trim().toLowerCase(), k = keys.join(" ").toLowerCase(), said = KEY_SAID.reduce((t, [re, is]) => t.replace(re, is), w).replace(/\s*\+\s*/g, "+");
  return !w || words.join(" ").toLowerCase().includes(w) || [k, k.replace(/ /g, "+"), k.replace(/ /g, "")].some((x) => x.includes(said));
};
const keyNone = () => { const k = keyCaps("quick"); return lsEmpty({ small: true, icon: "search", title: "Nothing found", text: `Try another word, or the keys: “${(k.length ? k : [MOD_KEY, "K"]).join(" ").toLowerCase()}”.` }); };
function setKey(id, k) {
  const keys = { ...prefs.keys };
  if (k === null) delete keys[id]; else keys[id] = k;
  prefs.keys = normKeys(keys);
  savePrefs();
  updateSideBtn();
}
// Settings → Keybinds: click a shortcut, press the new one
let keysReset = null; // "Reset all" beside the page's title
export function usKeybindsTools() {
  keysReset = fmBtn({ label: "Reset all…", icon: "undo", off: !keysMine().length, tip: "Every shortcut back to how it was", run: async () => {
    if (!(await confirmBox({ title: "Put every shortcut back?", text: "The ones you changed or turned off are as they were at first again.", ok: "Reset all", icon: "undo" }))) return false;
    const mine = keysMine(); prefs.keys = Object.fromEntries(Object.entries(prefs.keys).filter(([id]) => !mine.includes(id))); savePrefs(); updateSideBtn(); usRenderSection({ keepScroll: true });
    const b = document.querySelector("#dlgUser .kb-key"); if (b) b.focus({ preventScroll: true }); // (there is nothing to reset now, so this button can't keep the focus)
    return "Shortcuts are back to how they were";
  } });
  return [keysReset];
}
export function usKeybinds(el) {
  let q = "", found = null; // found: what matched when something was typed last. One that has other keys since stays where it is
  const box = mkEl("div", { class: "kb-list" });
  const draw = (id) => {
    if (!id) found = keyActs().filter((a) => keyFits(q, keyCaps(a[0]), a[2]));
    box.replaceChildren(...KEY_GROUPS.map(([title, ids]) => [title, found.filter((a) => ids.includes(a[0]))]).filter((g) => g[1].length).map(([title, acts]) => fmGroup({ title }, acts.map((a) => keyRow(a, draw)))),
      ...keysFixed().map(([title, rows]) => [title, rows.filter(([k, what, when]) => keyFits(q, k, what, when || ""))]).filter((g) => g[1].length).map(([title, rows]) => fmGroup({ title, badge: "Can't be changed" }, rows.map(([k, what, when]) => fmRow({ title: what, desc: when, ctl: fmKeys(k) })))));
    if (!box.children.length) box.append(keyNone());
    if (keysReset) keysReset.disabled = !keysMine().length;
    const b = id && $("us-key-" + id);
    if (b) b.focus({ preventScroll: true });
  };
  draw();
  el.append(lsFind({ label: "Search shortcuts", input: (v) => { q = v; draw(); } }), box);
}
// one shortcut. done(id): it changed, draw them again
function keyRow([id, d, what], done) {
  const caps = keyCaps(id), [name, more] = what.split(": "), hint = "Esc keeps it as it was. Backspace turns it off.";
  let offer = null; // [the keys, whose they are now]: Enter takes them over
  const say = mkEl("p", { class: "fm-d kb-say", role: "status", hidden: true });
  const btn = mkEl("button", { type: "button", id: "us-key-" + id, class: "kb-key", title: "Change it" });
  const waiting = () => btn.classList.contains("on"), tell = (text) => { say.hidden = !text; say.textContent = text; };
  const show = () => { offer = null; btn.classList.remove("on"); btn.replaceChildren(caps.length ? fmKeys(caps) : "Off"); btn.setAttribute("aria-label", `${name}: ${caps.length ? caps.join(" + ") : "off"}. Press to change it`); tell(""); };
  const wait = (text = hint) => { btn.classList.add("on"); btn.replaceChildren("Press the keys…"); btn.setAttribute("aria-label", `${name}: press the new keys`); tell(text); };
  const taken = (k) => { const other = keyActs().find((a) => a[0] !== id && k && keyOf(a[0]) === k); offer = other ? [k, other[0]] : null; return other ? `${keyParts(k, KEY_MAC).join(" + ")} is used for “${keyTitle(other[0])}”. Press Enter to use it here instead, or press other keys.` : ""; };
  show();
  btn.onclick = () => { if (!waiting()) wait(); };
  btn.onblur = () => { if (waiting()) show(); };
  btn.onkeydown = (e) => {
    if (!waiting() || e.isComposing || e.key === "Tab") return; // (Tab moves on: onblur puts it back)
    e.preventDefault(); e.stopPropagation();
    if (e.key === "Escape") return show();
    if (e.key === "Backspace" && !e.ctrlKey && !e.altKey && !e.metaKey) { setKey(id, ""); return done(id); }
    if (e.key === "Enter" && offer) { setKey(offer[1], ""); setKey(id, offer[0] === d ? null : offer[0]); toast(`“${keyTitle(offer[1])}” has no shortcut now`); return done(id); }
    if (["Control", "Shift", "Alt", "Meta", "AltGraph", "CapsLock"].includes(e.key) || e.repeat) { const held = [(e.ctrlKey || e.metaKey) && MOD_KEY, e.altKey && (KEY_MAC ? "⌥" : "Alt"), e.shiftKey && "Shift"].filter(Boolean); if (held.length && !e.repeat) btn.replaceChildren(fmKeys([...held, "…"])); return; }
    const c = keyCombo(e), no = keyRefused(c) || taken(c);
    if (no) { if (keyRefused(c)) offer = null; btn.replaceChildren(c && !keyRefused(c) ? fmKeys(keyParts(c, KEY_MAC)) : "Press the keys…"); return tell(no); }
    setKey(id, c === d ? null : c);
    done(id);
  };
  btn.onkeyup = (e) => { if (waiting() && !offer && ["Control", "Shift", "Alt", "Meta"].includes(e.key) && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) btn.replaceChildren("Press the keys…"); };
  const small = (icon, label, run) => mkEl("button", { type: "button", class: "icon-btn kb-act", ico: icon, title: label, "aria-label": `${name}: ${label}`, onclick: run });
  const row = fmRow({ title: name, desc: more && more[0].toUpperCase() + more.slice(1), cls: "kb-row", ctl: [
    id in prefs.keys && small("undo", `Back to ${keyParts(d, KEY_MAC).join(" + ")}`, () => { const no = taken(d); if (no) { btn.focus(); const o = offer; wait(no); offer = o; return; } setKey(id, null); done(id); }),
    caps.length > 0 && small("x", "Turn it off", () => { setKey(id, ""); done(id); }), btn] });
  row.querySelector(".fm-text").append(say);
  return row;
}
// all of them to look at (Ctrl+/), in columns
export function shortcutSheet() {
  closeMenu();
  const box = mkEl("div", { class: "kb-sheet" });
  const draw = (q) => {
    const groups = [...KEY_GROUPS.map(([title, ids]) => [title, keyActs().filter((a) => ids.includes(a[0])).map(([id, , what]) => [keyCaps(id), ...what.split(": ")]).filter((x) => x[0].length)]), ...keysFixed()]
      .map(([title, rows]) => [title, rows.filter(([k, what, when]) => keyFits(q, k, what, when || ""))]).filter((g) => g[1].length);
    box.replaceChildren(...(groups.length ? groups.map(([title, rows]) => fmGroup({ title }, rows.map(([k, what, when]) => fmRow({ title: what, desc: when && when[0].toUpperCase() + when.slice(1), ctl: fmKeys(k) })))) : [keyNone()]));
  };
  draw("");
  const w = dialogBox({ id: "dlgKeys", title: "Keyboard shortcuts", icon: "keyboard", size: "xl", tools: [{ icon: "edit", label: "Change the shortcuts", run: () => { w.close(); openUserSettings("keybinds"); } }],
    body: [lsFind({ label: "Search shortcuts", input: draw }), box] });
}
// Escape closes only the TOPMOST modal dialog. The browser's own Escape (close watchers) closes every dialog of one
// "group", and dialogs opened without a click or key press in between (after an await, from a timer) share a group,
// so a confirm over Server settings could take both with it. We cancel the key and send the top dialog its cancel
// event ourselves: its oncancel handlers run as before, and preventDefault there still keeps it open. Things that
// handle Escape themselves (menus, the emoji picker, popups, the image viewer) preventDefault first or are skipped.
export function wireDialogEsc() {
  const DP = window.HTMLDialogElement && HTMLDialogElement.prototype;
  if (!DP || !DP.showModal || DP.showModal.escStack) return;
  const real = DP.showModal, shut = DP.close;
  DP.showModal = function (...args) {
    const res = real.apply(this, args);
    const i = DLG_STACK.indexOf(this);
    if (i >= 0) DLG_STACK.splice(i, 1);
    DLG_STACK.push(this);
    return res;
  };
  DP.showModal.escStack = true;
  DP.close = function (...args) { return goBack(() => shut.apply(this, args)); }; // (the browser gives the focus back while it closes)
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
    if (menuEl || $("viewer") || document.querySelector(".ctx:not([aria-hidden=true])")) return; // a menu / picker / viewer over the dialog: theirs (a fading one is gone)
    const d = topDialog();
    if (!d) return;
    e.preventDefault(); // no native close request: it could close more than this one
    askClose(d);
  });
}
export function wireShortcuts() {
  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.isComposing) return;
    const open = topDialog(); // (the window on top: one that lies under it isn't what the keys are for)
    if (e.key === "Escape") { if (!open && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) escMarkRead(e); return; }
    const c = keyCombo(e), act = c && KEY_ACTS.find((a) => keyOf(a[0]) === c);
    if (!act) return;
    const run = {
      quick: () => { if (!open) return () => quickSwitcher(); return open.id === "dlgQuick" ? () => open.close() : null; },
      list: () => { if (!open) return shortcutSheet; return open.id === "dlgKeys" ? () => open._w.close() : open.id === "dlgUser" ? () => usGo("keybinds") : null; }, // the list is a section there
      settings: () => { if (!open) return () => openUserSettings(); return open.id === "dlgUser" ? () => { if (!saveHolds(open)) closeUserSettings(); } : null; },
      side: () => !open && toggleSide,
      chUp: () => !open && (() => stepChannel(-1)), chDown: () => !open && (() => stepChannel(1)),
      unUp: () => !open && (() => stepUnread(-1)), unDown: () => !open && (() => stepUnread(1)),
      srvUp: () => !open && (() => stepServer(-1)), srvDown: () => !open && (() => stepServer(1)),
      areaNext: () => !open && areasFree() && (() => areaStep(1)), areaPrev: () => !open && areasFree() && (() => areaStep(-1)),
    }[act[0]]; // ("flash" is notes/hidden.js's)
    const go = run && run();
    if (!go) return;
    e.preventDefault();
    go();
  });
}
