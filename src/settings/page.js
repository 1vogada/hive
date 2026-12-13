import { $ } from "../core/constants.js";
import { copy, store } from "../core/helpers.js";
import { account } from "../account/accounts.js";
import { mkEl } from "../server/settings-dialog.js";
import { closeMenu } from "../ui/menus.js";
import { setFlash, setSearchBox, usFindEntries } from "./search.js";
import { usAccount, usData, usLogout, usPrivacy, usProfile } from "./tab-account.js";
import { usAccessibility, usAppearance } from "./tab-appearance.js";
import { usMessages } from "./tab-messages.js";
import { usKeybinds, usLanguage, usNotifications, usStatus, usVersion } from "./tab-more.js";
import { usChatbox } from "./chatbox-layout.js";
import { usPlugins } from "../plugins/settings.js";
import { usAi } from "../plugins/ai-provider.js";

// ---------- user settings page ----------
// Full screen like Server settings (a modal <dialog>: Esc closes it, focus stays inside), with a
// nav grouped like Discord's: User settings, App settings, then Log out and the version.
// Every control calls the same setters as the quick menus and the small dialogs (setName via the
// profile editor, setTheme, setEmojiStyle, setEmojiMine, setLook, setStatus, setCustom, setSound*,
// setKeywords, setLevel, setDefaultLevel, setClock, accountDialog, signOut...), so localStorage and
// the account's settings sync see exactly the same changes as before.
// Phones (≤ 680 px): the nav is the first screen and a section opens over it with a back button.
const US_TAB_KEY = "hive-us-tab"; // the last section, this browser only
// (settings regroup) three groups: about you, how the app looks and behaves, plugins. lead: the line under a page's
// title (pages that open with their own explanation have none). Every page's sections are an usH heading, mostly
// followed by one usP line; the settings search (US_FIND) jumps to those headings and to row titles.
export const US_TABS = [
  { group: "User settings" },
  { id: "account", label: "My Account", render: usAccount, lead: "Your Hive account, password, recovery and the key that signs what you send." },
  { id: "profile", label: "Profile", render: usProfile },
  { id: "status", label: "Status", render: usStatus, lead: "Online, idle, do not disturb or invisible, and a custom status line." },
  { id: "privacy", label: "Privacy & Safety", render: usPrivacy, lead: "Who can reach you, what others can see, and which channels aren't encrypted." },
  { id: "data", label: "Devices & Data", render: usData, lead: "What Hive keeps in this browser: export, import, install, or clear it." },
  { group: "App settings" },
  { id: "appearance", label: "Appearance", render: usAppearance, lead: "Theme, background, menus, icons and emoji style." },
  { id: "accessibility", label: "Accessibility", render: usAccessibility, lead: "Motion, theme effects, text size and contrast, in one place." },
  { id: "messages", label: "Messages", render: usMessages, lead: "How messages look for you: layout, formatting, embeds, file previews and greentext." },
  { id: "chatbox", label: "Chat box", render: usChatbox, lead: "Writing and sending: Enter, typing helpers, preview before sending, and the message box's buttons." }, // (chat box settings)
  { id: "notifications", label: "Notifications & Sounds", render: usNotifications, lead: "Popups, sounds, keyword alerts and how much each server notifies you." },
  { id: "language", label: "Language & Time", render: usLanguage },
  { id: "keybinds", label: "Keybinds", render: usKeybinds },
  { group: "Plugins & AI" },
  { id: "plugins", label: "Plugins", render: usPlugins }, // (plugins)
  { id: "ai", label: "AI keys", render: usAi }, // (AI provider for plugins)
];
// old section ids (deep links, a saved last section) → [section, heading to jump to]
export const US_ALIAS = { sounds: ["notifications", "Sounds"], a11y: ["accessibility"], access: ["accessibility"], display: ["messages"] };
export const usTabOf = (id) => US_TABS.find((t) => t.id && t.id === id);
const usResolve = (id) => (usTabOf(id) ? [id, ""] : Object.prototype.hasOwnProperty.call(US_ALIAS, id || "") ? [US_ALIAS[id][0], US_ALIAS[id][1] || ""] : [null, ""]);
export const US = { tab: "account", inSection: true, seq: 0, ver: null, q: "" };
US.tab = usResolve(store.get(US_TAB_KEY))[0] || "account";
const usNarrow = () => matchMedia("(max-width: 680px)").matches;
export const usIsOpen = () => { const d = $("dlgUser"); return !!(d && d.open); };
// tab: open that section (an old id lands where that is now, US_ALIAS); without it the last one (on a phone: the
// section list). anchor: a heading or row title in it to scroll to and flash (setFlash)
export function openUserSettings(tab, anchor = "") {
  closeMenu();
  let dlg = $("dlgUser");
  if (!dlg) {
    dlg = mkEl("dialog", { id: "dlgUser", class: "srv-dlg us-dlg", "aria-label": "User settings" });
    document.body.append(dlg);
  }
  const [t, a] = usResolve(typeof tab === "string" ? tab : "");
  if (t) US.tab = t;
  if (!usTabOf(US.tab)) US.tab = "account";
  US.inSection = !!t || !usNarrow();
  if (!dlg.open) US.q = ""; // a fresh search each time the page opens
  renderUserSettings();
  if (!dlg.open) dlg.showModal();
  usFocus();
  if (t && (anchor || a)) usJump(anchor || a);
}
export function closeUserSettings() { const d = $("dlgUser"); if (d && d.open) d.close(); }
export function usGo(id, anchor = "") {
  const [t, a] = usResolve(id);
  if (!t) return;
  US.tab = t; US.inSection = true;
  store.set(US_TAB_KEY, t);
  usRenderSection();
  if (usNarrow()) usFocus();
  if (anchor || a) usJump(anchor || a);
}
// scroll to a heading / setting in the open section and flash it; the focus goes to its control (or the heading)
export function usJump(title) {
  const d = $("dlgUser");
  const body = d && d.querySelector(".us-body");
  if (body) setFlash(body, title);
}
// focus: the open section's back button on a phone, else its nav entry
function usFocus() {
  const d = $("dlgUser");
  if (!d) return;
  const el = usNarrow() && US.inSection ? d.querySelector(".us-back") : US.q.trim() ? d.querySelector(".set-q") : d.querySelector(`.us-tab[data-tab="${US.tab}"]`);
  if (el) el.focus();
}
// redraw after a change made elsewhere (sign in, synced settings...), but not under someone's
// fingers (a focused text box) and not over a half-edited profile
export function usRefresh({ nav = false } = {}) {
  const d = $("dlgUser");
  if (!d || !d.open) return;
  const a = document.activeElement;
  if (a && d.contains(a) && a.matches("input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, select")) return;
  if (US.tab === "profile" && !nav) return;
  if (nav) { const t = a && d.contains(a) && a.dataset ? a.dataset.tab : null; renderUserSettings(); if (t) { const b = d.querySelector(`.us-tab[data-tab="${t}"]`); if (b) b.focus(); } }
  else usRenderSection({ keepScroll: true });
}
function usCloseBtn() {
  return mkEl("button", { type: "button", class: "icon-btn us-close", title: "Close (Esc)", "aria-label": "Close settings", onclick: closeUserSettings },
    mkEl("span", { class: "us-x", ico: "x" }), mkEl("span", { class: "us-esc", text: "ESC" }));
}
function renderUserSettings() {
  const d = $("dlgUser");
  if (!d) return;
  d.textContent = "";
  // (settings search) the box at the top; while it has text, the matches replace the section list
  const tabsBox = mkEl("div", { class: "us-tabs" });
  const search = setSearchBox({ q: US.q, entries: usFindEntries, onQuery: (q) => { US.q = q; tabsBox.hidden = !!q.trim(); } });
  const navIn = mkEl("div", { class: "us-nav-in" },
    mkEl("div", { class: "us-nav-head" }, mkEl("h2", { text: "Settings" }), usCloseBtn()), search.el, tabsBox);
  for (const t of US_TABS) {
    if (t.group) tabsBox.append(mkEl("div", { class: "us-nav-title", text: t.group }));
    else tabsBox.append(mkEl("button", { type: "button", class: "us-tab", "data-tab": t.id, text: t.label, onclick: () => usGo(t.id) }));
  }
  tabsBox.append(mkEl("div", { class: "us-nav-sep", role: "separator" }));
  if (account.token) tabsBox.append(mkEl("button", { type: "button", class: "us-tab us-logout", text: "Log out", onclick: usLogout }));
  const ver = mkEl("div", { class: "us-ver" });
  usVersion(ver);
  tabsBox.append(ver);
  search.draw();
  const nav = mkEl("nav", { class: "us-nav", "aria-label": "Settings sections" }, navIn);
  // ↑ ↓ Home End move between the entries (not inside the search box, which has its own)
  nav.onkeydown = (e) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.target.closest(".set-search")) return;
    const list = [...nav.querySelectorAll(".us-tab")];
    const i = list.indexOf(document.activeElement);
    if (i < 0 && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const j = e.key === "Home" ? 0 : e.key === "End" ? list.length - 1 : (i + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length;
    list[j].focus();
  };
  const body = mkEl("section", { class: "us-body", "aria-labelledby": "usTitle" });
  d.append(mkEl("div", { class: "us-wrap" }, nav, body));
  usRenderSection();
}
export function usRenderSection({ keepScroll = false } = {}) {
  const d = $("dlgUser");
  if (!d || !d.querySelector(".us-body")) return;
  const t = usTabOf(US.tab) || usTabOf("account");
  for (const b of d.querySelectorAll(".us-tab[data-tab]")) {
    const on = b.dataset.tab === t.id;
    b.classList.toggle("on", on);
    if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  }
  d.querySelector(".us-wrap").classList.toggle("in-section", US.inSection);
  const body = d.querySelector(".us-body");
  const old = body.querySelector(".us-scroll");
  const scroll = keepScroll && old ? old.scrollTop : 0;
  body.textContent = "";
  const back = mkEl("button", { type: "button", class: "icon-btn us-back", title: "Back", "aria-label": "Back to all settings", ico: "back", onclick: () => {
    US.inSection = false; usRenderSection();
    const b = US.q.trim() ? d.querySelector(".set-q") : d.querySelector(`.us-tab[data-tab="${US.tab}"]`); if (b) b.focus();
  } });
  const content = mkEl("div", { class: "us-content" });
  t.render(content);
  const scroller = mkEl("div", { class: "us-scroll" },
    mkEl("div", { class: "us-col" }, mkEl("header", { class: "us-head" }, back, mkEl("h2", { id: "usTitle", text: t.label })),
      t.lead ? mkEl("p", { class: "us-desc us-lead", text: t.lead }) : null, content),
    mkEl("div", { class: "us-tools" }, usCloseBtn()));
  body.append(scroller);
  scroller.scrollTop = scroll;
}

