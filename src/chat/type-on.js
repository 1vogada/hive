import { $ } from "../core/constants.js";
import { isTouch } from "../core/helpers.js";
import { goingBack, topDialog, walked } from "../kit/float.js";
import { menuEl } from "../kit/menu.js";
import { keyCombo } from "../settings/keys.js";
import { boxShut } from "./extras.js";
import { chats, onRow, seen } from "./row-keys.js";

// ---------- which message box the letters go to ----------
// A letter typed while nothing has the focus, or a message, or something that was only clicked, goes into the message box of the
// chat that was used last (Ctrl+V too). Only into that one: a letter that is lost is better than one in another chat. So
// - the buttons on top, the side panels and the call aren't part of a chat: after a look at them one goes on where one was writing
// - when it can't be written in, or something lies on top of it, the letter goes nowhere
// - what one writes in can go away by itself: a channel or a thread is deleted, a role is taken away, a window closes. The next letters
//   were meant for that, so they go nowhere either, until a chat is used again: clicked, opened, gone to with the keys
let used = []; // the message boxes by when their chat was used, the last one first
let lost = null; // something when that chat went away by itself, or the one that was asked for isn't there yet
let clicks = 0; // how often something was clicked
let wrote = null; // the field that is being written in: nothing was clicked since the last letter, nor Enter, Esc or Tab pressed
const FIELD = "textarea, [contenteditable], input:not([type=checkbox], [type=radio], [type=range], [type=button], [type=submit], [type=file], [type=color])";
const TAKES = FIELD + ", select, iframe"; // what has a use for letters itself
const isBox = (el) => chats.some((c) => c.ta === el);
// what must not have the focus while the letters go nowhere: a message box, and what was only clicked (a space would press it)
const idle = (el) => isBox(el) || !(walked() || el.matches(TAKES) || el.closest("dialog"));
const usedNow = () => used[0] || (chats.find((c) => $("main").contains(c.log) && seen(c.ta)) || {}).ta || null; // (none yet: the one in the middle, main chat or my notes)
const chatOf = (el) => { const p = el.closest && !el.closest("#topBar, #callPanel, #mfPanel") && el.closest("#threadPane, #splitPane, #main"); return p && chats.find((x) => p.contains(x.log) && seen(x.log)); };
const use = (ta) => { used = [ta, ...used.filter((x) => x !== ta)]; lost = null; };
const touched = (el) => { const c = chatOf(el); if (c) use(c.ta); };
// something lies on it: a list that slid in over the chat, a picture, a voice message being recorded
const covered = (ta) => { const r = ta.getBoundingClientRect(); return ![0.1, 0.5, 0.9].some((f) => document.elementFromPoint(r.left + r.width * f, r.top + r.height / 2) === ta); };
export function toBox(ta) { if (!ta || boxShut(ta) || !seen(ta) || covered(ta)) return false; ta.focus(); return true; }

