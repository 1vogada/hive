import { prefs, savePrefs } from "./prefs.js";

// ---------- hide the chat when you look away ----------
// prefs.blur (Privacy & Safety, off by default): while Hive's window isn't the one in front, everything someone wrote is
// blurred (html.look-away, css/comfort.css). At once, without an animation, so a window switcher's picture is blurred too.
export function lookAway() { document.documentElement.classList.toggle("look-away", prefs.blur && (document.hidden || !document.hasFocus())); }
export function setBlur(on) { prefs.blur = on; savePrefs(); lookAway(); }
export function wireLookAway() {
  addEventListener("focus", lookAway);
  // a click into a video embed (an iframe) takes the focus too, but the window stays in front: document.hasFocus() knows
  addEventListener("blur", () => { lookAway(); setTimeout(lookAway, 0); });
  document.addEventListener("visibilitychange", lookAway);
  lookAway();
}
