import { S } from "../core/state.js";
import { emojiGlyph } from "./emoji-packs.js";
import { mkEl } from "../kit/el.js";
import { hitText } from "../kit/list.js";
import { loadEmojiData, recentEmoji, withTone } from "./emoji-data.js";
import { quickRow } from "./quick-reactions.js";
import { prefs } from "../settings/prefs.js";
import { putText } from "../composer/suggest.js";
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
const SC_FACE = /^([+-](?!1)|([A-Z])\2+$)/;            // ":-D", ":DD": a face, no name starts like that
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
// the names are on their way, or can be asked for: this comes when they are here
const codesThen = (fn) => { if (shortcodeLoading || shortcodesWanted()) loadShortcodes().then(fn).catch(() => {}); };
// on input: turn ":name:" just before the caret into its emoji, the server's own first (b: the message box,
// composer/suggest.js). Ctrl+Z gives the name back; while something is being composed the text box can't take it that way
export function shortcodeTyped(b, ev) {
  const { ta } = b;
  if (!prefs.chat.emojiType || !String(ev.inputType || "").startsWith("insert") || ta.selectionStart !== ta.selectionEnd) return;
  const pos = ta.selectionStart;
  const m = ta.value.slice(0, pos).match(SC_DONE);
  if (!m) return;
  const start = pos - m[0].length + m[1].length, own = cemoTyped(m[2], b.at().s);
  if (!own && !shortcodes) return codesThen(() => shortcodeTyped(b, ev));
  const e = own || codeEmoji(m[2]);
  if (!e || inCode(ta.value, start)) return;
  if (ev.isComposing) ta.setRangeText(e, start, pos, "end"); else putText(ta, e, start, pos);
}
// ":so" in the message box: the emoji whose name fits (the list is composer/suggest.js). again(): the names have arrived
const SUG = 8;
export function emojiView(c, again) {
  if (!prefs.chat.emojiSug) return null; // (chat box settings)
  const m = SC_TYPING.exec(c.text.slice(0, c.caret)), start = m ? c.caret - m[2].length - 1 : -1;
  if (!m || SC_FACE.test(m[2]) || inCode(c.text, start)) return null;
  const q = m[2].toLowerCase(), own = cemoSug(q, c.s); // (these don't wait for the names of the others)
  if (!shortcodes) codesThen(again);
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
  const seen = new Set(), list = own;
  for (const h of hits) { if (list.length >= SUG) break; if (!seen.has(h.it)) { seen.add(h.it); list.push(h); } }
  if (!list.length) return null;
  const time = /^\d+$/.test(q) && (q.length < 3 || list[0].name !== q); // ("see you at :30" and Enter: it goes out like that. ":100" is a name)
  return { key: ":|" + start, q, label: "Emoji", many: (n) => `${n} emoji`, slim: true, enter: time ? "moved" : true,
    rows: list.map((h) => ({ id: h.name, put: h.c ? h.it.u : withTone(h.it), title: [":", ...hitText(h.name, q, true), ":"], side: h.c ? h.cs.name : "", name: h.name.replace(/_/g, " "), pic: () => mkEl("span", { class: "sg-e" }, h.c ? cemoImg(h.cs, h.c, false, true) : emojiGlyph(withTone(h.it), S.emoji)) })),
    pick: (r, b) => putText(b.ta, r.put + " ", start, c.caret + (/^\s/.test(c.text.slice(c.caret)) ? 1 : 0)) };
}