// a chat was opened by hand: its box is the one from now on. It gets the focus (box false: something else in the chat does), at once
// and again when what this gives back is called: the chat has loaded, perhaps the box is only there now. Not when they went on to
// something else meanwhile, and not on a phone, whose keyboard would come up
export function useBox(ta, box = true) {
  use(ta); wrote = null;
  if (!box || isTouch) return () => {};
  ta.focus();
  const had = document.activeElement, was = clicks;
  if (had !== ta && isBox(had)) had.blur(); // (this one is locked: they aren't writing in the one before any more)
  return () => { if (used[0] === ta && !lost && clicks === was && [had, document.body].includes(document.activeElement)) ta.focus(); };
}
// its chat was closed by hand (its ✕): the one that was used before it is it again. back: that one gets the focus at once
export function boxLeft(ta, back = false) { used = used.filter((x) => x !== ta && seen(x)); lost = null; wrote = null; if (back) toBox(usedNow()); }
// nowhere, from now on. what this box belongs to went away by itself, and another chat is in its place
export function boxLost(ta) { if (usedNow() === ta) boxNone(); }
// or a chat was asked for that takes a moment to open: what is typed until then is meant for that one. What this gives back is for when
// it doesn't open: they are still where they were
export function boxNone() {
  const was = lost, mine = lost = {};
  if (idle(document.activeElement)) document.activeElement.blur();
  return () => { if (lost === mine) lost = was; };
}
// the message box that a pasted picture goes to, the same as the letters: null when they go nowhere, or into something else
export function boxNow() {
  const a = document.activeElement, to = usedNow();
  if (isBox(a)) return a;
  return lost || (wrote && wrote !== to) || topDialog() || $("viewer") || (a && a.matches(TAKES)) || !to || !seen(to) || covered(to) ? null : to;
}
// did what belongs in this box go away by itself, and nothing was used since?
export const boxGone = (ta) => !!lost && usedNow() === ta;
// back into the box after something that took a moment (a message was sent), unless they went on to something else meanwhile
export function boxAgain(ta) { const a = document.activeElement; if (!lost && usedNow() === ta && (a === document.body || ta.form.contains(a))) ta.focus(); }

const MAC = /Mac|iPhone|iPad/.test(navigator.platform || "");
function typeOn(e) {
  if (e.defaultPrevented || e.isComposing || menuEl || $("viewer") || topDialog()) return;
  const graph = !!(e.getModifierState && e.getModifierState("AltGraph")), mod = e.ctrlKey || e.metaKey;
  // (Ctrl+V by its key: with Cyrillic letters on the keyboard it is Ctrl+В)
  const paste = keyCombo(e) === "Mod+V", letter = (!mod || graph) && (!e.altKey || graph || MAC) && ((e.key !== " " && [...e.key].length === 1) || e.key === "Dead");
  if (!paste && !letter) return;
  const a = document.activeElement, to = usedNow();
  if (a && a !== document.body && !onRow(a) && (a.matches(TAKES) || walked())) return;
  if (!lost && (!wrote || wrote === to)) toBox(to); // (the letter itself follows the focus)
}

export function wireTypeOn() {
  addEventListener("input", (e) => { if (e.isTrusted) wrote = e.target.matches(FIELD) ? e.target : null; }, true);
  addEventListener("pointerdown", (e) => { clicks++; wrote = null; touched(e.target); }, true);
  addEventListener("click", (e) => { if (e.isTrusted) wrote = null; }, true); // (a button that was pressed with the keyboard)
  addEventListener("focusin", (e) => {
    // a window or a menu that closes gives the focus back to where it was before, and that may be a message box: not when it closed by
    // itself over what was being written in it, nor when the chat of that box went away meanwhile
    if (goingBack() && (lost ? idle(e.target) : isBox(e.target) && wrote && wrote !== e.target)) return e.target.blur();
    if (e.target !== wrote) wrote = null;
    touched(e.target);
  }, true);
  // (a plugin's frame, a video: what is typed in there never gets here, so all that can be known is that it had the keys)
  addEventListener("blur", () => setTimeout(() => { const a = document.activeElement; if (a && a.matches("iframe")) wrote = a; }));
  // Enter, Esc, Tab and a shortcut can close what is being written in (the second Ctrl+K), and so can the browser's back: then it was closed by hand
  addEventListener("keydown", (e) => {
    const was = wrote;
    if (["Enter", "Escape", "Tab"].includes(e.key)) wrote = null;
    else if (was && (e.ctrlKey || e.metaKey || e.altKey)) { wrote = null; setTimeout(() => { if (!wrote && document.activeElement === was) wrote = was; }); } // (Ctrl+A and the like: it goes on)
  }, true);
  addEventListener("cancel", () => { wrote = null; }, true);
  addEventListener("keydown", typeOn); // (after everything else: whatever the key means to someone else comes first)
}