// --- building blocks: a section heading, a divider, a setting row, switches, radios, sliders
export const usId = () => "us" + ++US.seq;
export const usH = (text) => mkEl("h3", { class: "us-h", text });
export const usHr = () => mkEl("hr", { class: "us-hr" });
export const usP = (text, cls = "us-desc") => mkEl("p", { class: cls, text });
// title + description on the left, the control on the right; id: the control's id (label + describedby)
export function usRow({ title, desc = "", ctl = null, id = "", cls = "" }) {
  const did = id && desc ? id + "-d" : null;
  const text = mkEl("div", { class: "us-row-text" },
    id ? mkEl("label", { class: "us-row-title", for: id, text: title }) : mkEl("div", { class: "us-row-title", text: title }),
    desc && mkEl("p", { class: "us-desc", id: did, text: desc }));
  const row = mkEl("div", { class: "us-row" + (cls ? " " + cls : "") }, text, ctl && mkEl("div", { class: "us-row-ctl" }, ctl));
  if (did) { const c = row.querySelector("#" + id); if (c) c.setAttribute("aria-describedby", did); }
  return row;
}
export function usSwitch(id, on, onchange) {
  const c = mkEl("input", { type: "checkbox", id, class: "us-switch", role: "switch" });
  c.checked = !!on;
  c.onchange = () => onchange(c.checked);
  return c;
}
// opts: [[value, label, desc?, extra?]]; extra: a node after the label (a ▶ button, a swatch...)
export function usRadios(legend, opts, value, onpick, cls = "") {
  const name = usId();
  const fs = mkEl("fieldset", { class: "us-radios" + (cls ? " " + cls : "") }, mkEl("legend", { class: "us-h", text: legend }));
  for (const [v, label, desc, extra] of opts) {
    const id = usId();
    const r = mkEl("input", { type: "radio", name, id, value: v });
    r.checked = v === value;
    r.onchange = () => { if (r.checked) onpick(v); };
    fs.append(mkEl("div", { class: "us-radio" + (v === value ? " on" : "") }, r,
      mkEl("label", { for: id }, mkEl("span", { class: "us-radio-label", text: label }), desc && mkEl("span", { class: "us-desc", text: desc })), extra));
  }
  fs.addEventListener("change", () => { for (const el of fs.querySelectorAll(".us-radio")) el.classList.toggle("on", el.querySelector("input").checked); });
  return fs;
}
export function usRange(id, min, max, value, unit, oninput, onchange) {
  const out = mkEl("output", { class: "us-out", for: id, text: value + unit });
  const r = mkEl("input", { type: "range", id, min, max, step: 1, class: "us-range" });
  r.value = value;
  r.setAttribute("aria-valuetext", value + unit);
  r.oninput = () => { out.textContent = r.value + unit; r.setAttribute("aria-valuetext", r.value + unit); if (oninput) oninput(+r.value); };
  if (onchange) r.onchange = () => onchange(+r.value);
  return mkEl("div", { class: "us-range-wrap" }, r, out);
}
export function usSelect(id, opts, value, onchange) {
  const s = mkEl("select", { id, class: "us-select" });
  for (const [v, label] of opts) s.append(mkEl("option", { value: v, text: label }));
  s.value = value;
  s.onchange = () => onchange(s.value);
  return s;
}
export const usBtn = (text, onclick, cls = "") => mkEl("button", { type: "button", class: cls, text, onclick });
export function usCopyVal(value, msg, cls = "") {
  return mkEl("div", { class: "us-copy" }, mkEl("code", { class: cls, text: value || "…" }), usBtn("Copy", () => copy(value, msg)));
}
export function usPill(text, kind = "") { return mkEl("span", { class: "us-pill" + (kind ? " " + kind : ""), text }); }
