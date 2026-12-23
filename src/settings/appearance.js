import { prefs, savePrefs } from "./prefs.js";
import { topBarLook } from "../ui/top-bar.js";

// ---------- appearance ----------
// prefs.look: compact (no avatars, tighter rows), font (chat text, 12-20 px), spacing (px between
// message groups, 0-24), motion: "system" (follow the OS reduced-motion setting) | "reduce" | "full"
const LOOK_DEFAULT = { compact: false, font: 15, spacing: 10, motion: "system" };
export function applyLook() {
  const root = document.documentElement, L = prefs.look;
  root.style.setProperty("--chat-font", L.font + "px");
  root.style.setProperty("--group-gap", L.spacing + "px");
  root.classList.toggle("compact", L.compact);
  root.classList.toggle("small-menus", prefs.menus.small);
  topBarLook(); // (other fonts and icons; its order may have come from another device)
  root.classList.toggle("reduce-motion", L.motion === "reduce");
  root.classList.toggle("full-motion", L.motion === "full");
  HiveTheme.setFxMode(prefs.fx, L.motion); // effect themes move only when animations are allowed
}
export function setLook(k, v) { prefs.look[k] = v; savePrefs(); applyLook(); }
export function resetLook() { prefs.look = { ...LOOK_DEFAULT }; savePrefs(); applyLook(); }
