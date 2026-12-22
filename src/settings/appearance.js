import { DEMO } from "../core/constants.js";
import { rangeFill } from "../core/helpers.js";
import { S } from "../core/state.js";
import { EMOJI_PACKS } from "../ui/emoji-packs.js";
import { memberActions } from "../server/members.js";
import { applyTheme, setEmojiMine, setEmojiStyle, setTheme } from "./sound-theme.js";
import { closeMenu, menuEl, openMenu } from "../ui/menus.js";
import {
  MENU_GROUPS, MENU_MIN, MENU_OPEN, menuGroupOf, menuGroups, menuOpenState, messageMenu, normMenus, resetMenuSections,
  setMenusGrouped,
} from "../ui/grouped-menus.js";
import { categoryMenu, channelMenu, memberMenu, serverMenuAt } from "../ui/context-menus.js";
import { cfDialog, elt, prefs, savePrefs, setIconMode } from "./prefs.js";
import { openUserSettings } from "./page.js";
import { themeChoices } from "./tab-appearance.js";
import { setMsPref } from "./message-style.js";
import { dmMenu } from "../dm/home.js";

// ---------- appearance ----------
// prefs.look: compact (no avatars, tighter rows), font (chat text, 12-20 px), spacing (px between
// message groups, 0-24), motion: "system" (follow the OS reduced-motion setting) | "reduce" | "full"
const LOOK_DEFAULT = { compact: false, font: 15, spacing: 10, motion: "system" };
export function applyLook() {
  const root = document.documentElement, L = prefs.look;
  root.style.setProperty("--chat-font", L.font + "px");
  root.style.setProperty("--group-gap", L.spacing + "px");
  root.classList.toggle("compact", L.compact);
  root.classList.toggle("reduce-motion", L.motion === "reduce");
  root.classList.toggle("full-motion", L.motion === "full");
  HiveTheme.setFxMode(prefs.fx, L.motion); // effect themes move only when animations are allowed
}
export function setLook(k, v) { prefs.look[k] = v; savePrefs(); applyLook(); }
export function resetLook() { prefs.look = { ...LOOK_DEFAULT }; savePrefs(); applyLook(); }
// (grouped menus) for tests: the toggle, the classifier and the menus that use it
if (DEMO && window.hiveTest) Object.assign(window.hiveTest, { menuGroups, menuGroupOf, menuOpenState, normMenus, setMenusGrouped, resetMenuSections, openMenu, closeMenu,
  channelMenu, categoryMenu, messageMenu, memberMenu, memberActions, serverMenuAt, dmMenu, MENU_GROUPS, MENU_OPEN, MENU_MIN, menuEl: () => menuEl });
export function appearanceDialog() {
  const dlg = cfDialog("dlgLook");
  const field = (label, ctl, extra) => elt("label", { className: "cf-field" }, elt("span", { textContent: label }), elt("span", { className: "cf-ctl" }, ctl, extra));
  const select = (opts, value, onchange) => {
    const s = elt("select", { className: "cf-select" });
    for (const [v, label] of opts) s.append(elt("option", { value: v, textContent: label }));
    s.value = value;
    s.onchange = () => onchange(s.value);
    return s;
  };
  const check = (on, onchange) => { const c = elt("input", { type: "checkbox", className: "us-switch", role: "switch", checked: on }); c.onchange = () => onchange(c.checked); return c; };
  const range = (min, max, value, onchange) => {
    const out = elt("output", { className: "cf-out", textContent: value + "px" });
    const r = elt("input", { type: "range", min, max, step: 1, value, className: "cf-range" });
    r.oninput = () => { out.textContent = r.value + "px"; rangeFill(r); onchange(+r.value); };
    rangeFill(r);
    return [r, out];
  };
  const look = setLook;
  const theme = select(themeChoices(), HiveTheme.known(S.theme, prefs.themes) ? S.theme : "system", setTheme);
  const emoji = select(Object.entries(EMOJI_PACKS).map(([k, p]) => [k, p.label]), S.emoji, setEmojiStyle);
  const icons = select([["hive", "Hive icons"], ["emoji", "Emoji"]], prefs.icons, setIconMode); // (UI icons)
  const mine = check(S.emojiMine, (on) => setEmojiMine(on));
  const compact = check(prefs.look.compact, (on) => look("compact", on));
  const [font, fontOut] = range(12, 20, prefs.look.font, (v) => look("font", v));
  const [gap, gapOut] = range(0, 24, prefs.look.spacing, (v) => look("spacing", v));
  const motion = select([["system", "Match my system"], ["reduce", "Reduce motion"], ["full", "Allow animations"]], prefs.look.motion, (v) => look("motion", v));
  const menus = check(prefs.menus.grouped, setMenusGrouped); // (grouped menus)
  const fxSel = select([["full", "Full"], ["calm", "Calm (no motion)"], ["off", "Off"]], prefs.fx, (v) => { prefs.fx = v; savePrefs(); applyTheme(); }); // (effect themes)
  const bubSel = select([["theme", "Theme default"], ["on", "Always"], ["off", "Never"]], prefs.chat.bub, (v) => setMsPref("bub", v)); // (message style)
  const cardSel = select([["theme", "Theme default"], ["on", "Always"], ["off", "Never"]], prefs.chat.mcard, (v) => setMsPref("mcard", v)); // (message cards)
  const done = elt("button", { className: "primary", type: "button", textContent: "Done" });
  const reset = elt("button", { className: "ghost", type: "button", textContent: "Reset layout" });
  done.onclick = () => dlg.close();
  reset.onclick = () => { resetLook(); appearanceDialog(); };
  const more = elt("button", { className: "link-btn", type: "button", textContent: "Custom themes and backgrounds…", onclick: () => { dlg.close(); openUserSettings("appearance"); } });
  dlg.append(
    elt("h3", { textContent: "Appearance" }),
    field("Theme", theme),
    field("Theme effects (✨ themes)", fxSel),
    more,
    field("UI icons", icons),
    field("Emoji style", emoji),
    field("Use my emoji style for everyone's messages", mine),
    elt("div", { className: "sep" }),
    field("Compact mode (no avatars, tighter rows)", compact),
    field("Message bubbles", bubSel),
    field("Message cards", cardSel),
    field("Message text size", font, fontOut),
    field("Space between message groups", gap, gapOut),
    field("Animations", motion),
    field("Group long right-click menus into sections", menus),
    // (settings regroup) where the rest of these live in Settings
    elt("button", { className: "link-btn", type: "button", textContent: "More: motion, text size and contrast (Accessibility)…", onclick: () => { dlg.close(); openUserSettings("accessibility"); } }),
    elt("div", { className: "row end" }, reset, done),
  );
  dlg.showModal();
  done.focus();
}
