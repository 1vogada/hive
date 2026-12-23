import { $ } from "../core/constants.js";
import { copy, rangeFill, store } from "../core/helpers.js";
import { saveHolds } from "../ui/save-bar.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { closeMenu } from "../kit/menu.js";
import { account } from "../account/accounts.js";
import { phoneLayout } from "../render/panes.js";
import { customText, mePic } from "../menus/me.js";
import { usKeybinds, usKeybindsTools } from "./shortcuts.js";
import { drawFrame, frameFocus, frameNews, frameSection, settingsDialog } from "./frame.js";
import { setFlash, usFindEntries } from "./search.js";
import { usAccount, usLogout, usProfile } from "./tab-account.js";
import { usPrivacy } from "./tab-privacy.js";
import { usData } from "./tab-data.js";
import { usAppearance, usAppearanceTools } from "./tab-appearance.js";
import { usAccessibility } from "./tab-accessibility.js";
import { usMenus, usMenusSub } from "./tab-menus.js";
import { usMessages } from "./tab-messages.js";
import { usThemeSub } from "./theme-editor.js";
import { usNotifications } from "./tab-notifications.js";
import { usLanguage, usStatus, usVersion } from "./tab-more.js";
import { usChatbox } from "./chatbox-layout.js";
import { usCalls } from "../calls/settings.js";
import { usPlugins, usPluginsSub, usPluginsTools } from "../plugins/settings.js";
import { usAi } from "../plugins/ai-provider.js";

