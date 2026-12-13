import { isTouch } from "../core/helpers.js";
import { emojify } from "./emoji-packs.js";
import { icon } from "./icons.js";
import { mkEl } from "../server/settings-dialog.js";
import { actsFill } from "../render/message.js";
import { menuFillGrouped, menuGroups } from "./grouped-menus.js";
import { CEMO_ONE, cemoGlyph, cemoTok } from "../server/emoji.js";
import { motion } from "./motion.js";

// ---------- right-click menus ----------
export let menuEl = null, menuOpenedAt = 0, menuOwner = null;
export let menuShift = false; // the last menu item was Shift+clicked (Delete message: no "are you sure?", like Shift+Delete in Explorer)
// Submenus: an item {label, icon, sub: () => items} opens a second .ctx (.ctx-sub) beside it. Its items:
//   {title} | "-" | {label, run, check: true|false (a tick box), dot: a colour, disabled, title: tooltip
//   (why it's disabled), busy, keep: stays open after run (it redraws from sub(): refreshSubMenu)}
export let menuSub = null;
export function closeSub() {
  if (!menuSub) return;
  const it = menuSub._item;
  menuSub.remove(); menuSub = null;
  if (it) { it.classList.remove("sub-open"); it.setAttribute("aria-expanded", "false"); }
}
export function refreshSubMenu() { if (menuSub && menuSub._fill) menuSub._fill(); }
function openSub(item, it, focus) {
  if (menuSub && menuSub._item === item) {
    if (focus) { const f = menuSub.querySelector("button:not([aria-disabled=true])") || menuSub.querySelector("button"); if (f) f.focus(); }
    return;
  }
  closeSub();
  if (!menuEl || !menuEl.contains(item)) return;
  const m = mkEl("div", { class: "ctx ctx-sub", role: "menu", "aria-label": it.label });
  m._item = item;
  m._fill = () => {
    const keep = m.contains(document.activeElement) ? [...m.querySelectorAll("button")].indexOf(document.activeElement) : -1;
    m.textContent = "";
    for (const x of it.sub() || []) {
      if (!x) continue;
      if (x === "-") { m.append(mkEl("div", { class: "sep" })); continue; }
      if (x.title && !x.label) { m.append(mkEl("div", { class: "label", text: x.title })); continue; }
      const b = mkEl("button", { type: "button", role: x.check != null ? "menuitemcheckbox" : "menuitem", class: (x.disabled ? "dis" : "") + (x.busy ? " busy-item" : "") });
      if (x.check != null) { b.setAttribute("aria-checked", String(!!x.check)); b.append(mkEl("span", { class: "chk" + (x.check ? " on" : ""), "aria-hidden": "true" })); }
      if (x.dot) b.append(mkEl("i", { class: "dot", style: `background:${x.dot}`, "aria-hidden": "true" }));
      else if (x.icon) b.append(mkEl("span", { class: "ico", ico: x.icon }));
      b.append(mkEl("span", { text: x.label }));
      if (x.busy) b.setAttribute("aria-busy", "true");
      // disabled but still hoverable, so the tooltip says why
      if (x.disabled) b.setAttribute("aria-disabled", "true");
      if (x.title) b.title = x.title;
      b.onclick = () => {
        if (x.disabled || x.busy) return;
        if (x.keep) { x.run(); m._fill(); } else { closeMenu(); x.run(); }
      };
      m.append(b);
    }
    emojify(m);
    if (keep >= 0) { const b = m.querySelectorAll("button")[keep]; if (b) b.focus({ preventScroll: true }); }
  };
  m._fill();
  menuEl.parentNode.append(m);
  // beside the item: right, else left; no room for either (a phone): under it
  const a = item.getBoundingClientRect(), p = menuEl.getBoundingClientRect(), r = m.getBoundingClientRect();
  let left = p.right + 2, top = a.top - 7;
  if (left + r.width > innerWidth - 8) left = p.left - r.width - 2;
  if (left < 8) { left = Math.max(8, Math.min(a.left + 24, innerWidth - r.width - 8)); top = a.bottom + 2; }
  if (top + r.height > innerHeight - 8) top = Math.max(8, innerHeight - r.height - 8);
  m.style.left = left + "px"; m.style.top = top + "px";
  menuSub = m;
  item.classList.add("sub-open"); item.setAttribute("aria-expanded", "true");
  m.addEventListener("keydown", (e) => {
    const btns = [...m.querySelectorAll("button")], i = btns.indexOf(document.activeElement);
    if (e.key === "ArrowDown" && btns.length) { e.preventDefault(); btns[(i + 1) % btns.length].focus(); }
    else if (e.key === "ArrowUp" && btns.length) { e.preventDefault(); btns[(i - 1 + btns.length) % btns.length].focus(); }
    else if (e.key === "ArrowLeft" || e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeSub(); item.focus(); }
  });
  if (focus) { const f = m.querySelector("button:not([aria-disabled=true])") || m.querySelector("button"); if (f) f.focus({ preventScroll: true }); }
}
// A second click on the button that opened a menu only closes it. The outside-click close runs on pointerdown,
// before the button's click, so wireMenus remembers that button (menuShutBy) and eats its click.
// clickBtn: the button whose click is being handled right now (set in wireMenus, before its onclick runs)
export let menuOpener = null, menuShutBy = null, clickBtn = null;
// for other modules (an imported variable can't be assigned to): the emoji picker opens a menu of its own (menuOpened), wireMenus
// follows the clicks (setMenuShutBy, setClickBtn)
export function menuOpened(m) { menuEl = m; menuOpenedAt = Date.now(); menuOpener = clickBtn; }
export function setMenuShutBy(b) { menuShutBy = b; }
export function setClickBtn(b) { clickBtn = b; }
export function closeMenu() {
  closeSub();
  if (menuEl) { motion.out(menuEl); menuEl = null; }
  if (menuOwner) { menuOwner.classList.remove("menu-open"); menuOwner = null; }
  menuOpener = null;
}
// items: {label, icon, run, danger, disabled, tip, group} | "-" | {title} | {emojis: [...], pick(e), grid}
// kind: what the menu is about ("channel", "message", ...): with Settings → Appearance → "Group long menus" on,
// a long menu of a known kind is drawn in collapsible sections (see "grouped menus" below). Without it: flat.
export function openMenu(x, y, items, owner, kind) {
  closeMenu();
  const m = document.createElement("div");
  m.className = "ctx";
  m.setAttribute("role", "menu");
  const grouped = menuGroups(items, kind);
  if (grouped) menuFillGrouped(m, grouped, kind);
  else for (const it of items) {
    if (!it) continue;
    if (it === "-") { const d = document.createElement("div"); d.className = "sep"; m.append(d); continue; }
    if (it.title) { const d = document.createElement("div"); d.className = "label"; d.textContent = it.title; m.append(d); continue; }
    if (it.emojis) { m.append(menuEmojiRow(it)); continue; }
    m.append(menuItemBtn(it));
  }
  emojify(m);
  ([...document.querySelectorAll("dialog[open]")].pop() || document.body).append(m);
  const r = m.getBoundingClientRect();
  const left = Math.max(8, Math.min(x, innerWidth - r.width - 8));
  const top = y + r.height > innerHeight - 8 ? Math.max(8, y - r.height) : y;
  m.style.left = left + "px";
  m.style.top = top + "px";
  menuOpened(m);
  if (owner) { menuOwner = owner; actsFill(owner); owner.classList.add("menu-open"); } // (a message row shows its action bar: made now if it wasn't yet)
  // grouped: an emoji row first as before, else the first item of the first open section, else the first header
  const first = grouped ? m.querySelector(".emojis button") || m.querySelector(".ctx-g:not([hidden]) > button") || m.querySelector(".ctx-gh") : m.querySelector("button");
  if (first && !isTouch) first.focus({ preventScroll: true });
  m.addEventListener("keydown", (e) => {
    const btns = [...m.querySelectorAll("button")].filter((b) => !grouped || !b.closest(".ctx-g[hidden]"));
    const i = btns.indexOf(document.activeElement);
    if (e.key === "ArrowDown") { e.preventDefault(); btns[(i + 1) % btns.length].focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); btns[(i - 1 + btns.length) % btns.length].focus(); }
    else if (grouped && (e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.defaultPrevented) {
      // ← closes the section the focus is in (and goes to its header), → on a header opens it
      const a = document.activeElement, sec = a && a.closest(".ctx-g");
      const h = a && a.classList.contains("ctx-gh") ? a : sec && sec.previousElementSibling;
      if (!h || !h._set) return;
      e.preventDefault();
      if (e.key === "ArrowLeft") { h._set(false); h.focus({ preventScroll: true }); }
      else if (a === h) h._set(true);
    }
  });
}
export function menuEmojiRow(it) {
  const row = document.createElement("div"); row.className = "emojis" + (it.grid ? " grid" : "");
  if (it.label) { row.setAttribute("role", "group"); row.setAttribute("aria-label", it.label); }
  for (const e of it.emojis) {
    const b = document.createElement("button"), tok = cemoTok(e);
    if (tok) { b.append(cemoGlyph(tok)); b.title = ":" + CEMO_ONE.exec(tok)[1] + ":"; b.setAttribute("aria-label", b.title); } // a server's own emoji (quick reactions)
    else { b.textContent = e; b.title = e; }
    if (e === "…") b.title = "More emoji"; else if (!tok) b.dataset.e = e; // :name: on hover (emojiHover)
    b.onclick = () => { const keep = it.pick(e); if (!keep) closeMenu(); };
    row.append(b);
  }
  return row;
}
export function menuItemBtn(it) {
  const b = document.createElement("button");
  b.setAttribute("role", "menuitem");
  if (it.danger) b.className = "danger";
  if (it.disabled) { b.classList.add("dis"); b.setAttribute("aria-disabled", "true"); } // still hoverable: tip says why; a run makes it a link
  if (it.tip) b.title = it.tip;
  const ico = document.createElement("span"); ico.className = "ico"; if (it.icon) ico.append(icon(it.icon)); // (UI icons)
  const lab = document.createElement("span"); lab.textContent = it.label;
  b.append(ico, lab);
  if (it.sub) { // a submenu (Roles ▸): opens beside it on hover, click, → or Enter
    b.classList.add("has-sub"); b.setAttribute("aria-haspopup", "menu"); b.setAttribute("aria-expanded", "false");
    b.append(mkEl("span", { class: "sub-arrow", "aria-hidden": "true", text: "▸" }));
    b.onclick = () => openSub(b, it, true);
    if (!isTouch) b.onmouseenter = () => openSub(b, it, false);
    b.onkeydown = (e) => { if (e.key === "ArrowRight") { e.preventDefault(); openSub(b, it, true); } };
  } else {
    b.onclick = (e) => { if (it.disabled && !it.run) return; menuShift = !!(e && e.shiftKey); closeMenu(); it.run(); };
    if (!isTouch) b.onmouseenter = () => { if (menuSub) closeSub(); };
  }
  return b;
}
