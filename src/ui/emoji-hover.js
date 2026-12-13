import { emojiGroups } from "./emoji-picker.js";
import { loadShortcodes, shortcodes, shortcodesWanted } from "./shortcodes.js";

// --- :name: on hover: emoji in messages, reaction chips, the picker and the menu's quick reactions.
// Reverse map emoji -> its first shortcode, built from the shortcode data on first use. Lookups ignore
// VS16 and skin tones (👍🏽 is :+1: too). The data loads on the first emoji hover; the title is set as
// the pointer comes in, so the browser's own tooltip shows it (and copy/paste and search see nothing new).
let emojiByKey = null;
const emojiKey = (u) => String(u).replace(/[️\u{1F3FB}-\u{1F3FF}]/gu, "");
function emojiCodeOf(u) {
  if (!shortcodes || !emojiGroups || !u) return null;
  if (!emojiByKey) {
    emojiByKey = new Map();
    for (const g of emojiGroups) for (const it of g.items) if (it.codes.length && !emojiByKey.has(emojiKey(it.u))) emojiByKey.set(emojiKey(it.u), it);
  }
  const it = emojiByKey.get(emojiKey(u));
  return it ? ":" + it.codes[0] + ":" : null;
}
// the hovered element that should get a :name: title, and the emoji it shows
function emojiHoverEl(t) {
  const r = t.closest(".react[data-e], .pk-e, .ctx .emojis button[data-e]");
  if (r) return { el: r, u: r.dataset.e };
  const e = t.closest("img.emoji, .emo");
  const text = e && e.closest(".text"); // message text (also big emoji-only messages)
  if (!text) return null;
  const titled = e.parentElement.closest("[title]"); // e.g. the 📌 "Pinned" tag: keep its own tooltip
  if (titled && text.contains(titled)) return null;
  return { el: e, u: e.tagName === "IMG" ? e.alt : e.textContent };
}
function emojiTitle(el, u) {
  const code = emojiCodeOf(u);
  if (el.classList.contains("react")) el.title = code ? `${code} — reacted by ${el.dataset.who || ""}` : el.dataset.who || "";
  else if (el.classList.contains("pk-e")) { el.title = code || el.dataset.n || ""; if (code) el.dataset.c = code; }
  else if (code) el.title = code;
}
function emojiHover(ev) {
  const t = ev.target;
  if (!(t instanceof Element)) return;
  const h = emojiHoverEl(t);
  if (!h || !h.u) return;
  if (shortcodes) return emojiTitle(h.el, h.u);
  if (shortcodesWanted()) loadShortcodes().then(() => { if (h.el.isConnected) emojiTitle(h.el, h.u); }).catch(() => {});
}
document.addEventListener("pointerover", emojiHover, true); // capture: before the picker's own footer update
