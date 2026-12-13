import { $ } from "../core/constants.js";
import { store } from "../core/helpers.js";
import { S } from "../core/state.js";
import { emojiGlyph } from "./emoji-packs.js";
import { loadEmojiData, quickRow, recentEmoji } from "./emoji-picker.js";
import { prefs } from "../settings/prefs.js";
import { cemoImg, cemoSug, cemoTyped } from "../server/emoji.js";

// ---------- :shortcode: emoji ----------
// Names from emojibase-data's GitHub and iamcal (Slack/Discord-style) sets, same version as the emoji data,
// mapped by hexcode. Emoji that neither set names get one made from their label (face_with_bags_under_eyes).
const SHORTCODE_DATA = [
  { url: "https://cdn.jsdelivr.net/npm/emojibase-data@16.0.3/en/shortcodes/github.json", integrity: "sha384-jXwc84PiykE3926+raHxCsZXbbMl1jwjCXAJi9+Uv/mUz9Hti/559Z3pSDPAINWL" },
  { url: "https://cdn.jsdelivr.net/npm/emojibase-data@16.0.3/en/shortcodes/iamcal.json", integrity: "sha384-HX+Upa11q9OLQU6VLDba61Ag8AT3guxL0neJOUPG6pCU8RqIqI6FYbqyw524JOI0" },
];
export let shortcodes = null, shortcodeLoading = null, shortcodeFailedAt = 0; // shortcodes: Map name -> emoji item
export function loadShortcodes() {
  if (shortcodes) return Promise.resolve(shortcodes);
  if (!shortcodeLoading) shortcodeLoading = (async () => {
    const [groups, ...lists] = await Promise.all([loadEmojiData(), ...SHORTCODE_DATA.map(async (d) => {
      const res = await fetch(d.url, { integrity: d.integrity, credentials: "omit" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    })]);
    const byHex = new Map();
    for (const g of groups) for (const it of g.items) byHex.set(it.hex, it);
    const map = new Map();
    const add = (name, it) => { if (!name || map.has(name)) return; map.set(name, it); it.codes.push(name); };
    for (const list of lists) for (const [hex, names] of Object.entries(list)) {
      const it = byHex.get(hex);
      if (it) for (const n of [].concat(names)) add(String(n).toLowerCase(), it);
    }
    for (const it of byHex.values()) {
      if (!it.codes.length) add(it.name.toLowerCase().replace(/[^a-z0-9+]+/g, "_").replace(/^_+|_+$/g, ""), it);
      it.find += " " + it.codes.join(" "); // picker search finds them by shortcode too
    }
    shortcodes = map;
    return map;
  })().catch((err) => { shortcodeFailedAt = Date.now(); throw err; }).finally(() => { shortcodeLoading = null; });
  return shortcodeLoading;
}
export const shortcodesWanted = () => !shortcodes && !shortcodeLoading && Date.now() - shortcodeFailedAt > 30000;
const skinTone = () => Math.min(5, Math.max(0, parseInt(store.get("hive-skin"), 10) || 0));
const withTone = (it) => { const t = skinTone(); return (t && it.skins && it.skins[t]) || it.u; };
function codeEmoji(name) { const it = shortcodes && shortcodes.get(name.toLowerCase()); return it ? withTone(it) : null; }
// is position pos of text inside `inline code` or a ``` block (an unclosed one counts too: it's still being typed)
export function inCode(text, pos) {
  const re = /```[\s\S]*?(?:```|$)|`[^`\n]*(?:`|$)/g;
  for (let m; (m = re.exec(text)) && m.index < pos;) if (pos < m.index + m[0].length) return true;
  return false;
}
// A code needs no word character, ':' or '/' right before it, so times (12:30:45) and URLs stay as they are.
const SC_DONE = /(^|[^\w:/]):([a-z0-9_+-]{1,40}):$/i;   // just typed the closing colon
const SC_TYPING = /(^|[^\w:/]):([a-z0-9_+-]{2,40})$/i;  // still typing, for the suggestions
export function replaceShortcodes(text) {
  if (!shortcodes || !text.includes(":")) return text;
  const re = /(^|[^\w:/<]):([a-z0-9_+-]{1,40}):/gi; // (not after "<": a custom emoji's <:name:id> token)
  for (let pass = 0; pass < 20; pass++) { // repeat for back-to-back codes (:fire::fire:)
    const src = text;
    text = src.replace(re, (all, pre, name, off) => {
      const e = codeEmoji(name);
      return e && !inCode(src, off + pre.length) ? pre + e : all;
    });
    if (text === src) break;
  }
  return text;
}
// on input: turn ":name:" just before the caret into its emoji
export function shortcodeTyped(ev) {
  const ta = $("text");
  if (!prefs.chat.emojiType || !ev || !String(ev.inputType || "").startsWith("insert") || ta.selectionStart !== ta.selectionEnd) return;
  const pos = ta.selectionStart;
  const m = ta.value.slice(0, pos).match(SC_DONE);
  if (!m) return;
  if (cemoTyped(ta, pos, m)) return; // the open server's own emoji first (custom server emoji)
  if (!shortcodes) { if (shortcodesWanted()) loadShortcodes().then(() => shortcodeTyped(ev)).catch(() => {}); return; }
  const start = pos - m[0].length + m[1].length;
  const e = codeEmoji(m[2]);
  if (!e || inCode(ta.value, start) || ta.selectionStart !== pos) return;
  ta.setRangeText(e, start, pos, "end");
  emojiSug.list = [];
  $("emojiPop").hidden = true;
}
// suggestions popup for ":so", next to the @mention one
export const emojiSug = { list: [], sel: 0, start: -1, q: "", dismissed: -1 };
export function updateEmojiSug() {
  const ta = $("text"), pop = $("emojiPop");
  if (!prefs.chat.emojiSug) { emojiSug.list = []; pop.hidden = true; return; } // (chat box settings)
  const pos = ta.selectionStart;
  const m = pos === ta.selectionEnd ? ta.value.slice(0, pos).match(SC_TYPING) : null;
  const start = m ? pos - m[2].length - 1 : -1;
  if (!m || start === emojiSug.dismissed || inCode(ta.value, start)) {
    if (!m) emojiSug.dismissed = -1;
    emojiSug.list = []; pop.hidden = true; return;
  }
  if (!shortcodes && !cemoSug(m[2].toLowerCase()).length) { // (custom server emoji don't wait for the shortcode data)
    pop.hidden = true;
    if (shortcodesWanted()) loadShortcodes().then(() => { if (document.activeElement === ta) updateEmojiSug(); }).catch(() => {});
    return;
  }
  const q = m[2].toLowerCase();
  if (q !== emojiSug.q || start !== emojiSug.start) emojiSug.sel = 0;
  emojiSug.q = q; emojiSug.start = start;
  // exact name first, then names starting with q, then containing it; the quick reactions and your
  // recently used emoji go first within each, then shorter names, then Unicode order
  const fav = new Set([...quickRow(), ...recentEmoji()]); // (quick reactions: the row I chose)
  const isFav = (it) => fav.has(it.u) || (!!it.skins && it.skins.some((x) => x && fav.has(x)));
  const hits = [];
  for (const [name, it] of shortcodes || []) {
    const rank = name === q ? 0 : name.startsWith(q) ? 1 : name.includes(q) ? 3 : -1;
    if (rank >= 0) hits.push({ name, it, rank: rank && !isFav(it) ? rank + 1 : rank });
  }
  hits.sort((a, b) => a.rank - b.rank || a.name.length - b.name.length || a.it.order - b.it.order);
  const seen = new Set();
  emojiSug.list = cemoSug(q); // the open server's own emoji first (custom server emoji)
  for (const h of hits) { if (seen.has(h.it)) continue; seen.add(h.it); emojiSug.list.push(h); if (emojiSug.list.length >= 8) break; }
  if (!emojiSug.list.length) { pop.hidden = true; return; }
  emojiSug.sel = Math.min(emojiSug.sel, emojiSug.list.length - 1);
  pop.textContent = "";
  emojiSug.list.forEach((h, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = i === emojiSug.sel ? "sel" : "";
    const g = document.createElement("span"); g.className = "sug-emoji"; g.append(h.c ? cemoImg(h.cs, h.c, false) : emojiGlyph(withTone(h.it), S.emoji));
    b.append(g, ":" + h.name + ":");
    b.onmousedown = (e) => { e.preventDefault(); emojiSug.sel = i; acceptEmojiSug(); };
    pop.append(b);
  });
  pop.hidden = false;
}
export function acceptEmojiSug() {
  const ta = $("text");
  const h = emojiSug.list[emojiSug.sel];
  if (!h) return;
  const e = withTone(h.it);
  ta.setRangeText(e + " ", emojiSug.start, ta.selectionStart, "end");
  $("emojiPop").hidden = true;
  emojiSug.list = [];
  ta.dispatchEvent(new Event("input"));
}
export function closeEmojiSug() { emojiSug.dismissed = emojiSug.start; emojiSug.list = []; $("emojiPop").hidden = true; }
