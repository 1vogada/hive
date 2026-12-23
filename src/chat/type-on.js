import { $ } from "../core/constants.js";
import { isTouch } from "../core/helpers.js";
import { topDialog, walked } from "../kit/float.js";
import { menuEl } from "../kit/menu.js";
import { keyCombo } from "../settings/keys.js";
import { boxShut } from "./extras.js";
import { chats, onRow, seen } from "./row-keys.js";

// ---------- which message box the letters go to ----------
// A letter typed while nothing has the focus, or a message, or something that was only clicked, goes into the message box of the
// chat that was used last (Ctrl+V too). Only into that one: a letter that is lost is better than one in another chat. So
// - when it can't be written in, or something lies on top of it, the letter goes nowhere
// - what one writes in can go away by itself: a channel or a thread is deleted, a role is taken away, a window closes. The next letters
//   were meant for that, so they go nowhere either, until something is clicked or gets the focus
let used = null; // the box of the chat that was used last. null: the one in the middle, main chat or my notes
let lost = false; // that chat went away by itself
let clicks = 0; // how often something was clicked
let wrote = null; // the field that is being written in: nothing was clicked since the last letter, nor Enter, Esc or Tab pressed
const FIELD = "textarea, [contenteditable], input:not([type=checkbox], [type=radio], [type=range], [type=button], [type=submit], [type=file], [type=color])";
const usedNow = () => used || (chats.find((c) => $("main").contains(c.log) && seen(c.ta)) || {}).ta || null;
function use(el) { const p = el.closest && el.closest("#threadPane, #splitPane, #main"), c = p && chats.find((x) => p.contains(x.log) && seen(x.log)); if (c) used = c.ta; }
// something lies on it: a list that slid in over the chat, a picture, a voice message being recorded
const covered = (ta) => { const r = ta.getBoundingClientRect(); return ![0.1, 0.5, 0.9].some((f) => document.elementFromPoint(r.left + r.width * f, r.top + r.height / 2) === ta); };
export function toBox(ta) { if (!ta || boxShut(ta) || !seen(ta) || covered(ta)) return false; ta.focus(); return true; }

// a chat was opened by hand: its box is the one from now on. It gets the focus (box false: something else in the chat does), at once
// and again when what this gives back is called: the chat has loaded, perhaps the box is only there now. Not when they went on to
// something else meanwhile, and not on a phone, whose keyboard would come up
export function useBox(ta, box = true) {
  used = ta; lost = false; wrote = null;
  if (!box || isTouch) return () => {};
  ta.focus();
  const had = document.activeElement, was = clicks;
  return () => { if (!lost && clicks === was && [had, document.body].includes(document.activeElement)) ta.focus(); };
}
// what this box belongs to went away by itself, and another chat is in its place
export function boxLost(ta) {
  const a = document.activeElement;
  if (a === ta) ta.blur(); else if (a.matches(FIELD) || usedNow() !== ta) return;
  lost = true;
}
// back into the box after something that took a moment (a message was sent), unless they went on to something else meanwhile
export function boxAgain(ta) { const a = document.activeElement; if (!lost && (a === document.body || ta.form.contains(a))) ta.focus(); }

const MAC = /Mac|iPhone|iPad/.test(navigator.platform || "");
function typeOn(e) {
  if (e.defaultPrevented || e.isComposing || menuEl || $("viewer") || topDialog()) return;
  const graph = !!(e.getModifierState && e.getModifierState("AltGraph")), mod = e.ctrlKey || e.metaKey;
  // (Ctrl+V by its key: with Cyrillic letters on the keyboard it is Ctrl+В)
  const paste = keyCombo(e) === "Mod+V", letter = (!mod || graph) && (!e.altKey || graph || MAC) && ((e.key !== " " && [...e.key].length === 1) || e.key === "Dead");
  if (!paste && !letter) return;
  const a = document.activeElement, to = usedNow();
  if (a && a !== document.body && !onRow(a) && (a.matches(FIELD + ", select, iframe") || walked())) return;
  if (!lost && (!wrote || wrote === to)) toBox(to); // (the letter itself follows the focus)
}

const gone = (x) => !seen(x) || !!x.closest("[data-m-ghost], [inert]");
export function wireTypeOn() {
  addEventListener("input", (e) => { if (e.isTrusted) wrote = e.target.matches(FIELD) ? e.target : null; }, true);
  addEventListener("pointerdown", (e) => { clicks++; wrote = null; lost = false; use(e.target); }, true);
  // (its ✕, another page: closed by hand. Not by a click into a field: the look afterwards can come late, when it closed by itself)
  addEventListener("click", (e) => { if (e.isTrusted) wrote = null; if (!e.target.matches(FIELD)) setTimeout(() => { if (used && !seen(used)) used = null; }); }, true);
  addEventListener("focusin", (e) => {
    // (a window that closes gives the focus back to where it was before, and that may be a message box)
    if (wrote && e.target !== wrote && gone(wrote) && chats.some((c) => c.ta === e.target)) return e.target.blur();
    if (e.target !== wrote) wrote = null;
    lost = false; use(e.target);
  }, true);
  // (a plugin's frame, a video: what is typed in there never gets here, so all that can be known is that it had the keys)
  addEventListener("blur", () => setTimeout(() => { if (document.activeElement && document.activeElement.matches("iframe")) { wrote = null; lost = true; } }));
  addEventListener("keydown", (e) => { if (["Enter", "Escape", "Tab"].includes(e.key)) wrote = null; }, true);
  addEventListener("keydown", typeOn); // (after everything else: whatever the key means to someone else comes first)
}