// ---------- user settings page ----------
// Full screen like Server settings (a modal <dialog>: Esc closes it, focus stays inside), with a
// nav grouped like Discord's: User settings, App settings, then Log out and the version.
// Every control calls the same setters as the quick menus and the small dialogs (setName via the
// profile editor, setTheme, setEmojiStyle, setEmojiMine, setLook, setStatus, setCustom, setSound*,
// setKeywords, setLevel, setDefaultLevel, setClock, accountDialog, signOutRun...), so localStorage and
// the account's settings sync see exactly the same changes as before.
// Phones (≤ 680 px): the nav is the first screen and a section opens over it with a back button.
const US_TAB_KEY = "hive-us-tab"; // the last section, this browser only
// (settings regroup) three groups: about you, how the app looks and behaves, plugins. lead: the line under a page's
// title (pages that open with their own explanation have none). Every page's sections are an usH heading, mostly
// followed by one usP line; the settings search (US_FIND) jumps to those headings and to row titles.
export const US_TABS = [
  { group: "User settings" },
  { id: "account", label: "My Account", icon: "user", render: usAccount, lead: "Your Hive account, password, recovery and the key that signs what you send." },
  { id: "profile", label: "Profile", icon: "smile", render: usProfile, lead: "How everyone in your servers sees you. Encrypted, like your messages." },
  { id: "status", label: "Status", icon: "moon", render: usStatus, lead: "Online, idle, do not disturb or invisible, and a custom status line." },
  { id: "privacy", label: "Privacy & Safety", icon: "shield", render: usPrivacy, lead: "Who can reach you, what others can see, and which channels aren't encrypted." },
  { id: "data", label: "Devices & Data", icon: "database", render: usData, lead: "What Hive keeps in this browser: export, import, install, or clear it." },
  { group: "App settings" },
  { id: "appearance", label: "Appearance", icon: "palette", render: usAppearance, sub: usThemeSub, tools: usAppearanceTools, lead: "Theme, background, icons and emoji style." },
  { id: "menus", label: "Menus", icon: "list", render: usMenus, sub: usMenusSub, lead: "What is in the menus you open with a right-click, a long press or a ⋯ button." },
  { id: "accessibility", label: "Accessibility", icon: "access", render: usAccessibility, lead: "Motion, theme effects, text size and contrast, in one place." },
  { id: "messages", label: "Messages", icon: "chat", render: usMessages, lead: "How messages look for you: layout, formatting, embeds, file previews and greentext." },
  { id: "chatbox", label: "Chat box", icon: "edit", render: usChatbox, lead: "Writing and sending: Enter, typing helpers, preview before sending, and the message box's buttons." }, // (chat box settings)
  { id: "notifications", label: "Notifications & Sounds", icon: "bell", render: usNotifications, lead: "Popups, sounds, keyword alerts and how much each server notifies you." },
  { id: "calls", label: "Voice & Video", icon: "mic", render: usCalls, lead: "Microphone, camera and speakers for calls, and what rings." },
  { id: "language", label: "Language & Time", icon: "globe", render: usLanguage, lead: "How times and dates are written." },
  { id: "keybinds", label: "Keybinds", icon: "keyboard", render: usKeybinds, tools: usKeybindsTools, lead: "Click a shortcut, then press the new keys. They are the same on every device you're signed in on." },
  { group: "Plugins & AI" },
  { id: "plugins", label: "Plugins", icon: "puzzle", render: usPlugins, sub: usPluginsSub, tools: usPluginsTools, lead: "More features, each walled off in a sandbox: none of them sees your keys." }, // (plugins)
  { id: "ai", label: "AI keys", icon: "sparkle", render: usAi, lead: "Your own key for an AI provider, for the plugins you let use it." }, // (AI provider for plugins)
];
// old section ids (deep links, a saved last section) → [section, heading to jump to]
export const US_ALIAS = { sounds: ["notifications", "Sounds"], a11y: ["accessibility"], access: ["accessibility"], display: ["messages"] };
export const usTabOf = (id) => US_TABS.find((t) => t.id && t.id === id);
const usResolve = (id) => (usTabOf(id) ? [id, ""] : Object.prototype.hasOwnProperty.call(US_ALIAS, id || "") ? [US_ALIAS[id][0], US_ALIAS[id][1] || ""] : [null, ""]);
export const US = { tab: "account", sub: "", inSection: true, seq: 0, ver: null, q: "" };
US.tab = usResolve(store.get(US_TAB_KEY))[0] || "account";
export const usIsOpen = () => { const d = $("dlgUser"); return !!(d && d.open); };
// tab: open that section (an old id lands where that is now, US_ALIAS); without it the last one (on a phone: the
// section list). anchor: a heading or row title in it to scroll to and flash (setFlash). sub: a page inside that page
export function openUserSettings(tab, anchor = "", sub = "") {
  closeMenu();
  const now = $("dlgUser");
  if (now && now.open && saveHolds(now)) return false; // (a button in a message over it: what isn't saved comes first)
  const dlg = settingsDialog("dlgUser", "User settings");
  const [t, a] = usResolve(typeof tab === "string" ? tab : "");
  if (t) US.tab = t;
  if (!usTabOf(US.tab)) US.tab = "account";
  US.sub = sub;
  US.inSection = !!t || !phoneLayout();
  if (!dlg.open) US.q = ""; // a fresh search each time the page opens
  usRenderSection({ nav: true });
  if (!dlg.open) dlg.showModal();
  frameFocus($("dlgUser"));
  if (t && (anchor || a)) usJump(anchor || a);
}
export function closeUserSettings() { const d = $("dlgUser"); if (d && d.open) d.close(); }
// another page of the open settings, or a page inside one. Not while something on this one isn't saved: asked for once more, it
// goes (kit: saveHolds). sure: it goes at once
export function usGo(id, anchor = "", sub = "", { sure = false } = {}) {
  const [t, a] = usResolve(id);
  if (!t || (!sure && saveHolds($("dlgUser")))) return;
  US.tab = t; US.sub = sub; US.inSection = true;
  store.set(US_TAB_KEY, t);
  usRenderSection();
  if (phoneLayout()) frameFocus($("dlgUser"));
  if (anchor || a) usJump(anchor || a);
}
// scroll to a heading / setting in the open section and flash it; the focus goes to its control (or the heading)
export function usJump(title) {
  const d = $("dlgUser");
  const body = d && d.querySelector(".us-body");
  if (body) setFlash(body, title);
}
// redraw after a change made elsewhere (sign in, synced settings...); not over a half-edited profile
export function usRefresh({ nav = false } = {}) { if (US.tab !== "profile" || nav) frameNews($("dlgUser"), () => usRenderSection({ keepScroll: true })); }
// the tabs as the frame wants them: each with its group
const usNavTabs = () => { let grp = ""; return US_TABS.flatMap((t) => { if (t.group) { grp = t.group; return []; } return [{ ...t, grp }]; }); };
export function usRenderSection({ keepScroll = false, nav = false } = {}) {
  const d = $("dlgUser");
  if (!d) return;
  const t = usTabOf(US.tab) || usTabOf("account");
  drawFrame(d, {
    key: "user", title: "Settings", label: "Settings sections", tabs: usNavTabs(),
    card: { key: [S.name, S.pic, customText(), account.token, account.user].map(String).join("|"), pic: mePic, title: S.name || "You", sub: account.token ? "@" + account.user : "Not signed in", tip: "Your profile", run: () => usGo("profile") }, on: t.id, sub: US.sub, up: () => usGo(t.id), inSection: US.inSection, keepScroll, nav,
    go: (id) => usGo(id), back: () => { US.inSection = false; frameSection(d, false); }, close: closeUserSettings, render: (el) => t.render(el, US.sub),
    search: { q: US.q, entries: usFindEntries, onQuery: (q) => { US.q = q; } },
    foot: { key: !!account.token, make: () => {
      const ver = mkEl("div", { class: "us-ver" });
      usVersion(ver);
      return [...(account.token ? [mkEl("button", { type: "button", class: "us-tab us-logout", text: "Log out", onclick: usLogout })] : []), ver];
    } },
  });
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
    id ? mkEl("label", { class: "us-row-title", for: id, itext: title }) : mkEl("div", { class: "us-row-title", itext: title }),
    desc && mkEl("p", { class: "us-desc", id: did, text: desc }));
  const row = mkEl("div", { class: "us-row" + (cls ? " " + cls : "") }, text, ctl && mkEl("div", { class: "us-row-ctl" }, ctl));
  if (did) { const c = row.querySelector("#" + id); if (c) c.setAttribute("aria-describedby", did); }
  return row;
}
function usSwitch(id, on, onchange) {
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
function usRange(id, min, max, value, unit, oninput, onchange) {
  const out = mkEl("output", { class: "us-out", for: id, text: value + unit });
  const r = mkEl("input", { type: "range", id, min, max, step: 1, class: "us-range" });
  r.value = value;
  r.setAttribute("aria-valuetext", value + unit);
  r.oninput = () => { out.textContent = r.value + unit; r.setAttribute("aria-valuetext", r.value + unit); rangeFill(r); if (oninput) oninput(+r.value); };
  if (onchange) r.onchange = () => onchange(+r.value);
  rangeFill(r);
  return mkEl("div", { class: "us-range-wrap" }, r, out);
}
function usSelect(id, opts, value, onchange) {
  const s = mkEl("select", { id, class: "us-select" });
  for (const [v, label] of opts) s.append(mkEl("option", { value: v, text: label }));
  s.value = value;
  s.onchange = () => onchange(s.value);
  return s;
}
export const usBtn = (text, onclick, cls = "") => mkEl("button", { type: "button", class: cls, text, onclick });
function usCopyVal(value, msg, cls = "") {
  return mkEl("div", { class: "us-copy" }, mkEl("code", { class: cls, text: value || "…" }), usBtn("Copy", () => copy(value, msg)));
}
function usPill(text, kind = "") { return mkEl("span", { class: "us-pill" + (kind ? " " + kind : ""), text }); }
